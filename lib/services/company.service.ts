import { prisma } from "@/lib/prisma"
import { paydayRefusal } from "@/lib/payroll-period"
import { Prisma } from "@prisma/client"
import { NotificationService } from "./notification.service"
import { RoleService } from "./role.service"
import { isSubscriptionType, daysUntil, periodIfPaid, type SubscriptionType } from "@/lib/billing/period"
import { decideReminder, REMINDER_RUNGS } from "@/lib/billing/reminders"
import { decideLifecycleNotices, NOTICE_AUDIENCE, lifecycleEmailCopy, lifecycleOperatorNotice } from "@/lib/billing/lifecycle"
import { sendPlainEmail } from "@/lib/email"
import { resolveSubscriptionState, needsAttention, computeTrialEnd, DEFAULT_TRIAL_PRESET } from "@/lib/billing/state"
import { assertRecentStepUp } from "@/lib/step-up"
import { SystemSettingsService } from "./system-settings.service"
import { CreateCompanyInput, UpdateCompanyInput } from "../validations/company.schema"
import { arabicBeside, arabicMissing } from "@/lib/names"
import { companyParam } from "@/lib/notice-names"
import { companiesInOrder, companyMatches } from "@/lib/company-name"
import type { Locale } from "@/lib/translations"
import { parseModuleIcons, parseModuleOverrides, planOverrideWrite, sameOverrides } from "@/lib/modules"
import { bucketPathFor, logoExtension, validateLogo } from "@/lib/company-logo"
import type { CompanyBranding } from "@/lib/company-scope"
import { uploadToCloud } from "@/lib/storage"
import { codeInUse, firstNumber, suggestCode } from "@/lib/username"
import { applyOptionalRatings, lockRatingSettings } from "./optional-rating.service"
import { learnSpellings } from "./name-spelling.service"

// cost is a Prisma.Decimal (F-07); Decimal.toJSON() returns a string, which
// would silently change this response field's type on the wire.
function serializeCompanyPayment<T extends { cost: Prisma.Decimal }>(payment: T) {
    return { ...payment, cost: Number(payment.cost) }
}

/**
 * Whether a unique clash is on the username code, not the name: two
 * companies given the same code at once. Prisma names the column in the
 * error's meta, which a driver adapter nests.
 */
function onUsernameCode(error: unknown): boolean {
    return (error as { code?: string })?.code === "P2002" && JSON.stringify((error as { meta?: unknown }).meta ?? {}).includes("usernameCode")
}

/**
 * Who a settings change is audited as. A company's own people change the tabs
 * the Super Admin shows them (ATTENDANCE_PLAN.md §5.2), and are named as
 * themselves, so a Super Admin can see who changed what.
 */
function settingsAuthor(session: any): { superAdminId: string } | { userId: string } {
    return session.user.role === 'SUPER_ADMIN' ? { superAdminId: session.user.id } : { userId: session.user.id }
}

export class CompanyService {
    static async create(input: CreateCompanyInput, session: any) {
        // Defaulted here rather than in the database, so the choice is visible
        // in application code beside the form that offers it. A company created
        // without a preset gets the 14-day trial, not no trial: whichever option
        // applies when nobody is thinking about it should be the sensible one.
        const trialPreset = input.trialPreset ?? DEFAULT_TRIAL_PRESET

        // Its username code: the one typed, or one suggested from its name.
        // A suggestion another company took a moment ago is suggested again;
        // a typed one is refused.
        const typed = input.usernameCode
        if (typed && await codeInUse(typed, null)) throw new Error("COMPANY_CODE_TAKEN")

        // Its name in Arabic (LATER_CHANGES_PLAN.md §3, PR 398), or the name
        // itself where it's written in Arabic.
        const nameAr = arabicBeside(input.name, input.nameAr) ?? null

        const company = await (async () => {
            for (let attempt = 0; ; attempt++) {
                const usernameCode = typed ?? await suggestCode(input.name, null)
                const usernameNext = await firstNumber(usernameCode)
                try {
                    // With its Admin, Team Leader and Employee roles, in the same
                    // transaction: an account can only be created on one of a company's
                    // roles, so a company without them could hire nobody.
                    return await prisma.$transaction(async (tx) => {
                        const data = { name: input.name, nameAr, trialPreset, packageId: input.packageId ?? null, usernameCode, usernameNext }
                        const created = await tx.company.create({ data })
                        await RoleService.seedBuiltInRoles(tx, created.id)
                        return created
                    })
                } catch (error) {
                    if (!onUsernameCode(error)) throw error
                    if (typed || attempt >= 2) throw new Error("COMPANY_CODE_TAKEN")
                }
            }
        })()

        const { AuditLogService } = await import("./audit-log.service")
        await AuditLogService.log('CREATE_COMPANY', 'COMPANY', company.id, {
            superAdminId: session.user.id,
            details: {
                name: input.name,
                trialPreset,
                // The computed date, not just the preset — this is the figure
                // anyone reading the log later actually wants, and recomputing
                // it from createdAt months afterwards is guesswork.
                trialEnd: computeTrialEnd(company.createdAt, trialPreset, 0)?.toISOString() ?? null,
                packageId: input.packageId ?? null,
                usernameCode: company.usernameCode,
            },
        })
        // What the company saves teaches it (LATER_CHANGES_PLAN.md §3.1, step 3a).
        await learnSpellings(company.id, ['company'])

        return company
    }

    /** A free username code for a company's name, for the dialog to fill in; a company's own code is free for it. */
    static async suggestUsernameCode(name: string, companyId: string | null) {
        return suggestCode(name, companyId)
    }

    /**
     * Subscription lifecycle notices: grace beginning, grace ending, lockout,
     * and a trial about to run out.
     *
     * Runs beside the expiry ladder in the same daily job. Which notices are due
     * is decided by `decideLifecycleNotices`, a pure function; this gathers
     * recipients and writes.
     *
     * Email goes to the customer's own Admins, in-app notifications to the
     * platform's Super Admins — the split settled in the plan. A customer is not
     * watching the app, which is exactly when email earns its place; you are in
     * it daily, so the bell reaches you just as reliably and costs nothing.
     */
    static async checkSubscriptionLifecycle(now: Date = new Date()) {
        const companies = await prisma.company.findMany({
            select: {
                id: true, name: true, nameAr: true, createdAt: true,
                trialPreset: true, trialExtensionDays: true, lifecycleNoticesSent: true,
                payments: {
                    where: { status: 'PAID' },
                    orderBy: { endDate: 'desc' },
                    take: 1,
                    select: { endDate: true, graceExtensionHours: true },
                },
            },
        })

        const superAdminIds = (await prisma.superAdmin.findMany({ select: { id: true } })).map(a => a.id)

        let emailsSent = 0
        let notificationsSent = 0
        const noticesByCompany: Record<string, string[]> = {}

        for (const company of companies) {
            const facts = {
                createdAt: company.createdAt,
                trialPreset: company.trialPreset,
                trialExtensionDays: company.trialExtensionDays,
                latestPaidPeriod: company.payments[0] ?? null,
            }

            const due = decideLifecycleNotices(facts, company.lifecycleNoticesSent, now)
            if (due.length === 0) continue

            const customerNotices = due.filter(n => NOTICE_AUDIENCE[n] === 'customer')
            const operatorNotices = due.filter(n => NOTICE_AUDIENCE[n] === 'operator')

            // Resolved per company, never globally: a billing message naming a
            // company must not reach another company's Admin, and this codebase
            // has shipped cross-tenant leaks before.
            const admins = customerNotices.length > 0
                ? await prisma.user.findMany({
                    where: { companyId: company.id, role: 'ADMIN', status: 'ACTIVE' },
                    select: { id: true, email: true },
                })
                : []

            const delivered: string[] = []

            for (const notice of customerNotices) {
                const { subject, body } = lifecycleEmailCopy(notice, company.name)
                let anySent = false

                for (const admin of admins) {
                    if (!admin.email) continue
                    try {
                        await sendPlainEmail(admin.email, subject, body)
                        emailsSent++
                        anySent = true
                    } catch (error) {
                        // Recorded only on success, so a transient mail failure
                        // retries tomorrow instead of being marked done and
                        // never reaching the customer at all.
                        console.error('[lifecycle] email failed', { company: company.name, notice, error })
                    }
                }

                // No Admin to email is not a failure to retry forever — there is
                // nobody to reach. Marked so the job does not re-scan it daily.
                if (anySent || admins.length === 0) delivered.push(notice)
            }

            for (const notice of operatorNotices) {
                if (superAdminIds.length === 0) continue
                await NotificationService.notifySuperAdmins(
                    superAdminIds,
                    'SUBSCRIPTION_LIFECYCLE',
                    lifecycleOperatorNotice(notice, company),
                    `/dashboard/companies/${company.id}/payments`
                )
                notificationsSent += superAdminIds.length
                delivered.push(notice)
            }

            // LOCKED also tells the operator, per the plan's table — the same
            // event, both audiences, one marker.
            if (delivered.includes('LOCKED') && superAdminIds.length > 0) {
                await NotificationService.notifySuperAdmins(
                    superAdminIds,
                    'SUBSCRIPTION_LIFECYCLE',
                    lifecycleOperatorNotice('LOCKED', company),
                    `/dashboard/companies/${company.id}/payments`
                )
                notificationsSent += superAdminIds.length
            }

            if (delivered.length > 0) {
                await prisma.company.update({
                    where: { id: company.id },
                    data: { lifecycleNoticesSent: { push: delivered } },
                })
                noticesByCompany[company.name] = delivered
            }
        }

        return { companiesChecked: companies.length, emailsSent, notificationsSent, noticesByCompany }
    }

    /**
     * Extend a company's trial by a number of days, on top of whatever it
     * already has. Additive, never a new total — the column only grows, which
     * is what makes "how often do we extend, and by how much" answerable.
     */
    static async extendTrial(companyId: string, days: number, session: any) {
        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { id: true, name: true, createdAt: true, trialPreset: true, trialExtensionDays: true },
        })
        if (!company) throw new Error("COMPANY_NOT_FOUND")
        if (!company.trialPreset) throw new Error("COMPANY_HAS_NO_TRIAL")

        const before = computeTrialEnd(company.createdAt, company.trialPreset, company.trialExtensionDays)
        const updated = await prisma.company.update({
            where: { id: companyId },
            data: {
                trialExtensionDays: { increment: days },
                // The trial now ends later, so a "trial ending" notice already
                // sent no longer describes the truth and must be allowed to
                // fire again at the new date. Cleared wholesale: sending one
                // twice is a far smaller failure than never sending it.
                lifecycleNoticesSent: [],
            },
            select: { trialExtensionDays: true },
        })
        const after = computeTrialEnd(company.createdAt, company.trialPreset, updated.trialExtensionDays)

        const { AuditLogService } = await import("./audit-log.service")
        await AuditLogService.log('EXTEND_COMPANY_TRIAL', 'COMPANY', companyId, {
            superAdminId: session.user.id,
            details: {
                companyName: company.name,
                days,
                totalExtensionDays: updated.trialExtensionDays,
                from: before?.toISOString() ?? null,
                to: after?.toISOString() ?? null,
            },
        })

        return { companyId, trialExtensionDays: updated.trialExtensionDays, trialEnd: after }
    }

    static async update(input: UpdateCompanyInput, session: any) {
        const { id, name, nameAr, usernameCode, isBanned, autoVerifyLocation, deviceNoticesOn, moduleLabels, moduleIcons, payrollDay, paydayLastDay, paydayNextMonth, paydayMove, payrollCloseDay, payslipsVisible, timezone, debtRecoveryPercent, adminSettingsEnabled, adminSettingsTabs, brandColour, cashAdvancesAllowed, cashAdvancesOn, cashAdvancesForPurposes, costNamesFromListOnly, confirmHighRisk, terminalsSetupByCompany, terminalsDirectAllowed, permissionLeftShown, taskCheckInsCount, ratingDetailsShown, employeeAppraisal, appraisalTopForEveryone, companyReportsOn, taskRatingOptional, obligationRatingOptional, receiptsAsked, receiptFrom, reimbursementMethods, clientExpenseCorrections } = input
        const existing = await prisma.company.findUnique({ where: { id } })
        if (!existing) throw new Error("COMPANY_NOT_FOUND")

        if (appraisalTopForEveryone === true && !(employeeAppraisal ?? existing.employeeAppraisal)) {
            throw new Error("APPRAISAL_DISABLED")
        }

        // The username code: it's fixed once the first username is given.
        // Checked here, and written below with the rest of the save.
        const newCode = usernameCode !== undefined && usernameCode !== existing.usernameCode ? usernameCode : undefined
        if (newCode !== undefined) {
            if (existing.usernameNext > 0) throw new Error("COMPANY_CODE_LOCKED")
            if (await codeInUse(newCode, id)) throw new Error("COMPANY_CODE_TAKEN")
        }
        const codeStart = newCode !== undefined ? await firstNumber(newCode) : 0

        // Cost names only from the saved list (CLIENTS_PLAN.md §6.9): with
        // none on it, nobody could add a cost, so it's switched on only
        // once the list has a name. Off, whatever the list holds.
        if (costNamesFromListOnly === true && !existing.costNamesFromListOnly) {
            const saved = await prisma.listEntry.count({ where: { companyId: id, kind: "COST_NAME", archivedAt: null } })
            if (saved === 0) throw new Error("COST_NAMES_NONE_SAVED")
        }

        // The high-risk confirmation (ROLES_PLAN.md §6.15): turning it off or
        // on asks for an authenticator code once, whoever turns it. Saving it
        // as it already is asks nothing. Where the Super Admin has it off for
        // every company, a company's can't be changed, by its Admin or the
        // Super Admin, and that's said before any code is asked (PR 242).
        if (confirmHighRisk !== undefined && confirmHighRisk !== existing.confirmHighRisk) {
            if (!((await SystemSettingsService.get()).confirmHighRisk ?? true)) throw new Error("HIGH_RISK_OFF_FOR_ALL")
            await assertRecentStepUp(session)
        }

        // Payday comes after the month's payroll closes (LATER_CHANGES_PLAN.md
        // §7.10, PR 430), the settings as they'll be once saved: a payday on or
        // before the close isn't saved, saying why.
        if ([payrollDay, paydayLastDay, paydayNextMonth, payrollCloseDay].some(v => v !== undefined)) {
            const refusal = paydayRefusal({
                day: payrollDay ?? existing.payrollDay,
                lastDay: paydayLastDay ?? existing.paydayLastDay,
                nextMonth: paydayNextMonth ?? existing.paydayNextMonth,
                move: paydayMove ?? existing.paydayMove,
            }, payrollCloseDay !== undefined ? payrollCloseDay : existing.payrollCloseDay)
            if (refusal) throw Object.assign(new Error("PAYDAY_BEFORE_CLOSE"), { closeDay: refusal.closeDay })
        }

        // Both maps are stored the same way now that vendorsLabel is gone — see
        // planOverrideWrite for what undefined, null and a map each mean here.
        const nextLabels = planOverrideWrite(moduleLabels, "labels")
        const nextIcons = planOverrideWrite(moduleIcons, "icons")

        // Protection for SHSD
        if (existing.name === 'SHSD' && name && name !== 'SHSD') {
            throw new Error("CANNOT_RENAME_SHSD")
        }

        // A name's English, sent, has its Arabic, sent with it or kept
        // (LATER_CHANGES_PLAN.md §3.1, step 7a, PR 408), as the Super Admin's
        // dialog sends both; its Arabic alone may be added.
        if (arabicMissing(name, nameAr, existing.nameAr)) throw Object.assign(new Error('NAME_IN_BOTH_LANGUAGES'), { field: 'nameAr', why: 'Needed in Arabic' })
        // Its name in Arabic, or the name itself changed in Arabic.
        const arabic = arabicBeside(name || undefined, nameAr, { en: existing.name, ar: existing.nameAr })
        const data: Prisma.CompanyUpdateInput = {
            ...(name && { name }),
            ...(arabic !== undefined && { nameAr: arabic }),
            ...(isBanned !== undefined && { isBanned }),
            ...(autoVerifyLocation !== undefined && { autoVerifyLocation }),
            ...(deviceNoticesOn !== undefined && { deviceNoticesOn }),
            ...(nextLabels !== undefined && { moduleLabels: nextLabels ?? Prisma.DbNull }),
            ...(nextIcons !== undefined && { moduleIcons: nextIcons ?? Prisma.DbNull }),
            // Payroll policy. The schema validates all three before they
            // reach here — the zone in particular, because its refusal
            // carries a reason the form needs to show.
            ...(payrollDay !== undefined && { payrollDay }),
            ...(paydayLastDay !== undefined && { paydayLastDay }),
            ...(paydayNextMonth !== undefined && { paydayNextMonth }),
            ...(paydayMove !== undefined && { paydayMove }),
            ...(payrollCloseDay !== undefined && { payrollCloseDay }),
            ...(payslipsVisible !== undefined && { payslipsVisible }),
            ...(timezone !== undefined && { timezone }),
            ...(debtRecoveryPercent !== undefined && { debtRecoveryPercent }),
            // Which of its settings the company's own people see (§5.2).
            ...(adminSettingsEnabled !== undefined && { adminSettingsEnabled }),
            ...(adminSettingsTabs !== undefined && { adminSettingsTabs }),
            // Null goes back to the system's default (UI_PLAN.md §4.6).
            ...(brandColour !== undefined && { brandColour }),
            // Cash advances (CLIENTS_PLAN.md §7.6).
            ...(cashAdvancesAllowed !== undefined && { cashAdvancesAllowed }),
            ...(cashAdvancesOn !== undefined && { cashAdvancesOn }),
            ...(cashAdvancesForPurposes !== undefined && { cashAdvancesForPurposes }),
            ...(costNamesFromListOnly !== undefined && { costNamesFromListOnly }),
            ...(confirmHighRisk !== undefined && { confirmHighRisk }),
            // Who sets the company's fingerprint terminals up (ATTENDANCE_PLAN.md §17.10).
            ...(terminalsSetupByCompany !== undefined && { terminalsSetupByCompany }),
            // Who sets its tax server up (TAX_SERVER_PLAN.md).
            ...(input.taxServerSetupByCompany !== undefined && { taxServerSetupByCompany: input.taxServerSetupByCompany }),
            // Whether its terminals may send their scans straight to Nizmo (§17.8, PR 295).
            ...(terminalsDirectAllowed !== undefined && { terminalsDirectAllowed }),
            ...(permissionLeftShown !== undefined && { permissionLeftShown }),
            ...(taskCheckInsCount !== undefined && { taskCheckInsCount }),
            // What people see of their own ratings (LATER_CHANGES_PLAN.md §7.6).
            ...(ratingDetailsShown !== undefined && { ratingDetailsShown }),
            ...(employeeAppraisal !== undefined && { employeeAppraisal }),
            ...(appraisalTopForEveryone !== undefined && { appraisalTopForEveryone }),
            ...(companyReportsOn !== undefined && { companyReportsOn }),
            ...(taskRatingOptional !== undefined && { taskRatingOptional }),
            ...(obligationRatingOptional !== undefined && { obligationRatingOptional }),
            // Ask for receipts, and from what amount (LATER_CHANGES_PLAN.md §7.25).
            ...(reimbursementMethods !== undefined && { reimbursementMethods: [...reimbursementMethods].sort() }),
            ...(clientExpenseCorrections !== undefined && { clientExpenseCorrections }),
            ...(receiptsAsked !== undefined && { receiptsAsked }),
            ...(receiptFrom !== undefined && { receiptFrom: receiptFrom.toFixed(2) }),
        }
        // Switching cash advances off waits for any advance being recorded,
        // and is refused while anyone holds advance money (§7.6).
        const advancesOff = cashAdvancesAllowed === false || cashAdvancesOn === false
        // Custody for a task or a client goes off only while nobody holds
        // money for one (LATER_CHANGES_PLAN.md §7.42).
        const purposesOff = cashAdvancesForPurposes === false
        // A new username code goes in with the rest, so a save refused (a
        // name another company has) leaves it as it was (Codex on PR 184).
        // It's moved only while the counter hasn't, in the same statement
        // as that's checked, so a username given meanwhile fixes it.
        const setsOptionalRatings = taskRatingOptional !== undefined || obligationRatingOptional !== undefined
        const updated = advancesOff || purposesOff || newCode !== undefined || setsOptionalRatings
            ? await prisma.$transaction(async tx => {
                if (setsOptionalRatings) await lockRatingSettings(tx, id)
                if (advancesOff) {
                    const { CashAdvanceService } = await import("./cash-advance.service")
                    await CashAdvanceService.assertNoneHeld(tx, id)
                }
                if (purposesOff) {
                    const { CashAdvanceService } = await import("./cash-advance.service")
                    await CashAdvanceService.assertNoneHeldForPurposes(tx, id)
                }
                if (newCode !== undefined) {
                    const moved = await tx.company.updateMany({
                        where: { id, usernameNext: 0, usernameCode: existing.usernameCode },
                        data: { usernameCode: newCode, usernameNext: codeStart },
                    })
                    if (moved.count === 0) throw new Error("COMPANY_CODE_LOCKED")
                }
                const saved = await tx.company.update({ where: { id }, data })
                if (taskRatingOptional || obligationRatingOptional) {
                    await applyOptionalRatings(tx, id, { taskRatingOptional, obligationRatingOptional })
                }
                return saved
            }).catch(error => {
                if (onUsernameCode(error)) throw new Error("COMPANY_CODE_TAKEN")
                throw error
            })
            : await prisma.company.update({ where: { id }, data })

        // Audit Log (Centralized)
        const changes: any = {}
        if (name && name !== existing.name) changes.name = { old: existing.name, new: name }
        // Its name in Arabic, as its name is (Codex review on PR 398).
        if (arabic !== undefined && arabic !== existing.nameAr) changes.nameAr = { old: existing.nameAr, new: arabic }
        if (newCode !== undefined) changes.usernameCode = { old: existing.usernameCode, new: newCode }
        if (isBanned !== undefined && isBanned !== existing.isBanned) changes.isBanned = { old: existing.isBanned, new: isBanned }
        if (autoVerifyLocation !== undefined && autoVerifyLocation !== existing.autoVerifyLocation) {
            changes.autoVerifyLocation = { old: existing.autoVerifyLocation, new: autoVerifyLocation }
        }
        if (deviceNoticesOn !== undefined && deviceNoticesOn !== existing.deviceNoticesOn) {
            changes.deviceNoticesOn = { old: existing.deviceNoticesOn, new: deviceNoticesOn }
        }
        // Logged as whole maps, because that is how they are written. The
        // audit log reads them one section at a time (lib/audit-details.ts,
        // PR 233); what's stored isn't invented per section.
        if (nextLabels !== undefined && !sameOverrides(parseModuleOverrides(existing.moduleLabels), nextLabels)) {
            changes.moduleLabels = { old: parseModuleOverrides(existing.moduleLabels), new: nextLabels }
        }
        if (nextIcons !== undefined && !sameOverrides(parseModuleIcons(existing.moduleIcons), nextIcons)) {
            changes.moduleIcons = { old: parseModuleIcons(existing.moduleIcons), new: nextIcons }
        }
        // Each of these decides what a payslip says or who may read one, so a
        // change to any of them is worth as much of a trail as a ban is.
        if (payrollDay !== undefined && payrollDay !== existing.payrollDay) {
            changes.payrollDay = { old: existing.payrollDay, new: payrollDay }
        }
        if (paydayLastDay !== undefined && paydayLastDay !== existing.paydayLastDay) {
            changes.paydayLastDay = { old: existing.paydayLastDay, new: paydayLastDay }
        }
        if (paydayNextMonth !== undefined && paydayNextMonth !== existing.paydayNextMonth) {
            changes.paydayNextMonth = { old: existing.paydayNextMonth, new: paydayNextMonth }
        }
        if (paydayMove !== undefined && paydayMove !== existing.paydayMove) {
            changes.paydayMove = { old: existing.paydayMove, new: paydayMove }
        }
        if (payrollCloseDay !== undefined && payrollCloseDay !== existing.payrollCloseDay) {
            changes.payrollCloseDay = { old: existing.payrollCloseDay, new: payrollCloseDay }
        }
        if (payslipsVisible !== undefined && payslipsVisible !== existing.payslipsVisible) {
            changes.payslipsVisible = { old: existing.payslipsVisible, new: payslipsVisible }
        }
        if (timezone !== undefined && timezone !== existing.timezone) {
            changes.timezone = { old: existing.timezone, new: timezone }
        }
        if (debtRecoveryPercent !== undefined && debtRecoveryPercent !== existing.debtRecoveryPercent) {
            changes.debtRecoveryPercent = { old: existing.debtRecoveryPercent, new: debtRecoveryPercent }
        }

        if (adminSettingsEnabled !== undefined && adminSettingsEnabled !== existing.adminSettingsEnabled) {
            changes.adminSettingsEnabled = { old: existing.adminSettingsEnabled, new: adminSettingsEnabled }
        }
        if (adminSettingsTabs !== undefined && [...adminSettingsTabs].sort().join() !== [...existing.adminSettingsTabs].sort().join()) {
            changes.adminSettingsTabs = { old: existing.adminSettingsTabs, new: adminSettingsTabs }
        }
        if (brandColour !== undefined && brandColour !== existing.brandColour) {
            changes.brandColour = { old: existing.brandColour, new: brandColour }
        }
        if (cashAdvancesAllowed !== undefined && cashAdvancesAllowed !== existing.cashAdvancesAllowed) {
            changes.cashAdvancesAllowed = { old: existing.cashAdvancesAllowed, new: cashAdvancesAllowed }
        }
        if (cashAdvancesOn !== undefined && cashAdvancesOn !== existing.cashAdvancesOn) {
            changes.cashAdvancesOn = { old: existing.cashAdvancesOn, new: cashAdvancesOn }
        }
        if (cashAdvancesForPurposes !== undefined && cashAdvancesForPurposes !== existing.cashAdvancesForPurposes) {
            changes.cashAdvancesForPurposes = { old: existing.cashAdvancesForPurposes, new: cashAdvancesForPurposes }
        }
        if (costNamesFromListOnly !== undefined && costNamesFromListOnly !== existing.costNamesFromListOnly) {
            changes.costNamesFromListOnly = { old: existing.costNamesFromListOnly, new: costNamesFromListOnly }
        }
        if (confirmHighRisk !== undefined && confirmHighRisk !== existing.confirmHighRisk) {
            changes.confirmHighRisk = { old: existing.confirmHighRisk, new: confirmHighRisk }
        }
        if (terminalsSetupByCompany !== undefined && terminalsSetupByCompany !== existing.terminalsSetupByCompany) {
            changes.terminalsSetupByCompany = { old: existing.terminalsSetupByCompany, new: terminalsSetupByCompany }
        }
        if (input.taxServerSetupByCompany !== undefined && input.taxServerSetupByCompany !== existing.taxServerSetupByCompany) {
            changes.taxServerSetupByCompany = { old: existing.taxServerSetupByCompany, new: input.taxServerSetupByCompany }
        }
        if (terminalsDirectAllowed !== undefined && terminalsDirectAllowed !== existing.terminalsDirectAllowed) {
            changes.terminalsDirectAllowed = { old: existing.terminalsDirectAllowed, new: terminalsDirectAllowed }
        }
        if (permissionLeftShown !== undefined && permissionLeftShown !== existing.permissionLeftShown) {
            changes.permissionLeftShown = { old: existing.permissionLeftShown, new: permissionLeftShown }
        }
        if (taskCheckInsCount !== undefined && taskCheckInsCount !== existing.taskCheckInsCount) {
            changes.taskCheckInsCount = { old: existing.taskCheckInsCount, new: taskCheckInsCount }
        }
        if (taskRatingOptional !== undefined && taskRatingOptional !== existing.taskRatingOptional) {
            changes.taskRatingOptional = { old: existing.taskRatingOptional, new: taskRatingOptional }
        }
        if (obligationRatingOptional !== undefined && obligationRatingOptional !== existing.obligationRatingOptional) {
            changes.obligationRatingOptional = { old: existing.obligationRatingOptional, new: obligationRatingOptional }
        }
        if (employeeAppraisal !== undefined && employeeAppraisal !== existing.employeeAppraisal) {
            changes.employeeAppraisal = { old: existing.employeeAppraisal, new: employeeAppraisal }
        }
        if (appraisalTopForEveryone !== undefined && appraisalTopForEveryone !== existing.appraisalTopForEveryone) {
            changes.appraisalTopForEveryone = { old: existing.appraisalTopForEveryone, new: appraisalTopForEveryone }
        }
        if (companyReportsOn !== undefined && companyReportsOn !== existing.companyReportsOn) {
            changes.companyReportsOn = { old: existing.companyReportsOn, new: companyReportsOn }
        }
        if (ratingDetailsShown !== undefined && ratingDetailsShown !== existing.ratingDetailsShown) {
            changes.ratingDetailsShown = { old: existing.ratingDetailsShown, new: ratingDetailsShown }
        }
        if (reimbursementMethods && [...reimbursementMethods].sort().join() !== existing.reimbursementMethods.join()) {
            changes.reimbursementMethods = { old: existing.reimbursementMethods, new: [...reimbursementMethods].sort() }
        }
        if (clientExpenseCorrections !== undefined && clientExpenseCorrections !== existing.clientExpenseCorrections) {
            changes.clientExpenseCorrections = { old: existing.clientExpenseCorrections, new: clientExpenseCorrections }
        }
        if (receiptsAsked !== undefined && receiptsAsked !== existing.receiptsAsked) {
            changes.receiptsAsked = { old: existing.receiptsAsked, new: receiptsAsked }
        }
        if (receiptFrom !== undefined && receiptFrom.toFixed(2) !== existing.receiptFrom.toFixed(2)) {
            changes.receiptFrom = { old: existing.receiptFrom.toFixed(2), new: receiptFrom.toFixed(2) }
        }

        if (Object.keys(changes).length > 0) {
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log('UPDATE_COMPANY', 'COMPANY', id, {
                ...settingsAuthor(session),
                details: changes
            })
        }
        if (changes.name || changes.nameAr) await learnSpellings(id, ['company'])

        return updated
    }

    /**
     * Stores a company's logo, replacing whatever it had.
     *
     * The bytes are validated and uploaded here rather than the caller handing
     * over a URL. That is the point of the whole endpoint: `logoUrl` is only
     * ever a URL this app minted from a file it checked, so there is no shape
     * of request that can aim a company's every page load at another server.
     */
    /**
     * One company's names, icons and logo — the three things a screen renders
     * with, and nothing else.
     *
     * Returns null for an id that matches no company, so a stale cookie naming
     * a deleted company falls back to the defaults rather than erroring on a
     * page load.
     */
    /** What a company's own people are shown of its settings (lib/company-settings-access.ts). */
    static async settingsExposure(companyId: string) {
        return prisma.company.findUnique({
            where: { id: companyId },
            select: {
                id: true, adminSettingsEnabled: true, adminSettingsTabs: true,
                // The company's own brand colour, for the dashboard layout,
                // which reads this row on every page anyway (UI_PLAN.md §4.6).
                brandColour: true,
                // Whether it uses cash advances, for My cash advance in the
                // side bar (CLIENTS_PLAN.md §7.5), read with it.
                cashAdvancesAllowed: true, cashAdvancesOn: true,
                // Whether its people set its fingerprint terminals up
                // (ATTENDANCE_PLAN.md §17.10).
                terminalsSetupByCompany: true,
                // And its tax server (TAX_SERVER_PLAN.md).
                taxServerSetupByCompany: true,
                // A tab tied to a module exists only for a company holding it.
                package: { select: { hasCompanyManagement: true, hasHR: true, hasAttendanceTerminals: true, hasAttendanceMobile: true, hasClientPortal: true } },
            },
        })
    }

    static async getBranding(companyId: string): Promise<CompanyBranding | null> {
        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { moduleLabels: true, moduleIcons: true, logoUrl: true, name: true, nameAr: true },
        })
        if (!company) return null
        return {
            moduleLabels: company.moduleLabels,
            moduleIcons: company.moduleIcons,
            logoUrl: company.logoUrl,
            // Its name in both languages, for the side bar beside its logo (PR 410).
            name: company.name,
            nameAr: company.nameAr,
        }
    }

    static async setLogo(companyId: string, bytes: Buffer, session: any) {
        const existing = await prisma.company.findUnique({
            where: { id: companyId },
            select: { id: true, name: true, logoUrl: true },
        })
        if (!existing) throw new Error("COMPANY_NOT_FOUND")

        const verdict = validateLogo(bytes)
        if (!verdict.ok) return verdict

        // Named from the format that was detected, not from what the file
        // arrived called — lib/storage.ts derives the stored content-type from
        // the extension, so this is what keeps that content-type honest.
        const named = new File([new Uint8Array(bytes)], `logo${logoExtension(verdict.info.format)}`)
        const url = await uploadToCloud(named, `${companyId}/logos`)

        const updated = await prisma.company.update({
            where: { id: companyId },
            data: { logoUrl: url },
        })

        // Best-effort, and after the row is written: an orphaned file costs
        // storage, while deleting the old one first and then failing the update
        // would leave the company pointing at a file that no longer exists.
        await this.removeStoredLogo(existing.logoUrl)

        const { AuditLogService } = await import("./audit-log.service")
        await AuditLogService.log('UPDATE_COMPANY', 'COMPANY', companyId, {
            ...settingsAuthor(session),
            details: {
                companyName: existing.name,
                logoUrl: { old: existing.logoUrl, new: url },
                dimensions: `${verdict.info.width}x${verdict.info.height}`,
                format: verdict.info.format,
            },
        })

        return { ok: true as const, logoUrl: updated.logoUrl }
    }

    /** Removes a company's logo and the file behind it. */
    static async clearLogo(companyId: string, session: any) {
        const existing = await prisma.company.findUnique({
            where: { id: companyId },
            select: { id: true, name: true, logoUrl: true },
        })
        if (!existing) throw new Error("COMPANY_NOT_FOUND")
        if (!existing.logoUrl) return { ok: true as const, logoUrl: null }

        await prisma.company.update({ where: { id: companyId }, data: { logoUrl: null } })
        await this.removeStoredLogo(existing.logoUrl)

        const { AuditLogService } = await import("./audit-log.service")
        await AuditLogService.log('UPDATE_COMPANY', 'COMPANY', companyId, {
            ...settingsAuthor(session),
            details: { companyName: existing.name, logoUrl: { old: existing.logoUrl, new: null } },
        })

        return { ok: true as const, logoUrl: null }
    }

    /** Deletes the bucket object behind a logo URL, if it is one of ours.
     *  Never throws: losing the file is a storage cost, not a failed request. */
    private static async removeStoredLogo(url: string | null | undefined) {
        const path = bucketPathFor(url)
        if (!path || !url) return
        try {
            const kept = await prisma.issuedClientStatement.findFirst({ where: { logoUrl: url }, select: { id: true } })
            if (kept) return
            const { supabase } = await import("@/lib/storage")
            await supabase?.storage.from('app-assets').remove([path])
        } catch (e) {
            console.error('[CompanyService] failed to remove old logo', path, e)
        }
    }

    static async delete(id: string, session: any) {
        // Cannot be undone: an authenticator code from this session within the
        // hour (lib/step-up.ts), asked for and re-sent by the screen's
        // StepUpInterceptor. It replaced a passcode that was written into the
        // code itself, and that the page checked but never sent, so deleting
        // a company always failed.
        await assertRecentStepUp(session)
        const company = await prisma.company.findUnique({
            where: { id },
            include: {
                users: { select: { id: true } },
            }
        })

        if (!company) throw new Error("COMPANY_NOT_FOUND")
        if (company.name === 'SHSD') throw new Error("CANNOT_DELETE_SHSD")

        const { RecordService } = await import("./record.service")
        const { deleted, recordFiles } = await prisma.$transaction(async (tx) => {
            // Prisma cascades (onDelete: Cascade) in schema.prisma will handle:
            // - Tasks, Obligations, Requests, Payments
            // - Users and their personal data (Notifications, Salary, etc.)
            // - Clients, and their record sections and records
            // The records' files are in storage, outside the database: listed
            // here, and removed once the company is gone.
            const recordFiles = await RecordService.filesOfCompany(tx, id)

            const deleted = await tx.company.delete({ where: { id } })

            // Audit Log (Centralized)
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log('DELETE_COMPANY', 'COMPANY', id, {
                tx,
                superAdminId: session.user.id,
                details: { name: company.name }
            })

            return { deleted, recordFiles }
        })
        await RecordService.removeUnused(recordFiles, id)
        // Then whatever else it stored under its own folder: its logo, its
        // people's photos, their tasks' files. Best effort, as the company
        // is already gone: what storage refuses is left to the orphan sweep.
        const { MaintenanceService } = await import("./maintenance.service")
        await MaintenanceService.removeFolder(id).catch(error => console.error("[COMPANY_DELETE] Removing the company's files failed", { companyId: id, error }))
        return deleted
    }

    /**
     * Fetch all payments for a company. Each unpaid one carries the period
     * marking it paid now would buy (`ifPaid`), so the page can say it before
     * it's asked, worked out here as updatePaymentStatus works it out: in the
     * server's timezone, where the browser's calendar arithmetic could land
     * on another day near a month's end (Codex on PR 172).
     */
    static async getPayments(companyId: string, now: Date = new Date()) {
        const payments = await prisma.companyPayment.findMany({
            where: { companyId },
            orderBy: { createdAt: 'desc' },
            include: { company: { select: { name: true } } }
        })
        return payments.map(payment => {
            const unpaid = payment.status !== 'PAID' && isSubscriptionType(payment.subscriptionType)
            const ifPaid = unpaid
                ? periodIfPaid(payments.filter(p => p.status === 'PAID' && p.id !== payment.id), payment.subscriptionType as SubscriptionType, now)
                : undefined
            return { ...serializeCompanyPayment(payment), ifPaid }
        })
    }

    /**
     * The companies list with each company's computed subscription state.
     *
     * State, filtering and sorting are all resolved in memory rather than in
     * SQL, because the state is a conclusion drawn from several facts (trial
     * preset, extensions, the furthest paid period, its grace extension) and
     * expressing that as a query would mean a second implementation of
     * resolveSubscriptionState that could disagree with the first. One rule,
     * one implementation — the point of §4.
     *
     * That means every company is loaded before paging. Deliberate at this
     * scale: a handful of companies today, and the row is small. If this ever
     * reaches thousands, the fix is a materialised state column refreshed by
     * the daily job — not a hand-written query duplicating the rule.
     */
    static async listWithSubscription(options: {
        page?: number
        limit?: number
        filter?: 'all' | 'needs-attention' | 'banned'
        sort?: 'name' | 'date'
        /** Part of a name, in either language, any case (the Super Admin's pages part 3a; PR 410). The counts stay the whole list's. */
        search?: string
        /** The page's language, which Sort by name follows (PR 410). */
        locale?: Locale
        now?: Date
    } = {}) {
        const { page = 1, limit = 10, filter = 'all', sort = 'name', search = '', locale = 'en', now = new Date() } = options

        const companies = await prisma.company.findMany({
            orderBy: { name: 'asc' },
            select: {
                id: true,
                name: true,
                nameAr: true,
                usernameCode: true,
                usernameNext: true,
                isBanned: true,
                createdAt: true,
                trialPreset: true,
                trialExtensionDays: true,
                package: {
                    select: { id: true, name: true, hasCompanyManagement: true, hasHR: true, hasAttendanceTerminals: true, hasAttendanceMobile: true, hasClientPortal: true },
                },
                // The furthest-reaching confirmed period. Postgres sorts NULLs
                // first on DESC, so a lifetime row (endDate null) wins — which
                // is correct: nothing outlasts a subscription that never ends.
                payments: {
                    where: { status: 'PAID' },
                    orderBy: { endDate: 'desc' },
                    take: 1,
                    select: { endDate: true, graceExtensionHours: true },
                },
                _count: { select: { payments: { where: { status: 'UNPAID' } } } },
            },
        })

        const rows = companies.map(company => {
            const facts = {
                createdAt: company.createdAt,
                trialPreset: company.trialPreset,
                trialExtensionDays: company.trialExtensionDays,
                latestPaidPeriod: company.payments[0] ?? null,
                hasUnpaidPayment: company._count.payments > 0,
            }
            const status = resolveSubscriptionState(facts, now)

            return {
                id: company.id,
                name: company.name,
                // Its name in Arabic, for the Edit dialog and the page's language (PR 408).
                nameAr: company.nameAr,
                // For the Edit dialog: the code, and whether it's fixed now.
                usernameCode: company.usernameCode,
                usernameLocked: company.usernameNext > 0,
                isBanned: company.isBanned,
                package: company.package,
                hasUnpaidPayment: facts.hasUnpaidPayment,
                subscription: {
                    state: status.state,
                    date: status.date,
                    daysRemaining: status.daysRemaining,
                },
                needsAttention: needsAttention(facts, now),
            }
        })

        const found = search.trim() ? rows.filter(r => companyMatches(r, search)) : rows
        const filtered = filter === 'needs-attention' ? found.filter(r => r.needsAttention)
            : filter === 'banned' ? found.filter(r => r.isBanned) : found

        const sorted = sort === 'date'
            ? [...filtered].sort((a, b) => {
                // Soonest first. A company with no date — lifetime, or
                // grandfathered — has nothing to be soon, so it sorts last
                // rather than to the top as a zero would.
                const aDate = a.subscription.date?.getTime()
                const bDate = b.subscription.date?.getTime()
                if (aDate === undefined && bDate === undefined) return a.name.localeCompare(b.name)
                if (aDate === undefined) return 1
                if (bDate === undefined) return -1
                return aDate - bDate
            })
            : companiesInOrder(filtered, locale)

        const total = sorted.length
        const skip = (page - 1) * limit

        return {
            data: sorted.slice(skip, skip + limit),
            total,
            page,
            totalPages: Math.ceil(total / limit),
            // So the UI can say "12 of 40 need attention" without a second call,
            // and can tell "nothing needs attention" apart from "no companies".
            totalCompanies: rows.length,
            needsAttentionCount: rows.filter(r => r.needsAttention).length,
            bannedCount: rows.filter(r => r.isBanned).length,
        }
    }

    /**
     * Create a new unpaid payment record for a company.
     */
    static async createPayment(companyId: string, cost: number, subscriptionType: string, session: any) {
        const payment = await prisma.companyPayment.create({
            data: {
                companyId,
                cost,
                subscriptionType,
                status: 'UNPAID'
            }
        })

        // Audit Log (Centralized)
        const { AuditLogService } = await import("./audit-log.service")
        await AuditLogService.log('CREATE_COMPANY_PAYMENT', 'COMPANY_PAYMENT', payment.id, {
            superAdminId: session.user.id,
            details: { companyId, cost, subscriptionType }
        })

        return serializeCompanyPayment(payment)
    }

    /**
     * Mark a payment as PAID and compute the period it buys.
     *
     * Two rules live here, both of which used to be wrong:
     *
     * 1. A renewal continues from the end of the period already paid for, not
     *    from today. Paying a week early previously threw that week away.
     * 2. A "month" is a calendar month. It used to be 30 days while a year was a
     *    calendar year, so twelve monthly payments bought 360 days — the
     *    customer lost five days a year and nobody would ever have noticed.
     *
     * Neither is retroactive: endDate is written once, here, so rows confirmed
     * before this change keep the dates they were given.
     */
    static async updatePaymentStatus(paymentId: string, status: string, session: any) {
        if (status !== 'PAID') throw new Error("ONLY_PAID_SUPPORTED")

        const payment = await prisma.companyPayment.findUnique({ where: { id: paymentId } })
        if (!payment) throw new Error("PAYMENT_NOT_FOUND")
        if (!isSubscriptionType(payment.subscriptionType)) throw new Error("UNKNOWN_SUBSCRIPTION_TYPE")

        const now = new Date()

        // Carried on from the furthest-out period this company already holds,
        // or from now; a lifetime one held (a null endDate) is nothing to
        // extend. periodIfPaid is the one rule, so the period getPayments said
        // before it was asked is the one written here (Codex on PR 172).
        const paid = await prisma.companyPayment.findMany({
            where: { companyId: payment.companyId, status: 'PAID', id: { not: paymentId } },
            select: { endDate: true }
        })
        const { start: startDate, end: endDate } = periodIfPaid(paid, payment.subscriptionType, now)

        // Both writes are one event — a new period begins — so they commit
        // together. A confirmed payment whose company kept a stale "locked"
        // notice marker would never warn that customer again.
        const [updated] = await prisma.$transaction([
            prisma.companyPayment.update({
                where: { id: paymentId },
                data: {
                    status: 'PAID',
                    paidAt: now,
                    startDate,
                    endDate,
                    // A new period gets its reminders back. Any endDate write
                    // must do this, or the ladder stays spent and the period
                    // expires in silence — the exact failure the old boolean had.
                    remindersSent: [],
                },
            }),
            prisma.company.update({
                where: { id: payment.companyId },
                data: { lifecycleNoticesSent: [] },
            }),
        ])

        // Audit Log (Centralized)
        const { AuditLogService } = await import("./audit-log.service")
        await AuditLogService.log('CONFIRM_COMPANY_PAYMENT', 'COMPANY_PAYMENT', paymentId, {
            superAdminId: session.user.id,
            details: { companyId: payment.companyId, cost: Number(payment.cost), endDate }
        })

        return serializeCompanyPayment(updated)
    }

    /**
     * Delete an UNPAID payment record.
     */
    static async deletePayment(paymentId: string, session: any) {
        const payment = await prisma.companyPayment.findUnique({ where: { id: paymentId } })
        if (!payment) throw new Error("PAYMENT_NOT_FOUND")
        if (payment.status === 'PAID') throw new Error("CANNOT_DELETE_PAID")

        const deleted = await prisma.companyPayment.delete({ where: { id: paymentId } })

        // Audit Log (Centralized)
        const { AuditLogService } = await import("./audit-log.service")
        await AuditLogService.log('DELETE_COMPANY_PAYMENT', 'COMPANY_PAYMENT', paymentId, {
            superAdminId: session.user.id,
            details: { companyId: payment.companyId, cost: Number(payment.cost) }
        })

        return serializeCompanyPayment(deleted)
    }

    /**
     * Daily expiry reminders: the 14 / 3 / 1 ladder.
     *
     * Which rung a subscription is due for is decided by `decideReminder`, a
     * pure function — this method only gathers recipients and writes. The rungs
     * already spent live in `remindersSent`, replacing a single boolean that
     * could say something had been sent but not which, so it could never drive
     * more than one reminder and never survived an extension.
     *
     * Reminders now reach the company's own Admins as well as the platform's
     * Super Admins. Telling only the client is survivable while renewals are
     * chased by hand; once grace and lockout are automatic it is a trap, because
     * the customer's first warning would be the screen going red.
     */
    static async checkSubscriptions() {
        const now = new Date()
        const widestRung = Math.max(...REMINDER_RUNGS)
        const windowEnd = new Date(now.getTime() + widestRung * 24 * 60 * 60 * 1000)

        // Candidates: paid periods ending inside the widest rung's window that
        // have not spent every rung. A null endDate is a lifetime subscription
        // and is excluded by `gt: now` — it has no expiry to warn about, and
        // this is one of the places where treating null as a date would have
        // read as "expired in 1970".
        const expiringPayments = await prisma.companyPayment.findMany({
            where: {
                status: 'PAID',
                endDate: { gt: now, lte: windowEnd }
            },
            include: { company: { select: { id: true, name: true, nameAr: true } } }
        })

        if (expiringPayments.length === 0) {
            return { message: "No expiring subscriptions found", count: 0 }
        }

        // Super Admin recipients. The two sources are kept apart, not merged
        // into one id list: they come from different tables with independent
        // UUID spaces, and Notification addresses each through its own FK
        // column. Flattening them is precisely what used to break this job —
        // every SuperAdmin-table id was written to Notification.userId, which is
        // FK-constrained to User, so the insert threw and no expiry notification
        // was ever delivered.
        const [adminsFromTable, adminsFromUserRole] = await Promise.all([
            prisma.superAdmin.findMany({ select: { id: true } }),
            prisma.user.findMany({
                where: { role: 'SUPER_ADMIN', status: 'ACTIVE' },
                select: { id: true }
            })
        ])

        const superAdminIds = adminsFromTable.map(a => a.id)
        const platformUserIds = adminsFromUserRole.map(a => a.id)

        // The customer's own Admins, fetched per company rather than globally:
        // a billing message naming a company must never reach another company's
        // Admin, and this codebase has shipped cross-tenant leaks before.
        const companyIds = Array.from(new Set(expiringPayments.map(p => p.company.id)))
        const companyAdmins = await prisma.user.findMany({
            where: { companyId: { in: companyIds }, role: 'ADMIN', status: 'ACTIVE' },
            select: { id: true, companyId: true }
        })
        const adminsByCompany = new Map<string, string[]>()
        for (const admin of companyAdmins) {
            if (!admin.companyId) continue
            const list = adminsByCompany.get(admin.companyId) ?? []
            list.push(admin.id)
            adminsByCompany.set(admin.companyId, list)
        }

        let notificationsCreated = 0
        let remindersSent = 0

        for (const payment of expiringPayments) {
            const daysLeft = daysUntil(payment.endDate, now)
            if (daysLeft === null) continue

            const decision = decideReminder(daysLeft, payment.remindersSent)

            // Nothing due, but rungs may still need recording — a first sighting
            // mid-period spends the rungs whose moment predates it, so they can
            // never fire late as a backlog.
            if (decision.send === null) {
                if (decision.markSent.length > 0) {
                    await prisma.companyPayment.update({
                        where: { id: payment.id },
                        data: { remindersSent: { push: decision.markSent } }
                    })
                }
                continue
            }

            const endsOn = { date: payment.endDate!.toISOString() }
            const operatorMessage = { key: 'notice_subscription_expiring_operator' as const, params: { company: companyParam(payment.company), days: decision.send, date: endsOn } }
            const customerMessage = { key: 'notice_subscription_expiring' as const, params: { days: decision.send, date: endsOn } }

            // relatedId carries a dashboard path rather than the payment id. The
            // bell has to reach that company's billing page, which needs the
            // companyId, and a notification row has only one related-id column.
            // This is the same convention the NOTE type already uses, and
            // NotificationBell dispatches on the leading slash.
            const operatorTarget = `/dashboard/companies/${payment.company.id}/payments`
            const customerAdminIds = adminsByCompany.get(payment.company.id) ?? []

            // With nobody to tell, the rung is not spent. Recording it would burn
            // the reminder against a delivery that never happened, and the next
            // run — by which time a Super Admin may exist — would stay silent.
            if (superAdminIds.length + platformUserIds.length + customerAdminIds.length === 0) {
                continue
            }

            // One transaction per payment covering both the inserts and the rung
            // record: previously the flag was written outside any transaction and
            // after the inserts, so a failure partway through left recipients
            // notified with nothing recorded, and the next run notified them again.
            await prisma.$transaction(async (tx) => {
                await NotificationService.notifySuperAdmins(superAdminIds, 'SUBSCRIPTION_EXPIRY', operatorMessage, operatorTarget, tx)
                await NotificationService.notifyMany(platformUserIds, 'SUBSCRIPTION_EXPIRY', operatorMessage, operatorTarget, tx)
                // No link for the customer: the billing page is Super Admin only,
                // and a notification that navigates to a 403 is worse than one
                // that does not navigate at all.
                await NotificationService.notifyMany(customerAdminIds, 'SUBSCRIPTION_EXPIRY', customerMessage, undefined, tx)
                await tx.companyPayment.update({
                    where: { id: payment.id },
                    data: { remindersSent: { push: decision.markSent } }
                })
            })

            notificationsCreated += superAdminIds.length + platformUserIds.length + customerAdminIds.length
            remindersSent++
        }

        return { expiringFound: expiringPayments.length, remindersSent, notificationsSent: notificationsCreated }
    }
}

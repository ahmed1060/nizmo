import { prisma } from "@/lib/prisma"
import { toMinor } from "@/lib/payroll"
import { changesOf } from "@/lib/audit-changes"
import { learnSpellings } from "./name-spelling.service"
import { can } from "@/lib/permissions/can"
import { Prisma, UserStatus } from "@prisma/client"
import { supabase } from "@/lib/storage"
import { RoleAssignmentService } from "./role-assignment.service"
import bcrypt from "bcryptjs"
import { freeUsername, generateUsername, usernameReserved, usernameTaken } from "@/lib/username"
import { isUsernameClash, usernameFromEmail } from "@/lib/username-rules"
import { clientAccountHasEmail, isEmailClash } from "@/lib/account-email"
import { generateTempPassword } from "@/lib/generate-password"

import { CreateUserInput, UpdateUserInput } from "../validations/user.schema"
import { arabicBeside, hasArabic } from "@/lib/names"
import { calendarDateStr, calendarMonth, calendarYear, DEFAULT_TIME_ZONE } from "@/lib/time"
import { inContractStartRange, startOfDate } from "@/lib/contract-start"
import { LOCK_WAIT, lockMonths, lockedMonths } from "./attendance-lock"
import { effectiveFromChoice } from "@/lib/salary-history"
import { eventForStatusChange } from "@/lib/employment"
import type { SuspensionAnswer } from "@/lib/suspension-pay"
import { checkTeamAssignment, clearsOwnLeader, stripsLeadership } from "@/lib/team-assignment"
import { notifyTeamMoves } from "./team-notify.service"
import { TeamHandOff, type Rehome } from "./team-handoff.service"
import { assertStepUp, assertRecentStepUp } from "@/lib/step-up"
import { sessionHasModule } from "@/lib/features/require"
import { requiredMobileNumber } from "@/lib/employee-mobile"
import { keepAfterChange } from "@/lib/session-kept"
import { noBrowserTrusted } from "./trusted-device.service"
import { confirmOwnPassword, ownPasswordMatches } from "@/lib/own-password"
import { assertOwnNewPassword } from "@/lib/new-password-check"
import { ONLINE_WINDOW_MS } from "@/lib/presence"
import { SEQ_MAX, type TabReport, type TabState } from "@/lib/tab-presence"
import { keepsOwnerAnAdmin } from "./owner.service"

/**
 * The account statuses a status write may set. ARCHIVED and DELETED come only
 * from ending a contract and deleting, which carry their own permissions.
 */
const SETTABLE_STATUSES = ["ACTIVE", "OFFLINE", "SUSPENDED"] as const

/**
 * What an edit writes that the audit log doesn't say changed: a password, and
 * what goes with a new one (the forced change it satisfies, and the sessions
 * it ends and keeps, and the browsers it stops trusting).
 */
const UNLOGGED = new Set(['password', 'mustChangePassword', 'sessionVersion', 'keptSession', 'trustedDevices'])

/** What the audit log keeps of a suspension lifted: whether its days were deducted from pay, and how many. */
const suspensionLogged = (answer: SuspensionAnswer | null) => (answer ? { deductSuspension: answer.deduct, suspendedDays: answer.days } : {})

/**
 * The session a new password of one's own keeps (lib/session-kept.ts), from
 * the account as this write moves it on: its row is locked first, so two
 * saves at once each see what the other wrote. Worked out from the row as it
 * was read before, two saves from the same browser each named the version
 * after the first, and the account, moved on twice, kept neither (Codex on
 * PR 228).
 */
async function keepAsWritten(tx: Prisma.TransactionClient, table: 'User' | 'SuperAdmin', id: string, from: { sid?: unknown; sessionVersion?: unknown }): Promise<string | null> {
    type Row = { sessionVersion: number; keptSession: string | null }
    const [account] = table === 'User'
        ? await tx.$queryRaw<Row[]>`SELECT "sessionVersion", "keptSession" FROM "User" WHERE id = ${id} FOR UPDATE`
        : await tx.$queryRaw<Row[]>`SELECT "sessionVersion", "keptSession" FROM "SuperAdmin" WHERE id = ${id} FOR UPDATE`
    return account ? keepAfterChange(account, from) : null
}

/**
 * This month in a company's calendar, as its payroll names it ("2026-11"),
 * and the calendar: the month a salary for this month's payroll is dated
 * from (LATER_CHANGES_PLAN.md §7.13, PR 437).
 */
async function salaryMonth(companyId: string | null, now: Date): Promise<{ zone: string; key: string }> {
    const company = companyId ? await prisma.company.findUnique({ where: { id: companyId }, select: { timezone: true } }) : null
    const zone = company?.timezone ?? DEFAULT_TIME_ZONE
    const { year, month } = calendarMonth(now, zone)
    return { zone, key: `${year}-${String(month).padStart(2, '0')}` }
}

/** The month after one named as payroll names it, "2026-12" after "2026-11". */
function monthAfter(month: string): string {
    const year = Number(month.slice(0, 4))
    const m = Number(month.slice(5, 7))
    return m === 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, '0')}`
}

export class UserService {
    static async create(input: CreateUserInput, session: any) {
        const userRole = session.user.role
        const { firstName, lastName, firstNameAr, lastNameAr, email, password, role, roleId, gender, companyId, username } = input
        // Each of these is its own permission, as it is when editing somebody
        // (update() below): creating an account is not a way round them. What
        // the creator may not set is not written, as an edit leaves it; the
        // form does not offer those fields to them. Nor what the company's
        // package doesn't include: pay is Payroll's, a day off balance Day
        // off's (DESIGN.md §5.5, Page layout).
        const salary = can(session.user, "salary.edit") && sessionHasModule(session, "PAYROLL") ? input.salary : undefined
        const canCredit = can(session.user, "dayoff.adjust_credit") && sessionHasModule(session, "DAY_OFF")
        const dayOffCredit = canCredit ? input.dayOffCredit : undefined
        const baseDayOffCredit = canCredit ? input.baseDayOffCredit : undefined
        const teamLeaderId = can(session.user, "employees.assign_team") ? input.teamLeaderId : undefined

        // 1. Role Restrictions
        //
        // Who may create at all, before which role they may create. This half
        // was missing: the rule below governs making an ADMIN, and everything
        // beneath it was open, so an employee could create a TEAM_LEADER and
        // sign into it. The route now carries allowedRoles too, and this is
        // deliberately not just a duplicate of it — the route's gate protects
        // the HTTP entry point, this one protects the operation, so a second
        // caller (a script, a future endpoint, an import) cannot reopen it by
        // forgetting an options object.
        if (!can(session.user, "employees.create")) {
            throw new Error("ONLY_ADMIN_CAN_CREATE_USERS")
        }

        const newUserRole = role || 'EMPLOYEE'
        if ((newUserRole === 'ADMIN' || newUserRole === 'SUPER_ADMIN') && userRole !== 'SUPER_ADMIN') {
            throw new Error("ONLY_SUPER_ADMIN_CAN_CREATE_ADMIN")
        }

        const mobile = requiredMobileNumber(input.whatsappNumber)
        if (!mobile.ok) throw new Error(mobile.code)

        // 2. Company Context
        let targetCompanyId = (session.user as any).companyId
        if (userRole === 'SUPER_ADMIN' && companyId) targetCompanyId = companyId

        if (!targetCompanyId && userRole !== 'SUPER_ADMIN') throw new Error("TARGET_COMPANY_NOT_FOUND")

        // Which role they start on (ROLES_PLAN.md §6.4). An ordinary new
        // account starts on the company's default role. Anything else — a
        // role picked by id, or a Team Leader or Admin by kind — is handing a
        // role out, and goes through the same rules as changing one later: it
        // takes employees.assign_role, and only a role the creator could hand
        // out anyway. Without that, creating an account would be a way round
        // assigning one.
        const assignment = await (async () => {
            if (!targetCompanyId || newUserRole === 'SUPER_ADMIN') return RoleAssignmentService.builtIn(prisma, newUserRole, targetCompanyId)
            if (!roleId && newUserRole === 'EMPLOYEE') return RoleAssignmentService.defaultFor(prisma, targetCompanyId)
            if (!can(session.user, "employees.assign_role")) throw new Error("FORBIDDEN_ROLE_ASSIGNMENT")
            const id = roleId ?? (await RoleAssignmentService.builtIn(prisma, newUserRole, targetCompanyId)).roleId!
            return RoleAssignmentService.chosen(prisma, session.user, id, { companyId: targetCompanyId })
        })()

        // Who manages the new hire. Checked against the leader's real row, not
        // the id the form sent — the id is the only thing a caller controls,
        // and every rule worth having is about the row behind it.
        if (teamLeaderId) {
            const leader = await prisma.user.findUnique({
                where: { id: teamLeaderId },
                select: { id: true, role: true, companyId: true, status: true },
            })
            if (!leader) throw new Error("TEAM_LEADER_NOT_FOUND")
            const verdict = checkTeamAssignment(
                { id: "", role: assignment.role, companyId: targetCompanyId },
                leader,
            )
            if (!verdict.ok) throw new Error(verdict.refusal.code)
        }

        // 3. Security
        const existingUser = await prisma.user.findUnique({ where: { email } })
        // One of a client's people has it, capitals aside: one email, one
        // account (CLIENT_PORTAL_PLAN.md §5.1). The database holds the rule.
        if (existingUser || await clientAccountHasEmail(email)) throw new Error("USER_ALREADY_EXISTS")

        const hashedPassword = await bcrypt.hash(password, 10)

        // 4. Username Logic
        //
        // One username, one account, capitals aside: nobody else, a company's
        // person or a Super Admin, has the one typed.
        const typedUsername = username
        if (typedUsername) {
            if (await usernameTaken(typedUsername)) throw new Error("USERNAME_IN_USE")
            // ds7 when ds is another company's code: that company would one
            // day make it up for somebody of its own.
            if (await usernameReserved(typedUsername, targetCompanyId ?? null)) throw new Error("USERNAME_RESERVED")
        }
        const madeUp = () => targetCompanyId ? generateUsername(targetCompanyId) : freeUsername(usernameFromEmail(email))
        let finalUsername = typedUsername || await madeUp()

        // 5. Database Transaction
        //
        // The user row, the hiring event and the opening salary go in together,
        // because payroll reads the last two and not the first.
        //
        // Writing only the row is what shipped, and it made the intended
        // onboarding flow — Employees, Add Employee, set a salary — produce
        // somebody the register could never pay. A person's employed span only
        // opens on a HIRED or REINSTATED event (lib/employment.ts), and
        // eventForStatusChange has no transition that yields HIRED: it maps
        // status changes, and being created is not one. So compute() skipped
        // them on `timeline.employed.length === 0` forever. The only way
        // through was to archive the person and reinstate them, which is to say
        // fire and rehire somebody to hire them.
        //
        // User.salary is the same story one level down. It is the current rate,
        // a cache of the history; SalaryChange is what splitMonth actually
        // reads. A user row carrying 3000 with no SalaryChange resolves to "No
        // salary in effect" for every month there is.
        //
        // Both dated when their contract starts (LATER_CHANGES_PLAN.md §7.2,
        // PR 425): the start of that day in the company's calendar, today
        // unless given, from a year back to a year ahead. The employed span
        // and the rate begin at the same instant. They were dated at the
        // moment the account was made, so someone who started earlier had no
        // days, and no pay, before it.
        //
        // A Super Admin has no company and draws no salary — the payroll
        // module is about a company's own people.
        const isCompanyEmployee = Boolean(targetCompanyId) && assignment.role !== 'SUPER_ADMIN'
        let hiredAt = new Date()
        let startMonths: string[] = []
        let startedBefore = false
        if (isCompanyEmployee) {
            const company = await prisma.company.findUnique({ where: { id: targetCompanyId }, select: { timezone: true } })
            const zone = company?.timezone ?? DEFAULT_TIME_ZONE
            const today = calendarDateStr(new Date(), zone)
            const start = input.contractStart ?? today
            if (!inContractStartRange(start, today)) throw new Error("CONTRACT_START_OUT_OF_RANGE")
            hiredAt = startOfDate(start, zone)
            // Each month they're paid in, from the start to this one: a payroll
            // approved in any was paid without them (review on PR 425).
            const { monthsBetween } = await import("./attendance-engine.service")
            startMonths = monthsBetween(start, start < today ? today : start)
            startedBefore = start < today
        }

        const write = (name: string) => prisma.$transaction(async (tx) => {
            // Never from before a month whose payroll is approved: it was paid
            // without them, and nothing works it out again.
            if (startMonths.length > 0 && targetCompanyId) {
                await lockMonths(tx, targetCompanyId, startMonths)
                if ((await lockedMonths(tx, targetCompanyId, startMonths)).size > 0) throw new Error("PAYROLL_MONTH_LOCKED")
            }
            // role and roleId together, from the one place that writes them.
            const created = await tx.user.create({
                data: {
                    firstName, lastName, email, username: name, password: hashedPassword, whatsappNumber: mobile.number,
                    // The password Add employee sets is temporary, as a reset's
                    // is: they confirm their email, then choose their own, at
                    // their first sign-in (LATER_CHANGES_PLAN.md §7.60).
                    mustChangePassword: true,
                    // Their names in Arabic (LATER_CHANGES_PLAN.md §3, PR 398), or
                    // the names themselves where they're written in Arabic.
                    firstNameAr: arabicBeside(firstName, firstNameAr) ?? null,
                    lastNameAr: arabicBeside(lastName, lastNameAr) ?? null,
                    ...assignment, status: 'OFFLINE', gender: gender || 'MALE', companyId: targetCompanyId,
                    teamLeaderId: teamLeaderId || null,
                    salary: salary || 0,
                    dayOffCredit: baseDayOffCredit !== undefined ? baseDayOffCredit : (dayOffCredit !== undefined ? dayOffCredit : 0),
                    baseDayOffCredit: baseDayOffCredit !== undefined ? baseDayOffCredit : (dayOffCredit !== undefined ? dayOffCredit : 0),
                    // F-14: the year this credit balance was actually granted,
                    // not a hardcoded year that goes stale for accounts created later.
                    lastDayOffResetYear: calendarYear(new Date())
                },
                select: { id: true, firstName: true, lastName: true, email: true, role: true, status: true, gender: true, username: true }
            })

            if (isCompanyEmployee) {
                const { EmploymentService } = await import("./employment.service")
                await EmploymentService.record({
                    userId: created.id,
                    type: 'HIRED',
                    effectiveFrom: hiredAt,
                    reason: 'Account created',
                    createdById: session?.user?.id ?? null,
                }, tx)

                const { SalaryHistoryService } = await import("./salary-history.service")
                await SalaryHistoryService.record({
                    userId: created.id,
                    monthlyAmount: Number(salary || 0),
                    effectiveFrom: hiredAt,
                    reason: 'Starting salary',
                    createdById: session?.user?.id ?? null,
                }, tx)
            }

            return created
        }, LOCK_WAIT)

        // Somebody given the same username a moment ago, between the check
        // and this save: a typed one is said to be in use, a made-up one is
        // made up again.
        let user: Awaited<ReturnType<typeof write>>
        for (let attempt = 0; ; attempt++) {
            try {
                user = await write(finalUsername)
                break
            } catch (error) {
                if (!isUsernameClash(error)) throw error
                if (typedUsername || attempt >= 2) throw new Error("USERNAME_IN_USE")
                finalUsername = await madeUp()
            }
        }

        // A contract that started before today: their days from it, once
        // it's written, as after any change to their job. Never failing what
        // was made: the nightly run catches up.
        if (startedBefore) {
            try {
                const { recomputeForPersonFrom } = await import("./attendance-recompute")
                await recomputeForPersonFrom(user.id, hiredAt)
            } catch (error) {
                console.error("[contract start] recompute after an account was made failed", user.id, error)
            }
        }

        // Audit Log (Centralized)
        const { AuditLogService } = await import("./audit-log.service")
        await AuditLogService.log('CREATE_USER', 'USER', user.id, {
            userId: userRole !== 'SUPER_ADMIN' ? session.user.id : null,
            superAdminId: userRole === 'SUPER_ADMIN' ? session.user.id : null,
            details: { email: email, role: assignment.role, roleId: assignment.roleId, companyId: targetCompanyId, whatsappNumber: { old: null, new: mobile.number } }
        })
        // What the company saves teaches it (LATER_CHANGES_PLAN.md §3.1, step 3a).
        await learnSpellings(targetCompanyId, ['employee'])

        return user
    }

    /**
     * `from` is the session asking, as its cookie names it (lib/session-kept.ts):
     * a new password of the account's own keeps it, where every other is ended.
     */
    static async update(input: UpdateUserInput, session: any, from?: { sid?: unknown; sessionVersion?: unknown } | null) {
        const userRole = session.user.role
        const { id, firstName, lastName, firstNameAr, lastNameAr, email, password, currentPassword, confirmPassword, role, roleId, actingUntil, gender, salary, companyId, avatar, dayOffCredit, baseDayOffCredit, username, status, teamLeaderId, reassignReportsTo, suspensionPay, whatsappNumber: typedWhatsApp } = input

        const regularUser = await prisma.user.findUnique({ where: { id } })
        const superAdminUser = !regularUser ? await prisma.superAdmin.findUnique({ where: { id } }) : null

        if (!regularUser && !superAdminUser) throw new Error("USER_NOT_FOUND")

        // Security: Company Isolation
        if (userRole !== 'SUPER_ADMIN' && regularUser) {
            const requesterCompanyId = (session.user as any).companyId
            if (regularUser.companyId !== requesterCompanyId) {
                throw new Error("CROSS_COMPANY_ACCESS_FORBIDDEN")
            }
        }

        const updateData: any = {}
        const isSelf = id === session.user.id

        // A Super Admin's own account is theirs and the other Super Admins'.
        // The company check above covers only a company's people, so without
        // this a company Admin could rewrite a Super Admin's name, email or
        // password.
        if (superAdminUser && !isSelf && userRole !== 'SUPER_ADMIN') throw new Error("FORBIDDEN")

        // The person being edited: a grant's scope, and the rule that nobody
        // decides their own role, pay or allowance (ROLES_PLAN.md §4.2, rules
        // 1 and 5), are checked against them. A team-scoped editor edits their
        // team, not the rest of the company; the route could only ask whether
        // they may edit anyone at all.
        const person = regularUser ? { companyId: regularUser.companyId, userId: regularUser.id, teamLeaderId: regularUser.teamLeaderId } : null
        if (person && !isSelf && !can(session.user, "employees.edit", person)) throw new Error("FORBIDDEN")

        // A person stays in the company they were added to, as the product
        // owner decided (2026-10-23). The edit form shows it and can't change
        // it; a request naming another one is refused, whoever sends it.
        if (regularUser && companyId !== undefined && (companyId || null) !== regularUser.companyId) throw new Error("COMPANY_CHANGE_FORBIDDEN")

        // The profile's own number, or edited through the existing employee permission.
        if (typedWhatsApp !== undefined) {
            if (!regularUser) throw new Error("FORBIDDEN")
            if (!isSelf) RoleAssignmentService.onlySuperAdminActsOnAdmins(session.user, regularUser)
            const kept = requiredMobileNumber(typedWhatsApp)
            if (!kept.ok) throw new Error(kept.code)
            updateData.whatsappNumber = kept.number
        }

        // 1. Name Change Restrictions
        // Their names in Arabic too (LATER_CHANGES_PLAN.md §3, PR 398): the
        // ones they have, sent back with the rest of the profile, are no change.
        // An Arabic taken from a name itself (below) is either a changed name's,
        // refused here already, or the very name, kept where it had none.
        const changes = (sent: string | undefined, kept: string | null) => sent !== undefined && sent !== kept
        // One's own name on an employee's or a team leader's footing is asked for, not changed.
        const nameByRequest = isSelf && !!regularUser && ['EMPLOYEE', 'TEAM_LEADER'].includes(regularUser.role)
        if (regularUser && nameByRequest) {
            if ((firstName && firstName !== regularUser.firstName) || (lastName && lastName !== regularUser.lastName)
                || changes(firstNameAr, regularUser.firstNameAr) || changes(lastNameAr, regularUser.lastNameAr)) {
                throw new Error("NAME_CHANGE_REQUIRES_ADMIN")
            }
        }

        // A name's English, sent, is written in English letters and has its
        // Arabic, sent with it or kept (LATER_CHANGES_PLAN.md §3.1, step 4b, PR
        // 403), as the profile's form sends both; its Arabic alone may be added.
        // Not one's own asked for, refused above where it changes, nor a Super
        // Admin's, kept once.
        if (regularUser && !nameByRequest) {
            const names = [['firstName', firstName, firstNameAr, regularUser.firstNameAr], ['lastName', lastName, lastNameAr, regularUser.lastNameAr]] as const
            for (const [field, en, ar, keptAr] of names) {
                if (!en) continue
                if (hasArabic(en)) throw Object.assign(new Error('NAME_IN_BOTH_LANGUAGES'), { field, why: 'Written in English letters' })
                if (!(ar ?? keptAr)?.trim()) throw Object.assign(new Error('NAME_IN_BOTH_LANGUAGES'), { field: `${field}Ar`, why: 'Needed in Arabic' })
            }
        }

        // 2. Basic Data
        if (firstName) updateData.firstName = firstName
        if (lastName) updateData.lastName = lastName
        // Their names in Arabic, or a name itself changed in Arabic by a form
        // that asks for one name only. A Super Admin's name is kept once.
        if (regularUser) {
            const firstAr = arabicBeside(firstName || undefined, firstNameAr, { en: regularUser.firstName, ar: regularUser.firstNameAr })
            const lastAr = arabicBeside(lastName || undefined, lastNameAr, { en: regularUser.lastName, ar: regularUser.lastNameAr })
            if (firstAr !== undefined) updateData.firstNameAr = firstAr
            if (lastAr !== undefined) updateData.lastNameAr = lastAr
        }
        if (email) {
            const currentEmail = regularUser?.email ?? superAdminUser?.email
            if (email !== currentEmail) {
                // F-27: email changes go through the verified flow
                // (VerificationCodeService + /api/account/email) instead —
                // applying one here would mean nothing ever confirmed the
                // new address is actually reachable. Only blocks *self*;
                // an admin correcting a different user's email is
                // unaffected. A protected SuperAdmin's email can't change
                // at all, self-edit or not — the frontend already disables
                // this field for self-edit (EmployeeProfileForm), this is
                // the backend half of that, since a disabled input is not
                // an authorization check.
                if (isSelf) throw new Error("EMAIL_CHANGE_REQUIRES_VERIFICATION")
                if (superAdminUser?.isProtected) throw new Error("TARGET_PROTECTED")
                // An email is the way into an account (forgot-password), so
                // changing it is taking the account over.
                if (regularUser) await RoleAssignmentService.mayTakeOver(session.user, regularUser)
                updateData.email = email
            }
        }
        if (password) {
            // Setting somebody else's password is its own permission: a role
            // may edit profiles without being able to take over accounts.
            if (person && !isSelf && !can(session.user, "employees.reset_password", person)) throw new Error("FORBIDDEN_PASSWORD_RESET")
            // And only for someone who could have given them their role:
            // whoever sets the password holds the account's access.
            if (regularUser && !isSelf) await RoleAssignmentService.mayTakeOver(session.user, regularUser)
            // WAVE 10: Security Gate for Admin Password Resets
            const targetRole = regularUser?.role || 'SUPER_ADMIN'
            if (['ADMIN', 'SUPER_ADMIN'].includes(targetRole) && !isSelf && userRole === 'SUPER_ADMIN') {
                // A recent authenticator code (lib/step-up.ts), in place of a
                // passcode written into the code that no screen ever sent.
                await assertRecentStepUp(session)
            }
            // One's own needs the current one, checked here (PR 229): the
            // profile asked for it, but only in the browser, so a session
            // someone else held could set a new password without knowing the
            // old one. Not asked again on the forced change after a temporary
            // password, from a session signed in with it: its version is the
            // one the temporary password moved the account to, which a
            // session from before it doesn't have.
            if (isSelf) {
                const account = (regularUser ?? superAdminUser)!
                const forced = account.mustChangePassword && from?.sessionVersion === account.sessionVersion
                if (!forced && !(currentPassword && await ownPasswordMatches(id, account.password, currentPassword))) {
                    throw new Error("CURRENT_PASSWORD_WRONG")
                }
                // One's own follows the rules (lib/password-rules.ts), and
                // isn't the one the account has, the temporary one included
                // (LATER_CHANGES_PLAN.md §7.60). Checked once it's shown the
                // account is theirs, so it never says whether a guess is right.
                await assertOwnNewPassword(password, account.password)
            }

            updateData.password = await bcrypt.hash(password, 10)
            // One's own satisfies a pending forced change. Somebody else's is
            // temporary, as a reset's is: they choose their own at their next
            // sign-in (LATER_CHANGES_PLAN.md §7.60), so it's only 8 to 72
            // characters, and nobody keeps a password someone else chose.
            updateData.mustChangePassword = !isSelf
            // And ends the account's sessions, each at its next check, but
            // for the one a person sets their own from (PR 228), worked out
            // as it's written (keepAsWritten). Signed in elsewhere with the
            // old password, such as by someone who had learned it, the
            // account stayed signed in there.
            updateData.sessionVersion = { increment: 1 }
            // Nor does any browser it trusted for two-factor stay trusted (PR 580).
            updateData.trustedDevices = noBrowserTrusted()
        }
        // Somebody else's password or email, the two ways into their account,
        // need the saver's own password, checked here (PR 231), as a temporary
        // password does (resetPassword): the profile asked for it, but only in
        // the browser. After the checks that the saver may change them, so a
        // save refused for those isn't a try.
        if (!isSelf && (updateData.password !== undefined || updateData.email !== undefined)) {
            await confirmOwnPassword(session.user, confirmPassword)
        }
        // The session asking, if a new password of its own may keep it.
        const keepFrom = password && isSelf ? from ?? null : null
        if (gender) updateData.gender = gender

        // 3. Avatar Management
        if (avatar !== undefined) {
            updateData.avatar = avatar
            const oldAvatar = regularUser?.avatar || superAdminUser?.avatar
            if (oldAvatar && oldAvatar !== avatar) {
                try {
                    const parts = oldAvatar.split('/app-assets/')
                    if (parts.length > 1) await supabase.storage.from('app-assets').remove([parts[1]])
                } catch (e) { console.error('[USER_AVATAR_DELETE_FAIL]', e) }
            }
        }

        // 4. Role & Privileged Fields
        if (regularUser && person) {
            if (roleId !== undefined && roleId !== regularUser.roleId) {
                // A role of the company's, by id (ROLES_PLAN.md §6.4), through
                // the rules for handing one out.
                if (isSelf) throw new Error("OWN_ROLE")
                if (!can(session.user, "employees.assign_role", person)) throw new Error("FORBIDDEN_ROLE_ASSIGNMENT")
                RoleAssignmentService.onlySuperAdminActsOnAdmins(session.user, regularUser)
                Object.assign(updateData, await RoleAssignmentService.chosen(prisma, session.user, roleId, { companyId: regularUser.companyId, userId: id }))
            } else if (role && can(session.user, "employees.assign_role", person)) {
                // By kind, as the form sent it before roles had ids. It sends
                // the current kind with every save, so only a different one is
                // a change: taking an unchanged one as a change would move
                // somebody on a company's own role — an HR Officer, say — back
                // to the built-in role of that kind whenever their profile was
                // saved.
                if ((role === 'ADMIN' || role === 'SUPER_ADMIN') && userRole !== 'SUPER_ADMIN') {
                    throw new Error("FORBIDDEN_ROLE_ASSIGNMENT")
                }
                if (role !== regularUser.role) {
                    RoleAssignmentService.onlySuperAdminActsOnAdmins(session.user, regularUser)
                    updateData.role = role
                }
            }

            if (username !== undefined && userRole === 'SUPER_ADMIN') {
                // Only a new one is checked: one from before codes may follow
                // another company's, and new capitals on their own are theirs.
                const changed = username.toLowerCase() !== regularUser.username.toLowerCase()
                if (changed && await usernameTaken(username, id)) throw new Error("USERNAME_IN_USE")
                if (changed && await usernameReserved(username, regularUser.companyId)) throw new Error("USERNAME_RESERVED")
                updateData.username = username
            }

            // Each field is its own permission: changing a salary and changing a
            // leave balance are different acts, and in Part B a company can give
            // them to different people. Each is its module's too, so neither is
            // written where the company's package leaves it out, as the profile
            // doesn't offer it there (DESIGN.md §5.5, Page layout).
            if (salary !== undefined && can(session.user, "salary.edit", person) && sessionHasModule(session, "PAYROLL")) {
                // Changing somebody's pay is high-risk (ROLES_PLAN.md §6.15); the
                // form sends the salary with every save, so only a new figure asks.
                if (Number(salary) !== Number(regularUser.salary)) await assertStepUp(session, "salary.edit")
                // Deliberately not written here. A salary change is an
                // effective-dated fact, not a field edit: it has to land in
                // SalaryChange as well, and the two have to move together or a
                // payslip computed from history will disagree with the number
                // an admin is looking at. SalaryHistoryService.record does both,
                // below, in the same transaction as the rest of the update.
                updateData.salary = salary
            }
            if (can(session.user, "dayoff.adjust_credit", person) && sessionHasModule(session, "DAY_OFF")) {
                if (dayOffCredit !== undefined) updateData.dayOffCredit = dayOffCredit
                if (baseDayOffCredit !== undefined) {
                    updateData.baseDayOffCredit = baseDayOffCredit
                    const currentYear = calendarYear(new Date())
                    const deductions = await prisma.dayOffRequest.aggregate({
                        where: { userId: id, status: 'APPROVED', deductionType: 'CREDIT', date: { gte: new Date(currentYear, 0, 1), lt: new Date(currentYear + 1, 0, 1) } },
                        _sum: { daysDeducted: true }
                    })
                    updateData.dayOffCredit = baseDayOffCredit - (deductions._sum.daysDeducted || 0)
                }
            }

            // One rule for account status, here and on the status route: who
            // holds employees.change_status over the person may set them
            // ACTIVE, OFFLINE or SUSPENDED. Ending a contract and deleting are
            // their own flows, with their own permissions, hand-off and
            // settlement; a status write must not be a way round them. The
            // form sends the current status with every save, so an unchanged
            // one is not a change.
            // Lifting a suspension says whether its days come out of pay
            // (LATER_CHANGES_PLAN.md §7.69), asked before anything is written.
            let lifting = false
            if (status !== undefined && status !== regularUser.status && can(session.user, "employees.change_status", person)) {
                if (!(SETTABLE_STATUSES as readonly string[]).includes(status)) throw new Error("STATUS_HAS_ITS_OWN_FLOW")
                RoleAssignmentService.onlySuperAdminActsOnAdmins(session.user, regularUser)
                updateData.status = status
                lifting = eventForStatusChange(regularUser.status, status) === "UNSUSPENDED"
                if (lifting) {
                    const { EmploymentService } = await import("./employment.service")
                    await EmploymentService.needsSuspensionAnswer(id, suspensionPay ?? null)
                }
            }
            // Answered for a suspension somebody else lifted meanwhile: said, not dropped.
            if (suspensionPay && !lifting && regularUser.status !== "SUSPENDED") {
                const { SuspensionOver } = await import("./employment.service")
                throw new SuspensionOver()
            }

            // 5. Team membership.
            //
            // Everything below reads the *resulting* person, not the current
            // one. A single request can change a role and an assignment
            // together, and validating against the row as it stands would
            // approve a combination that is invalid the moment it is written —
            // promoting somebody to TEAM_LEADER while handing them a leader,
            // for instance, which the flat structure forbids.
            // Set when a leader is being stripped and an Admin has said
            // where their team goes; applied in the same transaction as the
            // change itself.
            let rehome: Rehome | null = null

            const nextRole = updateData.role ?? regularUser.role

            // A leader cannot be stripped out from under their team. Four
            // edits do it and three do not look like demotion — see
            // stripsLeadership. The refusal names the people it is about,
            // because "reassign them first" without saying who sends an Admin
            // hunting through a list.
            if (stripsLeadership(regularUser, { role: updateData.role, status: updateData.status })) {
                rehome = await TeamHandOff.plan({ id, companyId: regularUser.companyId }, reassignReportsTo)
            }

            if (teamLeaderId !== undefined && can(session.user, "employees.assign_team")) {
                if (teamLeaderId === null) {
                    updateData.teamLeaderId = null
                } else {
                    const leader = await prisma.user.findUnique({
                        where: { id: teamLeaderId },
                        select: { id: true, role: true, companyId: true, status: true },
                    })
                    if (!leader) throw new Error("TEAM_LEADER_NOT_FOUND")
                    const verdict = checkTeamAssignment(
                        { id, role: nextRole, companyId: regularUser.companyId },
                        leader,
                    )
                    if (!verdict.ok) throw new Error(verdict.refusal.code)
                    updateData.teamLeaderId = teamLeaderId
                }
            }

            // The two below follow from a new role, a change already allowed
            // above, rather than being changes of their own, so they run for
            // whoever made that change. Tying them to the team
            // permission would let someone who may change a role but not assign
            // teams leave a Team Leader who is led.

            // Gaining a role clears the leader you had. Applied silently,
            // unlike losing one, because it costs nobody their visibility
            // — but it has to happen, or a TEAM_LEADER row keeps a
            // teamLeaderId and becomes a leader who is led.
            if (updateData.teamLeaderId === undefined && clearsOwnLeader(regularUser, updateData.role)) {
                updateData.teamLeaderId = null
            }

            // A new role takes its role and roleId from RoleAssignmentService,
            // together. A role chosen by id has both already. One chosen by
            // kind is the company's built-in role of the kind, handed out
            // under the same rules.
            if (updateData.roleId === undefined && updateData.role !== undefined) {
                const next = await RoleAssignmentService.builtIn(prisma, updateData.role, regularUser.companyId)
                Object.assign(updateData, next.roleId
                    ? await RoleAssignmentService.chosen(prisma, session.user, next.roleId, { companyId: regularUser.companyId, userId: id })
                    : next)
            }

            // An acting role (ROLES_PLAN.md §6.13): a role given until a date,
            // then back to the one they had. Given with a role change; alone,
            // it moves the end of a cover already running (null keeps the
            // cover role for good).
            const roleChanging = updateData.roleId !== undefined && updateData.roleId !== regularUser.roleId
            if (actingUntil !== undefined && !can(session.user, "employees.assign_role", person)) throw new Error("FORBIDDEN_ROLE_ASSIGNMENT")
            // A date from the form, or an instant a request already worked out.
            const until = actingUntil as string | Date | null | undefined
            const returnOn: Date | null | undefined = until
                ? RoleAssignmentService.returnOn(until, (await prisma.company.findUnique({ where: { id: regularUser.companyId! }, select: { timezone: true } }))?.timezone ?? DEFAULT_TIME_ZONE)
                : until === null ? null : undefined
            if (roleChanging) {
                Object.assign(updateData, RoleAssignmentService.acting(regularUser, returnOn))
            } else if (actingUntil !== undefined) {
                if (!regularUser.actingUntil) throw new Error("ACTING_NEEDS_ROLE")
                Object.assign(updateData, returnOn
                    ? { actingUntil: RoleAssignmentService.acting(regularUser, returnOn).actingUntil }
                    : { actingUntil: null, returnRoleId: null })
            }

            // Never the company's last Admin at work (ROLES_PLAN.md §4.2, rule 8).
            await RoleAssignmentService.keepsAnAdmin(prisma, id, {
                roleId: updateData.roleId, status: updateData.status,
            })

            // Salary history and record sync.
            //
            // Only when the value actually moved. The old code ran on every
            // update that mentioned salary, so saving a user's name with the
            // salary field untouched still wrote a change — which would now
            // mean a SalaryChange row saying the salary changed to what it
            // already was, in a history whose whole purpose is to be read back.
            const previousSalary = regularUser ? Number(regularUser.salary) : null
            const salaryMoved = updateData.salary !== undefined
                && previousSalary !== null
                && Number(updateData.salary) !== previousSalary
            const now = new Date()
            // The payroll it's for, as Edit asks (LATER_CHANGES_PLAN.md §7.13,
            // PR 437): this month's from its 1st or next month's from its 1st,
            // in the company's calendar. For the months the page named: left
            // open past the 1st, it still means the month it showed while that's
            // this month or next, and one that's past is refused before anything
            // is written (Codex review on PR 437). Not sent, this month's, as it
            // always was.
            const salaryPlan = salaryMoved ? await (async () => {
                const choice = input.salaryEffective ?? 'THIS_MONTH'
                const { zone, key: current } = await salaryMonth(regularUser.companyId, now)
                const named = input.salaryMonth ?? current
                const month = choice === 'NEXT_MONTH' ? monthAfter(named) : named
                if (month !== current && month !== monthAfter(current)) throw new Error("SALARY_MONTH_PASSED")
                return { zone, month, effectiveFrom: effectiveFromChoice(now, month === current ? 'THIS_MONTH' : 'NEXT_MONTH', zone) }
            })() : null
            const { SalaryHistoryService } = await import("./salary-history.service")
            // With its history, under its month's lock, which approving that
            // payroll takes too, in the same transaction as the rest of their
            // details: approved, it's refused and nothing on the page is saved
            // (Codex review on PR 437).
            const writeSalary = async (tx: Prisma.TransactionClient) => {
                if (!salaryPlan) return
                if (regularUser.companyId) {
                    await lockMonths(tx, regularUser.companyId, [salaryPlan.month])
                    if ((await lockedMonths(tx, regularUser.companyId, [salaryPlan.month])).size > 0) throw new Error("PAYROLL_MONTH_LOCKED")
                }
                await SalaryHistoryService.record({
                    userId: id,
                    monthlyAmount: Number(updateData.salary),
                    effectiveFrom: salaryPlan.effectiveFrom,
                    reason: input.salaryReason,
                    createdById: session?.user?.id ?? null,
                }, tx)
            }

            const writeSelect = { id: true, firstName: true, lastName: true, email: true, role: true, gender: true, salary: true, companyId: true, avatar: true, dayOffCredit: true, baseDayOffCredit: true, username: true }
            const handOff = rehome
            // An owner's role stays Admin (LATER_CHANGES_PLAN.md §7.3, step 3b2, PR 428).
            const leavesAdmin = regularUser.role === 'ADMIN' && updateData.role !== undefined && updateData.role !== 'ADMIN'
            let suspension: SuspensionAnswer | null = null
            const updated = await (handOff || keepFrom || leavesAdmin || salaryPlan || lifting
                ? prisma.$transaction(async (tx) => {
                    // First, as its months are locked in order, the salary's after them.
                    if (lifting) {
                        const { EmploymentService } = await import("./employment.service")
                        suspension = await EmploymentService.liftSuspension({ userId: id, answer: suspensionPay ?? null, createdById: session?.user?.id ?? null }, tx)
                    }
                    await writeSalary(tx)
                    if (leavesAdmin) await keepsOwnerAnAdmin(tx, id)
                    if (handOff) await TeamHandOff.apply(tx, id, handOff, { id: session.user.id, role: userRole })
                    const kept = keepFrom ? await keepAsWritten(tx, 'User', id, keepFrom) : null
                    // With the salary: their page shows the salary set last, next
                    // month's too (DESIGN.md, A salary change's payroll); each
                    // month's payslip pays the salary for it, from the history.
                    return tx.user.update({ where: { id }, data: kept ? { ...updateData, keptSession: kept } : updateData, select: writeSelect })
                }, LOCK_WAIT)
                : prisma.user.update({ where: { id }, data: updateData, select: writeSelect })
            ).catch(error => {
                // Given to somebody else a moment ago, after the check above.
                if (updateData.username !== undefined && isUsernameClash(error)) throw new Error("USERNAME_IN_USE")
                if (updateData.email !== undefined && isEmailClash(error)) throw new Error("EMAIL_IN_USE")
                throw error
            })
            // salary is a Prisma.Decimal (F-07); Decimal.toJSON() returns a
            // string, which would silently change this response field's type.
            const serializedUpdated = { ...updated, salary: Number(updated.salary) }

            // News of any team change, after it has committed. This person's
            // own move if their leader changed, plus everybody a hand-off
            // moved — in one call, so a leader who receives both hears once.
            const teamMoves = [
                ...(updateData.teamLeaderId !== undefined && updateData.teamLeaderId !== regularUser.teamLeaderId
                    ? [{ userId: id, from: regularUser.teamLeaderId, to: updateData.teamLeaderId }]
                    : []),
                ...TeamHandOff.moves(id, rehome),
            ]
            if (teamMoves.length > 0) await notifyTeamMoves(teamMoves)

            // The employment timeline, on the same reasoning as the salary
            // history above: a suspension entered through this screen has to
            // leave a trace, or a payslip pays the suspended month in full
            // because nothing said otherwise. Only real employment transitions
            // produce an event — ACTIVE to OFFLINE is presence, not a contract.
            // A suspension lifted is recorded with its answer, above.
            if (updateData.status !== undefined && updateData.status !== regularUser.status && !lifting) {
                const { EmploymentService } = await import("./employment.service")
                await EmploymentService.recordStatusChange({
                    userId: id,
                    previousStatus: regularUser.status,
                    newStatus: updateData.status,
                    createdById: session?.user?.id ?? null,
                })
            }

            if (salaryPlan) {
                // Attendance prices days at the salary in force on them.
                const { recomputeForPersonFrom } = await import("./attendance-recompute")
                await recomputeForPersonFrom(id, salaryPlan.effectiveFrom)
                const { month: m, year: y } = calendarMonth(now, salaryPlan.zone)
                const { SalaryService } = await import("./salary.service")
                // This month's record, where there's none yet, at this month's salary.
                await SalaryService.ensureRecordExists(id, m, y, salaryPlan.effectiveFrom.getTime() <= now.getTime() ? updateData.salary : previousSalary)
            }


            // Audit Log (Enhanced Diffs)
            // normalize() handles `salary`: it's a Prisma.Decimal on the fetched
            // regularUser but a plain number on updateData, so comparing them
            // with !== directly always differs even when the value is unchanged
            // (different types), which would log a spurious "salary changed" on
            // every edit that merely touches an unrelated field.
            const normalize = (v: any) => (v && typeof v === 'object' && typeof v.toNumber === 'function') ? v.toNumber() : v
            const diffs: any = {}
            for (const key in updateData) {
                if (UNLOGGED.has(key)) continue
                const oldVal = normalize(regularUser[key as keyof typeof regularUser])
                const newVal = normalize(updateData[key])
                if (newVal !== oldVal) {
                    diffs[key] = { old: oldVal, new: newVal }
                }
            }

            Object.assign(diffs, suspensionLogged(suspension))

            const { AuditLogService } = await import("./audit-log.service")
            // Never the password itself, only that it was set: one's own, or a temporary one for somebody else.
            if (password) await AuditLogService.log(isSelf ? 'CHANGE_PASSWORD' : 'RESET_PASSWORD', 'USER', id, {
                userId: userRole !== 'SUPER_ADMIN' ? session.user.id : null,
                superAdminId: userRole === 'SUPER_ADMIN' ? session.user.id : null,
            })
            if (Object.keys(diffs).length > 0) {
                await AuditLogService.log('UPDATE_USER', 'USER', id, {
                    userId: userRole !== 'SUPER_ADMIN' ? session.user.id : null,
                    superAdminId: userRole === 'SUPER_ADMIN' ? session.user.id : null,
                    details: diffs
                })
            }
            // A name changed changes what the company's names teach it
            // (LATER_CHANGES_PLAN.md §3.1, step 3a).
            if (['firstName', 'lastName', 'firstNameAr', 'lastNameAr'].some(key => key in diffs)) {
                await learnSpellings(regularUser.companyId, ['employee'])
            }

            return serializedUpdated
        }

        if (superAdminUser) {
            const select = { id: true, firstName: true, lastName: true, email: true, gender: true, avatar: true, username: true }
            const { AuditLogService } = await import("./audit-log.service")
            const updated = await prisma.$transaction(async (tx) => {
                // Held and read again, so what it was before is this change's, not one's saved meanwhile.
                await tx.$queryRaw`SELECT id FROM "SuperAdmin" WHERE id = ${id} FOR UPDATE`
                const was = await tx.superAdmin.findUnique({ where: { id } }) ?? superAdminUser
                const kept = keepFrom ? await keepAsWritten(tx, 'SuperAdmin', id, keepFrom) : null
                const saved = await tx.superAdmin.update({ where: { id }, data: kept ? { ...updateData, keptSession: kept } : updateData, select })
                if (password) await AuditLogService.log(isSelf ? 'CHANGE_PASSWORD' : 'RESET_PASSWORD', 'SUPER_ADMIN', id, { tx, superAdminId: session.user.id })
                const changed = Object.keys(updateData).filter(key => !UNLOGGED.has(key))
                const changes = changesOf(
                    Object.fromEntries(changed.map(key => [key, was[key as keyof typeof was]])),
                    Object.fromEntries(changed.map(key => [key, updateData[key]])),
                )
                if (changes.after) await AuditLogService.log('UPDATE_SUPER_ADMIN', 'SUPER_ADMIN', id, { tx, superAdminId: session.user.id, ...changes })
                return saved
            })
            return { ...updated, role: 'SUPER_ADMIN', status: 'ACTIVE', salary: 0 }
        }
    }

    /** The sign-in screen may fill a missing number once. A saved profile number wins over a stale screen. */
    static async setInitialMobile(id: string, number: string) {
        const { AuditLogService } = await import("./audit-log.service")
        await prisma.$transaction(async tx => {
            const { count } = await tx.user.updateMany({
                where: { id, whatsappNumber: null },
                data: { whatsappNumber: number },
            })
            if (!count) return
            await AuditLogService.log("UPDATE_USER", "USER", id, {
                tx, userId: id, details: { whatsappNumber: { old: null, new: number } },
            })
        })
    }

    static async updateLanguage(userId: string, language: string) {
        return await prisma.user.update({
            where: { id: userId },
            data: { language },
            select: { id: true, language: true }
        })
    }

    /**
     * A tab's report (lib/tab-presence.ts), and the account's state in
     * answer: the heartbeat, and since part 6a who's online (REALTIME_PLAN.md
     * §3). Here marks the tab's row here, adding it if need be; away marks it
     * gone. A report with neither only asks the account's state, as a live
     * signal about the account does, and writes nothing. With no report at
     * all, from a page still on the script before part 6a, the beat stands for
     * the person's one tab until it's reloaded.
     *
     * A row is the person's own, keyed by their id with the tab's: whatever
     * id a report names, it reaches no one else's. `sid` is the browser's
     * session (the token's), which signing out closes (closeSessionTabs).
     */
    static async updateActivity(userId: string, role: string, report?: TabReport, sid: string | null = null) {
        if (role === 'SUPER_ADMIN') {
            return { success: true, status: 'ACTIVE' }
        }

        const tab = report ?? { tab: 'legacy', state: 'here' as const, seq: 0 }
        const [user, settings] = await Promise.all([
            prisma.user.findUniqueOrThrow({
                where: { id: userId },
                select: {
                    status: true,
                    company: { select: { isBanned: true } }
                }
            }),
            // Live read, not the throttled session copy — this is the
            // heartbeat's whole job: catching a state change at its own beat
            // rather than waiting on the JWT's 60s staleness window on top of
            // that.
            prisma.systemSettings.findUnique({ where: { id: 'default' }, select: { maintenanceMode: true, maintenanceMessage: true } }),
            'state' in tab ? UserService.tabSeen(userId, tab.tab, tab.state, tab.seq, sid) : null,
        ])

        if (user.status === 'SUSPENDED') return { success: true, status: 'SUSPENDED' }
        // Reported under its own name, not folded into SUSPENDED. The browser
        // is signed out either way, but the screen it shows on the way out
        // names the reason, and this is not a suspension.
        if (user.status === 'ARCHIVED') return { success: true, status: 'ARCHIVED' }
        // Deleted while signed in: it was said to be active, and the session
        // went on working (PR 247).
        if (user.status === 'DELETED') return { success: true, status: 'DELETED' }
        if (user.company?.isBanned) return { success: true, status: 'COMPANY_BANNED' }
        if (settings?.maintenanceMode) return { success: true, status: 'MAINTENANCE', maintenanceMessage: settings.maintenanceMessage }

        return { success: true, status: 'ACTIVE' }
    }

    /**
     * A tab's row marked here or gone, and the person seen as they're here.
     *
     * One statement, which keeps the report only if none after it in the
     * tab's order has arrived: two from one tab can reach the server either
     * way round, as a closing tab's beacon overtaking the beat it sent just
     * before, which would otherwise bring the tab back for 32 minutes (Codex
     * on #262). A report from another session than the row's is kept
     * whatever its place: the tab was signed out and in again, and its order
     * goes on from where the page had it, past a closed session's.
     *
     * The time is written as UTC, as Prisma writes it, whatever the
     * connection's time zone.
     */
    private static async tabSeen(userId: string, tabId: string, state: TabState, seq: number, sid: string | null) {
        const now = new Date()
        const here = state === 'here'
        // Side by side, not in a transaction: neither needs the other, and
        // a transaction is two more trips to the database on the app's most
        // frequent call.
        await Promise.all([
            prisma.$executeRaw`
                INSERT INTO "OpenTab" ("userId", "tabId", "seenAt", "seq", "here", "sid")
                VALUES (${userId}, ${tabId}, (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC'), ${seq}, ${here}, ${sid})
                ON CONFLICT ("userId", "tabId") DO UPDATE
                SET "seenAt" = EXCLUDED."seenAt", "seq" = EXCLUDED."seq", "here" = EXCLUDED."here", "sid" = EXCLUDED."sid"
                WHERE "OpenTab"."seq" <= EXCLUDED."seq" OR "OpenTab"."sid" IS DISTINCT FROM EXCLUDED."sid"`,
            here ? prisma.user.update({ where: { id: userId }, data: { lastActivity: now }, select: { id: true } }) : null,
        ])
    }

    /**
     * Signing out (lib/auth.ts, events.signOut): every tab of that browser's
     * session marked gone, and none of the person's other devices. The
     * session ends before its tabs hear of it, and their own reports are
     * refused after. Each goes to the end of its order, so a report the tab
     * sent before, arriving after, can't bring it back: those already gone
     * too, whose here may be on its way as another tab signs out (Codex on
     * #262). How many it closed, none closed before among them.
     */
    static async closeSessionTabs(userId: string, sid: string) {
        if (!userId || !sid) return 0
        const { count } = await prisma.openTab.updateMany({
            where: { userId, sid, OR: [{ here: true }, { seq: { lt: SEQ_MAX } }] },
            data: { here: false, seenAt: new Date(), seq: SEQ_MAX },
        })
        return count
    }

    /**
     * Rows past the window, from tabs that left unheard or went: swept daily
     * with the other old records (/api/cron/prune). They show no one as
     * online, so the sweep only keeps the table small. How many went.
     */
    static async pruneOpenTabs(now: Date = new Date()) {
        const { count } = await prisma.openTab.deleteMany({ where: { seenAt: { lt: new Date(now.getTime() - ONLINE_WINDOW_MS) } } })
        return count
    }

    static async updateStatus(userId: string, status: string, session: any, suspensionPay: SuspensionAnswer | null = null) {
        // The same rule as the status field of an edit (see update()).
        const { personTarget } = await import("@/lib/security")
        const person = await personTarget(userId)
        if (!person) throw new Error("USER_NOT_FOUND")
        if (!can(session.user, "employees.change_status", person)) throw new Error("FORBIDDEN")

        if (!(SETTABLE_STATUSES as readonly string[]).includes(status)) {
            throw new Error("INVALID_STATUS")
        }

        const existingUser = await prisma.user.findUnique({ where: { id: userId }, select: { status: true, role: true } })
        if (!existingUser) throw new Error("USER_NOT_FOUND")
        RoleAssignmentService.onlySuperAdminActsOnAdmins(session.user, existingUser)
        await RoleAssignmentService.keepsAnAdmin(prisma, userId, { status })

        const { EmploymentService } = await import("./employment.service")
        const lifting = eventForStatusChange(existingUser.status, status) === "UNSUSPENDED"
        // As an edit says it (see update()).
        if (suspensionPay && !lifting && existingUser.status !== "SUSPENDED") {
            const { SuspensionOver } = await import("./employment.service")
            throw new SuspensionOver()
        }
        const write = (db: Prisma.TransactionClient | typeof prisma) => db.user.update({
            where: { id: userId },
            data: { status: status as UserStatus },
            select: { id: true, status: true }
        })
        // A suspension lifted says whether its days come out of pay, as an edit
        // does, and is recorded with the status (LATER_CHANGES_PLAN.md §7.69).
        let suspension: SuspensionAnswer | null = null
        const updated = lifting
            ? await prisma.$transaction(async tx => {
                suspension = await EmploymentService.liftSuspension({ userId, answer: suspensionPay, createdById: session?.user?.id ?? null }, tx)
                return write(tx)
            }, LOCK_WAIT)
            : await write(prisma)

        // Same bridge as UserService.update's. This is the Super Admin path to
        // the same field, and a timeline that records one route but not the
        // other is worse than one that records neither: the gap is invisible,
        // and which route an admin happened to use is not written down anywhere.
        if (!lifting) await EmploymentService.recordStatusChange({
            userId,
            previousStatus: existingUser.status,
            newStatus: status,
            createdById: session?.user?.id ?? null,
        })

        // Audit Log (Centralized). A company's Admin may use this route too
        // (employees.change_status), and is named as themselves: named as a
        // Super Admin, which they aren't, the entry broke its foreign key
        // after the status was saved, and the route answered 500.
        if (existingUser.status !== status) {
            const { AuditLogService } = await import("./audit-log.service")
            const bySuperAdmin = session.user.role === 'SUPER_ADMIN'
            await AuditLogService.log('UPDATE_USER_STATUS', 'USER', userId, {
                userId: bySuperAdmin ? null : session.user.id,
                superAdminId: bySuperAdmin ? session.user.id : null,
                details: { status: { old: existingUser.status, new: status }, ...suspensionLogged(suspension) }
            })
        }

        return updated
    }

    static async resetPoints(userId: string, session: any) {
        const requesterRole = session.user.role
        if (!can(session.user, "requests.reset_points")) {
            throw new Error("FORBIDDEN")
        }

        const existingUser = await prisma.user.findUnique({ where: { id: userId }, select: { totalDifficultyPoints: true } })
        if (!existingUser) throw new Error("USER_NOT_FOUND")

        const updated = await prisma.user.update({
            where: { id: userId },
            data: { totalDifficultyPoints: 0 },
            select: { id: true, totalDifficultyPoints: true }
        })

        // Audit Log (Centralized)
        const { AuditLogService } = await import("./audit-log.service")
        await AuditLogService.log('RESET_USER_POINTS', 'USER', userId, {
            userId: requesterRole !== 'SUPER_ADMIN' ? session.user.id : null,
            superAdminId: requesterRole === 'SUPER_ADMIN' ? session.user.id : null,
            details: { points: { old: existingUser.totalDifficultyPoints, new: 0 } }
        })

        return updated
    }

    static async resetAllPoints(companyId: string, session: any) {
        if (session.user.role !== 'SUPER_ADMIN') throw new Error("FORBIDDEN")
        await assertRecentStepUp(session)

        const { AuditLogService } = await import("./audit-log.service")
        return prisma.$transaction(async tx => {
            // All of them held, those with none too, so points given meanwhile are kept below or come after.
            const had = await tx.$queryRaw<{ userId: string; points: number }[]>`SELECT id AS "userId", "totalDifficultyPoints" AS points FROM "User" WHERE "companyId" = ${companyId} AND status <> 'DELETED' ORDER BY id FOR NO KEY UPDATE`
            const result = await tx.user.updateMany({
                where: { companyId, status: { not: 'DELETED' } },
                data: { totalDifficultyPoints: 0 }
            })

            // Whose points they were, which nothing else keeps.
            await AuditLogService.log('RESET_ALL_POINTS', 'COMPANY', companyId, {
                tx,
                superAdminId: session.user.id,
                ...changesOf({ points: had.filter(one => one.points !== 0).map(({ userId, points }) => ({ userId, points })) }, null),
                details: { count: result.count }
            })

            return result
        })
    }

    static async getDayOffHistory(userId: string) {
        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { dayOffCredit: true, baseDayOffCredit: true }
        })

        if (!user) throw new Error("USER_NOT_FOUND")

        const [requests, snapshots] = await Promise.all([
            prisma.dayOffRequest.findMany({
                where: { userId, status: 'APPROVED' },
                orderBy: { date: 'desc' }
            }),
            prisma.dayOffCreditSnapshot.findMany({
                where: { userId },
                orderBy: { year: 'desc' }
            })
        ])

        // Grouped on the same clock the snapshots were keyed on.
        // DayOffCreditSnapshot.year comes from lastDayOffResetYear, which is a
        // calendar year; reading the request's year off the server's clock
        // instead would put a request made late on 31 December under the wrong
        // snapshot — a leave day appearing in a year whose balance never
        // counted it.
        const yearOf = (r: { date: Date }) => calendarYear(new Date(r.date))

        const years = Array.from(new Set([
            ...requests.map(yearOf),
            ...snapshots.map(s => s.year)
        ])).sort((a, b) => b - a)

        const historyByYear = years.map(year => ({
            year,
            snapshot: snapshots.find(s => s.year === year) || null,
            requests: requests.filter(r => yearOf(r) === year)
        }))

        return {
            baseCredit: user.baseDayOffCredit,
            remainingCredit: user.dayOffCredit,
            history: historyByYear
        }
    }

    static async getCostsHistory(userId: string) {
        // Every task this person had costs on: one they are on, or one they
        // were taken off and whose share still stays theirs.
        const tasks = await prisma.task.findMany({
            where: {
                OR: [{ assignees: { some: { id: userId } } }, { formerAssignees: { some: { id: userId } } }],
                paymentStatus: { in: ['PAID', 'PENDING_PAYMENT'] }
            },
            orderBy: { updatedAt: 'desc' },
            select: {
                id: true,
                title: true,
                updatedAt: true,
                memberCosts: true,
                memberPaymentStatus: true,
                // Costs paid back on their own (PR 500) leave less of the share to pay (Codex on PR 524).
                costs: { where: { authorId: userId }, select: { reimbursement: { select: { status: true, amount: true, userId: true } } } },
            }
        })

        return tasks
            .map(task => {
                const memberCosts = (task.memberCosts as any) || {}
                const memberPaymentStatus = (task.memberPaymentStatus as any) || {}
                const cost = memberCosts[userId]
                const status = memberPaymentStatus[userId]

                if (cost !== undefined && cost !== null) {
                    const repaid = status === 'PAID' ? 0 : task.costs.reduce((sum, c) =>
                        c.reimbursement?.status === 'PAID' && c.reimbursement.userId === userId ? sum + toMinor(c.reimbursement.amount.toString()) : sum, 0)
                    return {
                        id: task.id,
                        title: task.title,
                        amount: repaid > 0 ? Math.max(0, toMinor(String(cost)) - repaid) / 100 : cost,
                        status: status || 'PENDING_PAYMENT',
                        date: task.updatedAt
                    }
                }
                return null
            })
            .filter((item): item is NonNullable<typeof item> => item !== null)
    }

    static async verifyPassword(userId: string, password: string) {
        // Its wrong tries are counted with a new password's (lib/own-password.ts):
        // it said whether a guess was right as often as it was asked.
        // 1. Try finding in regular User table
        const user = await prisma.user.findUnique({ where: { id: userId } })
        if (user) return { valid: await ownPasswordMatches(userId, user.password, password) }

        // 2. Try SuperAdmin table
        const superAdmin = await prisma.superAdmin.findUnique({ where: { id: userId } })
        if (superAdmin) return { valid: await ownPasswordMatches(userId, superAdmin.password, password) }

        throw new Error("USER_NOT_FOUND")
    }

    /**
     * Replaces the old "reveal password" feature (F-02): rather than
     * decrypting a user's actual password, an admin generates a fresh
     * one-time temporary password. The target must change it at next login
     * (see `mustChangePassword`). Scoped to regular User accounts only —
     * resetting a SuperAdmin's own credentials is out of scope here; see
     * the MFA/reset-flow enhancement (F-27) for that.
     */
    static async resetPassword(targetUserId: string, actingUser: { id: string; role: string; grants?: string | null }, confirmPassword: string) {
        // 1. Verify the acting admin's own password before letting them
        // reset someone else's — the acting user may be a SuperAdmin or a
        // company ADMIN, so check whichever table they actually live in.
        const actingAccount = actingUser.role === 'SUPER_ADMIN'
            ? await prisma.superAdmin.findUnique({ where: { id: actingUser.id } })
            : await prisma.user.findUnique({ where: { id: actingUser.id } })

        if (!actingAccount) throw new Error("ADMIN_NOT_FOUND")

        // Its wrong tries are counted with the rest of one's own (lib/own-password.ts).
        const isPasswordValid = await ownPasswordMatches(actingUser.id, actingAccount.password, confirmPassword)
        if (!isPasswordValid) throw new Error("INVALID_ADMIN_PASSWORD")

        // 2. Locate the target
        const target = await prisma.user.findUnique({ where: { id: targetUserId } })
        if (!target) throw new Error("TARGET_USER_NOT_FOUND")
        // Whoever holds the new password holds the account's access: only
        // someone who could have given the person their role may issue one.
        if (target.id !== actingUser.id) await RoleAssignmentService.mayTakeOver(actingUser, target)

        // 3. Generate, hash, and store — the plaintext is returned once and never persisted.
        const tempPassword = generateTempPassword()
        const hashedPassword = await bcrypt.hash(tempPassword, 10)

        // Its sessions end, each at its next check: whoever holds the old
        // password is signed out, as the new one is handed over (PR 228).
        await prisma.user.update({
            where: { id: targetUserId },
            data: { password: hashedPassword, mustChangePassword: true, sessionVersion: { increment: 1 }, trustedDevices: noBrowserTrusted() }
        })

        return { targetUserId, password: tempPassword }
    }

    static async delete(id: string, session: any, isPermanent = false) {
        // Permanent or not, the route has already asked for a recent
        // authenticator code (employees.delete is high-risk); the passcode that
        // was also checked here was never sent by any screen.
        const requesterRole = session.user.role
        const currentUserId = session.user.id

        // For good is the Super Admin's alone, whoever calls this (LATER_CHANGES_PLAN.md §7.66).
        if (isPermanent && requesterRole !== 'SUPER_ADMIN') throw new Error("FORBIDDEN")
        if (!id || id === currentUserId) throw new Error("INVALID_ID")

        const user = await prisma.user.findUnique({ where: { id } })
        if (!user) throw new Error("USER_NOT_FOUND")

        // Security: Company Isolation
        if (requesterRole !== 'SUPER_ADMIN') {
            const requesterCompanyId = session.user.companyId
            if (user.companyId !== requesterCompanyId) {
                throw new Error("CROSS_COMPANY_ACCESS_FORBIDDEN")
            }
        }

        RoleAssignmentService.onlySuperAdminActsOnAdmins(session.user, user)
        if (user.role === 'SUPER_ADMIN') throw new Error("FORBIDDEN")
        // Never the company's last Admin at work (ROLES_PLAN.md §4.2, rule 8).
        if (!isPermanent) await RoleAssignmentService.keepsAnAdmin(prisma, id, { status: 'DELETED' })

        let result: any
        let was = user
        if (isPermanent) {
            if (user.status !== 'DELETED') throw new Error("MUST_SOFT_DELETE_FIRST")
            // Their cash advance goes with them, so not while they still hold
            // any of it (CLIENTS_PLAN.md §7.4): its return is recorded first.
            const { CashAdvanceService } = await import("./cash-advance.service")
            if (user.companyId && await CashAdvanceService.hasOutstanding(user.companyId, id)) throw new Error("CASH_ADVANCE_STILL_HELD")

            // Avatar Cleanup (Strict)
            if (user.avatar) {
                try {
                    const parts = user.avatar.split('/app-assets/')
                    if (parts.length > 1) await supabase.storage.from('app-assets').remove([parts[1]])
                } catch (e) { console.error('[USER_DELETE_AVATAR_FAIL]', e) }
            }

            // Under the lock each cash advance entry is recorded under, so
            // none is recorded between the check and the delete, and goes with them.
            result = await prisma.$transaction(async tx => {
                if (user.companyId) {
                    await CashAdvanceService.lockPerson(tx, id)
                    if (await CashAdvanceService.hasOutstanding(user.companyId, id, tx)) throw new Error("CASH_ADVANCE_STILL_HELD")
                }
                return tx.user.delete({ where: { id } })
            })
        } else {
            // Soft Delete: We also cleanup avatar
            if (user.avatar) {
                try {
                    const parts = user.avatar.split('/app-assets/')
                    if (parts.length > 1) await supabase.storage.from('app-assets').remove([parts[1]])
                } catch (e) { console.error('[USER_SOFT_DELETE_AVATAR_FAIL]', e) }
            }

            result = await prisma.$transaction(async tx => {
                // Held and read again, so its entry keeps who they were as last saved.
                await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`
                was = await tx.user.findUnique({ where: { id } }) ?? user
                return tx.user.update({
                    where: { id },
                    data: {
                        status: 'DELETED',
                        email: `${was.email}_DELETED_${Date.now()}`,
                        firstName: 'Ghost',
                        lastName: 'User',
                        // Their names in Arabic go too (LATER_CHANGES_PLAN.md §3, PR 400).
                        firstNameAr: null,
                        lastNameAr: null,
                        username: `deleted_${Date.now()}`,
                        avatar: null
                    }
                })
            })
        }

        // Audit Log (Centralized)
        const { AuditLogService } = await import("./audit-log.service")
        await AuditLogService.log('DELETE_USER', 'USER', id, {
            companyId: user.companyId,
            userId: requesterRole !== 'SUPER_ADMIN' ? currentUserId : null,
            superAdminId: requesterRole === 'SUPER_ADMIN' ? currentUserId : null,
            // Who they were: deleting takes their name off the account.
            ...changesOf({ name: `${was.firstName} ${was.lastName}`, email: was.email, username: was.username, status: was.status }, null),
            details: { isPermanent }
        })
        // A deleted employee's name is no longer the company's (LATER_CHANGES_PLAN.md §3.1, step 3a).
        await learnSpellings(user.companyId, ['employee'])

        return result
    }
}

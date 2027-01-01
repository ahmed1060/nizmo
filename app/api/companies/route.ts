import { withStandardHandler } from "@/lib/api-utils"
import { prisma } from "@/lib/prisma"
import { webPushAccount } from "@/lib/push/web"
import { ApiResponse } from "@/lib/api-response"
import { createCompanySchema, updateCompanySchema } from "@/lib/validations/company.schema"
import { CompanyService } from "@/lib/services/company.service"
import { parsePaging } from "@/lib/pagination"
import { SystemSettingsService } from "@/lib/services/system-settings.service"
import { CashAdvanceService } from "@/lib/services/cash-advance.service"
import { hasBundle, hasModule, resolveBundles } from "@/lib/features/bundles"

/** A name another company has in Arabic, as it's unique across Nizmo too (PR 398): said as its Arabic's (PR 408). */
const arabicTaken = (error: unknown) => JSON.stringify((error as { meta?: unknown })?.meta ?? {}).includes("nameAr")

export const GET = withStandardHandler(async (req, session) => {
    if (session.user.role !== 'SUPER_ADMIN') return ApiResponse.forbidden()

    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')

    if (id) {
        const company = await prisma.company.findUnique({
            where: { id },
            select: {
                id: true, name: true, nameAr: true, isBanned: true, autoVerifyLocation: true, deviceNoticesOn: true, cashAdvancesAllowed: true, cashAdvancesOn: true, cashAdvancesForPurposes: true, costNamesFromListOnly: true, confirmHighRisk: true,
                // The Attendance tab's two switches, the Super Admin's (ATTENDANCE_PLAN.md §17.10, §17.8).
                terminalsSetupByCompany: true, terminalsDirectAllowed: true,
                // The Client portal tab's switch, the Super Admin's (TAX_SERVER_PLAN.md).
                taxServerSetupByCompany: true,
                // Whether each person sees what's left of their permission hours (LATER_CHANGES_PLAN.md §7.18).
                permissionLeftShown: true,
                taskCheckInsCount: true,
                // What people see of their own ratings (LATER_CHANGES_PLAN.md §7.6).
                ratingDetailsShown: true,
                employeeAppraisal: true, appraisalTopForEveryone: true,
                taskRatingOptional: true, obligationRatingOptional: true,
                // Its owners' reports (LATER_CHANGES_PLAN.md §7.73).
                companyReportsOn: true,
                // Ask for receipts, and from what amount (LATER_CHANGES_PLAN.md §7.25).
                receiptsAsked: true, receiptFrom: true, reimbursementMethods: true, clientExpenseCorrections: true,
                moduleLabels: true, moduleIcons: true, logoUrl: true, brandColour: true,
                payrollDay: true, payslipsVisible: true, timezone: true, debtRecoveryPercent: true,
            // Payday's choices and when payroll closes (LATER_CHANGES_PLAN.md §7.10, PR 430).
            paydayLastDay: true, paydayNextMonth: true, paydayMove: true, payrollCloseDay: true,
                adminSettingsEnabled: true, adminSettingsTabs: true,
                packageId: true, trialPreset: true, trialExtensionDays: true, createdAt: true,
                package: { select: { id: true, name: true, hasCompanyManagement: true, hasHR: true, hasAttendanceTerminals: true, hasAttendanceMobile: true, hasClientPortal: true } }
            }
        })
        if (!company) return ApiResponse.notFound("Company not found")
        // What the Branding tab's "Use the default" goes back to (UI_PLAN.md §4.6),
        // what's held, which keeps cash advances on (CLIENTS_PLAN.md §7.6),
        // whether cost names can be kept to the saved list, and how many it
        // holds (§6.9), and whether the high-risk confirmation is on for every
        // company (ROLES_PLAN.md §6.15), as company-settings' General tab has them;
        // and whether it has fingerprint terminals to set up, as its Attendance
        // tab has it (ATTENDANCE_PLAN.md §17.10).
        const bundles = resolveBundles(company.package)
        return ApiResponse.success({
            ...company,
            mayShareAppraisal: true,
            defaultBrandColour: (await SystemSettingsService.get()).brandColour,
            confirmHighRiskForAll: (await SystemSettingsService.get()).confirmHighRisk,
            cashAdvancesHeld: await CashAdvanceService.heldIn(company.id),
            // What the switch for a task or a client shows, as on the company's own Settings (§7.42, Codex on PR 523).
            cashAdvancesForHeld: await CashAdvanceService.heldForPurposesIn(company.id),
            costNamesOffered: hasModule(bundles, "COSTS"),
            // Notifications on devices, once the server can send any (LATER_CHANGES_PLAN.md §7.76).
            deviceNoticesOffered: webPushAccount() !== null,
            reimbursementPayrollAvailable: hasModule(bundles, "PAYROLL"),
            costNamesSaved: await prisma.listEntry.count({ where: { companyId: company.id, kind: "COST_NAME", archivedAt: null } }),
            terminalsOffered: hasBundle(bundles, "ATTENDANCE_TERMINALS"),
            // A number, as the card types it, not the column's decimal (LATER_CHANGES_PLAN.md §7.25).
            receiptFrom: Number(company.receiptFrom),
        })
    }

    const { page, limit } = parsePaging(searchParams, 10, 1000)

    // Both narrowed to their known values rather than passed through: these
    // reach a sort comparator and a filter predicate, and an unexpected string
    // should fall back to the default view, not decide behaviour.
    const askedFilter = searchParams.get('filter')
    const filter = askedFilter === 'needs-attention' || askedFilter === 'banned' ? askedFilter : 'all'
    const sort = searchParams.get('sort') === 'date' ? 'date' : 'name'
    // Part of a name: only ever compared, never queried with.
    const search = (searchParams.get('search') ?? '').slice(0, 100)
    // The page's language, which Sort by name follows (PR 410).
    const locale = searchParams.get('lang') === 'ar' ? 'ar' : 'en'

    return ApiResponse.success(
        await CompanyService.listWithSubscription({ page, limit, filter, sort, search, locale })
    )
})

export const POST = withStandardHandler(async (req, session, json) => {
    if (session.user.role !== 'SUPER_ADMIN') return ApiResponse.forbidden()

    // 1. Validation
    const validation = createCompanySchema.safeParse(json)
    if (!validation.success) {
        return ApiResponse.badRequest("Validation Error", validation.error.format())
    }

    try {
        // 2. Service
        const result = await CompanyService.create(validation.data, session)
        return ApiResponse.success(result, 201)
    } catch (error: any) {
        if (error.message === 'COMPANY_CODE_TAKEN') return ApiResponse.badRequest("Username code taken")
        if ((error as any).code === 'P2002') return ApiResponse.badRequest(arabicTaken(error) ? "Company name in Arabic already exists" : "Company already exists")
        throw error
    }
})

export const PUT = withStandardHandler(async (req, session, json) => {
    if (session.user.role !== 'SUPER_ADMIN') return ApiResponse.forbidden()

    // 1. Validation
    const validation = updateCompanySchema.safeParse(json)
    if (!validation.success) {
        return ApiResponse.badRequest("Validation Error", validation.error.format())
    }

    try {
        // A trial extension is a separate action with its own audit entry, not a
        // field on the company — it increments rather than sets, so replaying a
        // stale form must never silently reset somebody's extension.
        const { extendTrialDays, ...companyFields } = validation.data

        const result = await CompanyService.update(companyFields, session)

        if (extendTrialDays) {
            const trial = await CompanyService.extendTrial(companyFields.id, extendTrialDays, session)
            return ApiResponse.success({ ...result, trial })
        }

        return ApiResponse.success(result)
    } catch (error: any) {
        if (error.message === "APPRAISAL_DISABLED") return ApiResponse.badRequest("Turn on employee appraisal first.")
        if (error.message === 'COMPANY_NOT_FOUND') return ApiResponse.notFound("Company not found")
        if (error.message === 'COMPANY_HAS_NO_TRIAL') return ApiResponse.badRequest("This company has no trial to extend")
        if (error.message === 'CANNOT_RENAME_SHSD') return ApiResponse.forbidden("Cannot rename the system company (SHSD)")
        if (error.message === 'COMPANY_CODE_TAKEN') return ApiResponse.badRequest("Username code taken")
        if (error.message === 'COMPANY_CODE_LOCKED') return ApiResponse.badRequest("Username code fixed")
        // Said under its field, as the schema's refusals are (PR 408).
        if (error.message === 'NAME_IN_BOTH_LANGUAGES') return ApiResponse.badRequest("Validation Error", { [error.field]: { _errors: [error.why] } })
        if ((error as any).code === 'P2002') return ApiResponse.badRequest(arabicTaken(error) ? "Company name in Arabic already exists" : "Company name already exists")
        throw error
    }
})

export const DELETE = withStandardHandler(async (req, session) => {
    if (session.user.role !== 'SUPER_ADMIN') return ApiResponse.forbidden()

    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')
    if (!id) return ApiResponse.badRequest("Company ID required")

    try {
        await CompanyService.delete(id, session)
        return ApiResponse.success({ success: true, id })
    } catch (error: any) {
        if (error.message === 'COMPANY_NOT_FOUND') return ApiResponse.notFound("Company not found")
        if (error.message === 'CANNOT_DELETE_SHSD') return ApiResponse.forbidden("Cannot delete the system company (SHSD)")
        throw error
    }
})

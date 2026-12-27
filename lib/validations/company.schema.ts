import { z } from "zod"
import { MAX_MODULE_LABEL_LENGTH, isModuleIconName, isModuleKey } from "@/lib/modules"
import { MAX_PAYROLL_DAY } from "@/lib/payday"
import { checkTimeZone } from "@/lib/timezone"
import { ELIGIBLE_SETTINGS_TABS } from "@/lib/company-settings-access"
import { brandColourSchema } from "./brand-colour.schema"
import { CODE_PATTERN } from "@/lib/username-code"
import { nameIn } from "./arabic-name.schema"
import { COMPANY_NAME_MAX, COMPANY_NAME_MIN } from "@/lib/company-name"

// A company's username code (lib/username-code.ts): 2 to 8 English letters,
// kept in lower case however it was typed.
const usernameCodeSchema = z.string().trim().toLowerCase().regex(CODE_PATTERN, "A username code is 2 to 8 English letters")

// Mirrors the TrialPreset database enum. Declared here rather than imported
// from @prisma/client so this module stays usable anywhere, including the
// creation form's live end-date preview.
export const trialPresetSchema = z.enum(['TWO_DAYS', 'SEVEN_DAYS', 'FOURTEEN_DAYS', 'ONE_MONTH', 'THREE_MONTHS'])

export const createCompanySchema = z.object({
    // Its name in English and in Arabic, both needed, each in its own letters,
    // 2 to 50 characters as it has been (LATER_CHANGES_PLAN.md §3.1, step 7a,
    // PR 408; lib/company-name.ts).
    name: nameIn("English", COMPANY_NAME_MAX, COMPANY_NAME_MIN),
    nameAr: nameIn("Arabic", COMPANY_NAME_MAX, COMPANY_NAME_MIN),
    // Optional so an existing client that does not send it still works; the
    // service supplies the default rather than leaving the company with no
    // trial at all.
    trialPreset: trialPresetSchema.optional(),
    // Null means grandfathered — unrestricted. A company may be created without
    // a package and assigned one later.
    packageId: z.string().min(1).nullable().optional(),
    // Optional: without one, the service suggests one from the name.
    usernameCode: usernameCodeSchema.optional(),
})

export const updateCompanySchema = z.object({
    id: z.string().min(1, "Company ID is required"),
    // Each as a new company's: an English with its Arabic, sent or kept, is
    // CompanyService.update's to ask (PR 408); its Arabic alone may be added.
    name: nameIn("English", COMPANY_NAME_MAX, COMPANY_NAME_MIN).optional(),
    nameAr: nameIn("Arabic", COMPANY_NAME_MAX, COMPANY_NAME_MIN).optional(),
    // Changes only until the company's first username is given.
    usernameCode: usernameCodeSchema.optional(),
    isBanned: z.boolean().optional(),
    // Company Settings: whether task-location auto-verify runs at all for
    // this company's tasks. See the matching comment on the Company model.
    autoVerifyLocation: z.boolean().optional(),
    deviceNoticesOn: z.boolean().optional(),
    // This company's names and icons for its modules, sent as whole maps
    // rather than one key at a time — the settings form holds all nine and
    // saves them together, so a partial PATCH shape would only invite the two
    // to drift. An empty-string value means "clear this override"; the service
    // drops those rather than storing a module with no name.
    //
    // Unknown keys are rejected here rather than silently dropped the way the
    // read path drops them: a write naming a module that does not exist is a
    // caller bug worth surfacing, while a stored value for a module that has
    // since been removed is just history.
    moduleLabels: z
        .record(z.string(), z.string().max(MAX_MODULE_LABEL_LENGTH))
        .refine((map) => Object.keys(map).every(isModuleKey), {
            message: "Unknown module key",
        })
        .optional()
        .nullable(),
    moduleIcons: z
        .record(z.string(), z.string())
        .refine((map) => Object.keys(map).every(isModuleKey), {
            message: "Unknown module key",
        })
        .refine((map) => Object.values(map).every((icon) => icon === "" || isModuleIconName(icon)), {
            message: "Module icons must be ones from the list",
        })
        .optional()
        .nullable(),
    // --- Payroll policy ---
    //
    // These three shipped in P8 as columns with defaults and no way to set
    // them, which meant every company was on day 25 in Africa/Cairo with
    // payslips switched off, permanently. A default is not a decision until
    // somebody can change it.
    payrollDay: z
        .number()
        .int()
        .min(1)
        .max(MAX_PAYROLL_DAY, {
            message:
                `Payroll day must be between 1 and ${MAX_PAYROLL_DAY}. A day that does not occur in ` +
                `every month is a day that moves without anybody deciding it should.`,
        })
        .optional(),
    // Payday's choices, and the day the month's payroll closes, none for its
    // last day (LATER_CHANGES_PLAN.md §7.10, PR 430). That payday comes after
    // the close is checked against what's stored too, in CompanyService.
    paydayLastDay: z.boolean().optional(),
    paydayNextMonth: z.boolean().optional(),
    paydayMove: z.enum(["BEFORE", "AFTER"]).optional(),
    payrollCloseDay: z.number().int().min(1).max(MAX_PAYROLL_DAY).nullable().optional(),
    // Off by default and stays off until somebody turns it on: a payslip is the
    // most sensitive thing this app holds about a person, and "we switched it
    // on for you" is not a sentence anybody wants to hear about their pay.
    payslipsVisible: z.boolean().optional(),
    // 100 means a debt comes out of the next month in full, which is the agreed
    // behaviour; 0 switches recovery off without deleting anybody's debt.
    // Bounded at both ends because a percentage outside 0-100 is not a cap, and
    // a negative one would be an instruction to pay somebody their debt.
    debtRecoveryPercent: z.number().int().min(0).max(100).optional(),
    // Validated rather than merely stored, and validated *here* so the reason
    // reaches the form. checkTimeZone's refusal explains that the crons are
    // global and what that costs a company far behind UTC — a sentence worth
    // showing whoever typed the zone, rather than collapsing to "invalid".
    timezone: z
        .string()
        .min(1)
        .superRefine((zone, ctx) => {
            const verdict = checkTimeZone(zone)
            if (!verdict.ok) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, message: verdict.reason ?? "Unsupported time zone" })
            }
        })
        .optional(),

    // The company's own brand colour (UI_PLAN.md §4.6); null goes back to
    // the system's default.
    brandColour: brandColourSchema.nullable().optional(),

    // Which of its settings the company's own people see (ATTENDANCE_PLAN.md
    // §5.2). Only tabs that may ever be shown: the rest are the Super Admin's.
    adminSettingsEnabled: z.boolean().optional(),
    adminSettingsTabs: z
        .array(z.string())
        .refine((tabs) => tabs.every((tab) => (ELIGIBLE_SETTINGS_TABS as string[]).includes(tab)), {
            message: "That tab cannot be shown to a company",
        })
        .refine((tabs) => new Set(tabs).size === tabs.length, { message: "A tab is listed twice" })
        .optional(),

    // Cash advances (CLIENTS_PLAN.md §7.6): the Super Admin's allowing them,
    // and the Admin's switch. Neither goes off while anyone holds advance
    // money, which CompanyService.update checks.
    cashAdvancesAllowed: z.boolean().optional(),
    cashAdvancesOn: z.boolean().optional(),
    cashAdvancesForPurposes: z.boolean().optional(),
    costNamesFromListOnly: z.boolean().optional(),
    // The high-risk confirmation for this company's people (ROLES_PLAN.md §6.15).
    confirmHighRisk: z.boolean().optional(),
    // Whether the company's people set its fingerprint terminals up: the
    // Super Admin's switch (ATTENDANCE_PLAN.md §17.10).
    terminalsSetupByCompany: z.boolean().optional(),
    // And its tax server, the same way (TAX_SERVER_PLAN.md).
    taxServerSetupByCompany: z.boolean().optional(),
    // Whether its terminals may send their scans straight to Nizmo: the
    // Super Admin's switch too (ATTENDANCE_PLAN.md §17.8, PR 295).
    terminalsDirectAllowed: z.boolean().optional(),
    // Whether each person sees what's left of their own permission hours (LATER_CHANGES_PLAN.md §7.18).
    permissionLeftShown: z.boolean().optional(),
    taskCheckInsCount: z.boolean().optional(),
    // What people see of their own ratings (LATER_CHANGES_PLAN.md §7.6).
    ratingDetailsShown: z.boolean().optional(),
    employeeAppraisal: z.boolean().optional(),
    taskRatingOptional: z.boolean().optional(),
    obligationRatingOptional: z.boolean().optional(),
    appraisalTopForEveryone: z.boolean().optional(),
    // Its owners' reports (LATER_CHANGES_PLAN.md §7.73).
    companyReportsOn: z.boolean().optional(),
    // Ask for receipts, and from what amount in EGP: 0 for every expense (LATER_CHANGES_PLAN.md §7.25).
    reimbursementMethods: z.array(z.enum(["CASH", "CUSTODY", "PAYSLIP"])).min(1).max(3)
        .refine(methods => new Set(methods).size === methods.length).optional(),
    receiptsAsked: z.boolean().optional(),
    clientExpenseCorrections: z.boolean().optional(),
    receiptFrom: z.number().min(0).max(9_999_999_999.99).refine(n => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, "Two decimals at most.").optional(),

    // Trial extension, in days, added on top of whichever preset was chosen.
    // A delta rather than a new total: "give them another week" is how the
    // request always arrives, and the column only ever grows.
    extendTrialDays: z.number().int().min(1).max(365).optional(),
})

export type CreateCompanyInput = z.infer<typeof createCompanySchema>
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>

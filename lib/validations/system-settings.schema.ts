import { z } from "zod"
import { checkTimeZone } from "@/lib/timezone"
import { brandColourSchema } from "./brand-colour.schema"

/** What the Super Admin may change in System Settings (app/api/system-settings). */
export const updateSystemSettingsSchema = z.object({
    locationVerifyRadiusMeters: z.number().int().min(1).max(10000).optional(),
    maintenanceMode: z.boolean().optional(),
    maintenanceMessage: z.string().max(500).nullable().optional(),
    showPoweredBy: z.boolean().optional(),
    // What's new in the version label's dialog (LATER_CHANGES_PLAN.md §7.27).
    showWhatsNew: z.boolean().optional(),
    poweredByName: z.string().max(40).optional(),
    // The calendar zone for anybody with no company — a Super Admin, mostly.
    // Same validation as a company's own zone, and for the same reason: the
    // crons are global, so a zone far behind UTC cannot be served correctly and
    // should be refused where somebody can read why.
    defaultTimezone: z
        .string()
        .min(1)
        .superRefine((zone, ctx) => {
            const verdict = checkTimeZone(zone)
            if (!verdict.ok) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, message: verdict.reason ?? "Unsupported time zone" })
            }
        })
        .optional(),
    // How long a step-up MFA confirmation lasts (ROLES_PLAN.md §6.15). The
    // database holds the same bounds.
    stepUpMinutes: z.number().int().min(5).max(480).optional(),
    // The high-risk confirmation for every company (ROLES_PLAN.md §6.15).
    confirmHighRisk: z.boolean().optional(),
    // Google's and Apple's check of the app with a task's location (LATER_CHANGES_PLAN.md §7.83).
    taskLocationAppCheck: z.boolean().optional(),
    // Each task location's signs on the task's page, for others than the Super Admin (§7.83).
    showTaskLocationSigns: z.boolean().optional(),
    // The default brand colour (UI_PLAN.md §4.6). Never empty: the default
    // is always a colour, so the sign-in page always has one.
    brandColour: brandColourSchema.optional(),
}).refine(data => Object.keys(data).length > 0, { message: "No fields to update" })

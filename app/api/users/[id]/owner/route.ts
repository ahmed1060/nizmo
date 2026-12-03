import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { can } from "@/lib/permissions/can"
import { personTarget, verifyResourceAccess } from "@/lib/security"
import { OwnerRefused, OwnerService } from "@/lib/services/owner.service"
import { assertStepUp } from "@/lib/step-up"
import { assignableChoices, checkAssignees } from "@/lib/services/assignee-guard"

/**
 * Adding someone to the owners, or removing them (LATER_CHANGES_PLAN.md
 * §7.3, step 3a, PR 426): from the start of this month, no payslip and no
 * attendance days, so it's their pay. With employees.set_owner, never one's
 * own. Only an Admin is an owner, so it's set by an Admin of the company or
 * the Super Admin, never a role below theirs (step 3b2, PR 428). Its refusals carry their
 * codes, and the work still open where that's why, so the dialog says them
 * in the reader's language.
 */

const REFUSALS: Record<string, [400 | 409, string]> = {
    OWNER_OPEN_WORK: [409, "They have work still open, to be moved to someone else first."],
    PAYROLL_MONTH_LOCKED: [409, "The payroll of this month or a later one is approved."],
    ALREADY_OWNER: [409, "They're already among the owners."],
    NOT_OWNER: [409, "They're not among the owners."],
    NO_COMPANY: [400, "Only someone in a company can be among its owners."],
    OWNER_SETTLED: [409, "Their contract has ended with a final settlement for this month or a later one."],
    OWNER_NOT_ADMIN: [409, "Only an Admin can be among the owners, not someone acting as one for a while."],
    OWNER_ALTERNATES_NEEDED: [409, "Pick who takes their place in each repeating obligation."],
    OWNER_ALTERNATE_INVALID: [400, "Someone picked can't be given this obligation."],
}

/** Who takes their place in each repeating obligation, by its id: ids only, as strings. */
function alternatesOf(value: unknown): Record<string, string> | null {
    if (value === undefined || value === null) return {}
    if (typeof value !== "object" || Array.isArray(value)) return null
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length > 50 || entries.some(([k, v]) => typeof v !== "string" || !k || !v)) return null
    return Object.fromEntries(entries) as Record<string, string>
}

export const POST = withStandardHandler(async (_req, session, json, { params }) => {
    const userId = params.id
    if (!can(session.user, "employees.set_owner")) return ApiResponse.forbidden("Not allowed")
    if (userId === session.user.id) return ApiResponse.forbidden("Not your own")
    if (typeof json?.owner !== "boolean") return ApiResponse.badRequest("owner must be true or false")
    const person = await personTarget(userId)
    if (!person || !can(session.user, "employees.set_owner", person)) return ApiResponse.forbidden("Access denied")
    if (!(await verifyResourceAccess(session, userId, "USER"))) return ApiResponse.forbidden("Access denied")
    if (session.user.role !== "SUPER_ADMIN" && session.user.role !== "ADMIN") return ApiResponse.forbidden("Only an Admin or the Super Admin sets owners")
    // A high-risk action, as it moves pay: confirmed with a code within the hour (ROLES_PLAN.md §6.15).
    await assertStepUp(session, "employees.set_owner")

    const alternates = alternatesOf(json.alternates)
    if (!alternates) return ApiResponse.badRequest("alternates must name one person for each obligation")
    // Each alternate as one handed an obligation by reassigning it (§7.33, 33a).
    const picked = [...new Set(Object.values(alternates))]
    if (picked.length > 0 && !(await checkAssignees(picked, session, "obligations.edit")).ok) {
        return ApiResponse.refused(400, REFUSALS.OWNER_ALTERNATE_INVALID[1], "OWNER_ALTERNATE_INVALID")
    }

    const superAdmin = session.user.role === "SUPER_ADMIN"
    try {
        const set = await OwnerService.set(userId, json.owner, {
            userId: superAdmin ? null : session.user.id,
            superAdminId: superAdmin ? session.user.id : null,
        }, alternates)
        return ApiResponse.success(set)
    } catch (error) {
        const refusal = error instanceof OwnerRefused ? REFUSALS[error.message] : undefined
        if (error instanceof OwnerRefused && refusal) {
            // With repeating ones to pick for, who may be picked: the company's, not them.
            const people = error.work.some(w => w.kind === "repeating")
                ? (await assignableChoices(session, "obligations.edit", person.companyId ?? null)).filter(p => p.id !== userId)
                : undefined
            return ApiResponse.refused(refusal[0], refusal[1], error.message, error.work.length > 0 ? { work: error.work, ...(people ? { people } : {}) } : undefined)
        }
        throw error
    }
})

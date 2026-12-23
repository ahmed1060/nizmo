import { ApiResponse } from "@/lib/api-response"

/**
 * The answer to lifting a suspension without saying whether its days come out
 * of pay (LATER_CHANGES_PLAN.md §7.69), shared by both routes that write a
 * status. Not an error to report but a question to ask, so it carries what
 * the dialog says (lib/suspension-pay.ts, askedSuspension). One that's over
 * already, as when somebody else lifted it first, is refused and says so.
 * Null for anything else, for the route to map or rethrow.
 */
export function suspensionRefusal(error: any) {
    if (error?.message === "SUSPENSION_OVER") return ApiResponse.refused(409, "This account is no longer suspended, so nothing was saved.", "SUSPENSION_OVER")
    if (error?.message !== "SUSPENSION_PAY_UNANSWERED") return null
    return ApiResponse.refused(409, "Say whether the suspended days are deducted from pay.", "SUSPENSION_PAY_UNANSWERED", { details: { suspension: error.suspension } })
}

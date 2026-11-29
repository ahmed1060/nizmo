import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { RatingService, type WorkKind } from "@/lib/services/rating.service"

/**
 * The rating routes, a task's and an obligation's alike (LATER_CHANGES_PLAN.md
 * §7.6): who may rate, and what may be sent, are RatingService's to check,
 * and its refusals are answered with their codes (lib/api-errors.ts).
 */

/** POST { ratings }: rates everyone on it, at once. */
export function rateRoute(kind: WorkKind) {
    return withStandardHandler(async (_req, session, json, { params }) => {
        const result = await RatingService.rate(kind, params.id, session, (json as { ratings?: unknown } | null)?.ratings)
        return ApiResponse.success(result)
    })
}

/** POST: Rate later, a reminder the next morning. */
export function laterRoute(kind: WorkKind) {
    return withStandardHandler(async (_req, session, _json, { params }) => {
        await RatingService.later(kind, params.id, session)
        return ApiResponse.success({ later: true })
    })
}

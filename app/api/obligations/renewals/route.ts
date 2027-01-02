import { z } from "zod"
import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { can } from "@/lib/permissions/can"
import { isDay, RENEWALS_AT_ONCE_MAX } from "@/lib/renewals"
import { ObligationRenewalService } from "@/lib/services/obligation-renewal.service"

/**
 * The renewals register (LATER_CHANGES_PLAN.md §7.86): PUT picks the day of the
 * next one of each of these, and DELETE stops them for good. For whoever
 * edits obligations, over those in their reach; the service checks each.
 */
const ids = z.array(z.string().min(1)).min(1).max(RENEWALS_AT_ONCE_MAX)
const changing = z.object({ ids, day: z.string().refine(isDay), once: z.boolean() }).strict()
const stopping = z.object({ ids }).strict()

/** What the service refuses with another code is answered by withStandardHandler (lib/api-errors.ts). */
const answering = async (act: () => Promise<{ changed: number; left: number }>) => {
    try {
        return ApiResponse.success(await act())
    } catch (error) {
        if (error instanceof Error && error.message === "ACCESS_DENIED") return ApiResponse.forbidden()
        throw error
    }
}

export const PUT = withStandardHandler(async (_req, session, json) => {
    if (!can(session.user, "obligations.edit_details")) return ApiResponse.forbidden()
    const asked = changing.safeParse(json)
    if (!asked.success) return ApiResponse.badRequest("Invalid renewal")
    return answering(() => ObligationRenewalService.change(session, asked.data.ids, asked.data.day, asked.data.once))
})

export const DELETE = withStandardHandler(async (_req, session, json) => {
    if (!can(session.user, "obligations.edit_details")) return ApiResponse.forbidden()
    const asked = stopping.safeParse(json)
    if (!asked.success) return ApiResponse.badRequest("Invalid renewal")
    return answering(() => ObligationRenewalService.stop(session, asked.data.ids))
})

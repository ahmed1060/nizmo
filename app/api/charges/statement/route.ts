import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import type { Actor } from "@/lib/permissions/can"
import { clientStatement, issueClientStatement } from "@/lib/services/client-statement.service"

/**
 * A client's statement (CLIENTS_PLAN.md §6.9): its charges for a period, with
 * what's still due, to print or save as a PDF. Every check is the
 * service's, for whoever sees all the company's charges; the permission here
 * only turns away someone who sees none at all.
 */
export const GET = withStandardHandler(async (req, session) => {
    const params = new URL(req.url).searchParams
    const read = (key: string) => params.get(key) || undefined
    return ApiResponse.success(await clientStatement(session.user as Actor & { id: string }, { clientId: read("clientId"), from: read("from"), to: read("to"), issuedId: read("issued") }))
}, { permission: "charges.view" })

export const POST = withStandardHandler(async (_req, session, json) => {
    const input = (json ?? {}) as Record<string, unknown>
    if (typeof input.clientId !== "string" || typeof input.from !== "string" || typeof input.to !== "string"
        || (input.withReceipts !== undefined && typeof input.withReceipts !== "boolean")
        || (input.view !== undefined && input.view !== "every" && input.view !== "name")
        || typeof input.token !== "string" || !/^[a-f0-9]{64}$/.test(input.token)) {
        return ApiResponse.badRequest("Invalid statement")
    }
    return ApiResponse.success(await issueClientStatement(session.user, {
        clientId: input.clientId, from: input.from, to: input.to, token: input.token, withReceipts: input.withReceipts, view: input.view,
    }))
}, { permission: "charges.set" })

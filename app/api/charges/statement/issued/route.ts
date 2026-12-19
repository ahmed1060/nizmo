import { after } from "next/server"
import { appOrigin } from "@/lib/app-origin"
import { sendStatementApprovalEmails } from "@/lib/services/client-notifications.service"
import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { decideIssuedStatement, staffIssuedStatements } from "@/lib/services/issued-statement.service"

export const GET = withStandardHandler(async (req, session) => {
    const clientId = new URL(req.url).searchParams.get("clientId")
    if (!clientId) throw new Error("STATEMENT_CLIENT_REQUIRED")
    return ApiResponse.success(await staffIssuedStatements(session.user, clientId))
}, { permission: "charges.view" })

export const POST = withStandardHandler(async (req, session, json) => {
    const { clientId, id, decision, reason } = (json ?? {}) as Record<string, unknown>
    if (typeof clientId !== "string" || typeof id !== "string" || (decision !== "approve" && decision !== "unapprove" && decision !== "delete")) {
        return ApiResponse.badRequest("Invalid statement action")
    }
    const delivery = await decideIssuedStatement(session.user, clientId, id, decision, reason)
    if (delivery) after(() => sendStatementApprovalEmails(delivery, appOrigin(req.url))
        .catch(error => console.error("[statement approval email] delivery failed", error)))
    return ApiResponse.success(null)
}, { permission: "charges.view" })

import { z } from "zod"
import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { messagesCompanyId } from "@/lib/client-message-template"
import { TaxServerService } from "@/lib/services/tax-server.service"
import { denyTaxServer } from "@/lib/tax-server/access"
import { assertStepUp } from "@/lib/step-up"

/** The company's tax server, on the Client portal tab (TAX_SERVER_PLAN.md): none until one is added. */
export const GET = withStandardHandler(async (req, session) => {
    const companyId = messagesCompanyId(session.user as any, new URL(req.url).searchParams.get("companyId"))
    const denied = await denyTaxServer(session, companyId)
    if (denied) return denied
    return ApiResponse.success({ server: await TaxServerService.current(companyId!) })
})

const schema = z.object({ companyId: z.string().optional(), name: z.string().max(80) })

/**
 * Adds it, and answers with the one-time code to pair it with, shown once.
 * Whatever holds the code sends what clients see, so it asks for the step-up
 * code, as a fingerprint agent's does.
 */
export const POST = withStandardHandler(async (_req, session, json) => {
    const validation = schema.safeParse(json)
    if (!validation.success) return ApiResponse.badRequest("Validation Error", validation.error.format())
    const companyId = messagesCompanyId(session.user as any, validation.data.companyId ?? null)
    const denied = await denyTaxServer(session, companyId)
    if (denied) return denied
    await assertStepUp(session, "tax.manage_server")
    return ApiResponse.success(await TaxServerService.create(companyId!, validation.data.name, session.user.id), 201)
})

import { z } from "zod"
import { ApiResponse } from "@/lib/api-response"
import { withStandardHandler } from "@/lib/api-utils"
import { can } from "@/lib/permissions/can"
import { requestLocale } from "@/lib/locale"
import { previewTaskCostsPayment, recordTaskCostsPayment } from "@/lib/services/task-cost-payment.service"

const filterValue = z.string().max(250).optional()
const filters = z.object({
    company: filterValue, employeeId: filterValue, dateFrom: filterValue, dateTo: filterValue,
    search: filterValue, clientId: filterValue, locationId: filterValue, costNameId: filterValue,
})
const scope = z.union([z.object({ costId: z.string().min(1).max(64) }), z.object({ all: z.literal(true) })])
const request = z.discriminatedUnion("action", [
    z.object({ action: z.literal("preview"), filters, scope }),
    z.object({
        action: z.literal("record"), filters, scope, digest: z.string().regex(/^[0-9a-f]{64}$/),
        method: z.discriminatedUnion("way", [
            z.object({ way: z.literal("CASH") }),
            z.object({ way: z.literal("CUSTODY"), fromCustody: z.number().positive().optional(), seenByRecipient: z.record(z.string(), z.number()) }),
            z.object({
                way: z.literal("PAYSLIP"),
                seenByRecipient: z.record(z.string(), z.object({ year: z.number().int(), month: z.number().int().min(1).max(12) })),
            }),
        ]),
    }),
])

export const POST = withStandardHandler(async (req, session, json) => {
    if (!can(session.user, "tasks.pay")) return ApiResponse.forbidden()
    const input = request.safeParse(json)
    if (!input.success) return ApiResponse.badRequest("Invalid task cost payment")
    const { action, filters, scope } = input.data
    return ApiResponse.success(action === "preview"
        ? await previewTaskCostsPayment(session.user, filters, scope, requestLocale(req))
        : await recordTaskCostsPayment(session, filters, scope, input.data.digest, input.data.method))
})

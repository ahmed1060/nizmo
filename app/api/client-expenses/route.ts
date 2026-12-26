import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { listClientExpenses, recordClientExpense } from "@/lib/services/client-expense.service"
import { filterTimeZone } from "@/lib/services/filter-zone"
import { calendarDateStr } from "@/lib/time"
import { clientExpenseStatusOf } from "@/lib/client-expenses"

export const GET = withStandardHandler(async (req, session) => {
    const { searchParams } = new URL(req.url)
    const companyId = session.user.role === "SUPER_ADMIN" ? searchParams.get("companyId") : session.user.companyId
    if (!companyId) return ApiResponse.badRequest("Company selection required")
    const asked = Number(searchParams.get("page"))
    const page = Number.isSafeInteger(asked) && asked > 0 && asked <= 100_000 ? asked : 1
    const list = await listClientExpenses(session.user, {
        companyId, page, expenseId: searchParams.get("expense") || undefined, status: clientExpenseStatusOf(searchParams.get("status")),
        q: searchParams.get("q") ?? undefined, approved: searchParams.get("approved"),
    })
    return ApiResponse.success({ ...list, today: calendarDateStr(new Date(), await filterTimeZone(companyId)) })
})

export const POST = withStandardHandler(async (_req, session, json) => {
    const body = (json ?? {}) as Record<string, unknown>
    if (typeof body.clientId !== "string" || !body.clientId) throw new Error("CLIENT_NOT_FOUND")
    const result = await recordClientExpense(session.user, body.clientId, {
        amount: body.amount, fee: body.fee, spentOn: body.spentOn, purpose: body.purpose,
        nameEntryId: body.nameEntryId, details: body.details, receiptUrl: body.receiptUrl,
    })
    return ApiResponse.success(result, 201)
})

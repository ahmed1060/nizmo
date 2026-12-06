import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { ExpenseService } from "@/lib/services/expense.service"

export const GET = withStandardHandler(async (req, session) => {
    const { searchParams } = new URL(req.url)
    const from = searchParams.get("from")
    const to = searchParams.get("to")
    try {
        return ApiResponse.success(await ExpenseService.statement(session, {
            companyId: searchParams.get("companyId"), from, to,
            locale: searchParams.get("locale") === "ar" ? "ar" : "en",
        }))
    } catch (error) {
        if (!(error instanceof Error)) throw error
        if (error.message === "FORBIDDEN") return ApiResponse.forbidden()
        if (error.message === "EXPENSE_STATEMENT_COMPANY_REQUIRED") return ApiResponse.badRequest("companyId is required")
        if (error.message === "EXPENSE_STATEMENT_COMPANY_NOT_FOUND") return ApiResponse.notFound("Company not found")
        if (error.message === "EXPENSE_STATEMENT_TOO_MANY") return ApiResponse.refused(400, "Choose a shorter period.", error.message)
        throw error
    }
})

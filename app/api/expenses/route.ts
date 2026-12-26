import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { ExpenseService } from "@/lib/services/expense.service"
import { prisma } from "@/lib/prisma"
import { can } from "@/lib/permissions/can"
import { calendarDateStr } from "@/lib/time"
import { filterTimeZone } from "@/lib/services/filter-zone"
import { personName } from "@/lib/names"

/**
 * Adding an expense (LATER_CHANGES_PLAN.md §7.25, step 25a; DESIGN.md §5.5,
 * Expenses): one's own, with Add own expenses, or one for someone of the
 * company, with Pay expenses. What's wrong is answered by its code, which
 * Add cost says under the field in the page's language.
 */
/**
 * The Expenses tab's list, as far as Approve expenses reaches, or with
 * `?mine=1` My costs': one's own expenses and task costs. A page at a time
 * (`?page=`, `?taskPage=`), filtered by `?person=`, `?status=`, `?costName=` and `?q=`,
 * with the totals of all of it (Codex on PR 460); `?team=1` keeps whoever
 * reaches everyone's to their team's (§7.74). With it, what Add
 * cost needs: the company's Ask for receipts, its today, and, for whoever
 * holds Pay expenses, the people one may be added for. Names in the page's
 * language, `?locale=`.
 */
export const GET = withStandardHandler(async (req, session) => {
    const { searchParams } = new URL(req.url)
    const mine = searchParams.get("mine") === "1"
    const locale = searchParams.get("locale") === "ar" ? "ar" : "en"
    const superAdmin = session.user.role === "SUPER_ADMIN"
    const companyId = superAdmin ? searchParams.get("companyId") || null : session.user.companyId ?? null
    try {
        const list = await ExpenseService.list(session, {
            mine, companyId, locale,
            page: searchParams.get("page"), status: searchParams.get("status"), person: searchParams.get("person"), q: searchParams.get("q"),
            costName: searchParams.get("costName"), approved: searchParams.get("approved"), team: searchParams.get("team") === "1",
        })
        const company = companyId ? await prisma.company.findUnique({ where: { id: companyId }, select: { receiptsAsked: true, receiptFrom: true, costNamesFromListOnly: true } }) : null
        // Whoever may add one for someone else picks from the company's people, themselves first on the screen.
        const people = companyId && can(session.user, "expenses.pay", { companyId })
            ? (await prisma.user.findMany({
                where: { companyId }, orderBy: [{ firstName: "asc" }, { lastName: "asc" }], take: 1000,
                select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
            })).map(u => ({ id: u.id, name: personName(u, locale) }))
            : []
        return ApiResponse.success({
            ...list,
            taskCosts: mine ? await ExpenseService.ownTaskCosts(session, { page: searchParams.get("taskPage") }) : null,
            rule: { receiptsAsked: company?.receiptsAsked ?? false, receiptFrom: Number(company?.receiptFrom ?? 0) },
            // Whether Add cost takes cost names from the saved list only, as a task's costs do (PR 460).
            namesFromList: company?.costNamesFromListOnly ?? false,
            today: calendarDateStr(new Date(), await filterTimeZone(companyId)),
            people,
        })
    } catch (error) {
        if ((error as Error)?.message === "FORBIDDEN") return ApiResponse.forbidden()
        throw error
    }
})

export const POST = withStandardHandler(async (_req, session, json) => {
    const body = (json ?? {}) as Record<string, unknown>
    try {
        const created = await ExpenseService.add(session, {
            amount: body.amount, spentOn: body.spentOn, purpose: body.purpose, nameEntryId: body.nameEntryId, details: body.details,
            receiptUrl: body.receiptUrl, forUserId: body.forUserId,
        })
        return ApiResponse.success(created, 201)
    } catch (error) {
        if ((error as Error)?.message === "FORBIDDEN") return ApiResponse.forbidden()
        throw error
    }
})

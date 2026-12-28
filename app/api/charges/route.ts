import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { prisma } from "@/lib/prisma"
import { arabicNames } from "@/lib/names/arabic"
import { parsePaging } from "@/lib/pagination"
import { CHARGE_ROW, chargeClient, chargeTotals, chargesWhere, toCollect, type ChargeFilters } from "@/lib/services/charge.service"

/**
 * The Charged to clients tab (CLIENTS_PLAN.md §6.4): a page of the charges
 * this person sees, filtered by client, the day each was added, status and
 * search, and what all of them come to. For one client, as its page lists
 * them, also the client, what is Due and Collected whatever the status
 * picked, and the Due ones' confirmation for whoever may mark them collected.
 */
export const GET = withStandardHandler(async (req, session) => {
    const searchParams = new URL(req.url).searchParams
    const read = (key: string) => searchParams.get(key) || undefined
    const filters: ChargeFilters = {
        companyId: read("companyId"), clientId: read("clientId"), dateFrom: read("dateFrom"), dateTo: read("dateTo"),
        status: read("status"), search: read("search")?.slice(0, 100),
    }
    const where = await chargesWhere(session.user as any, filters)
    const { limit, skip } = parsePaging(searchParams, 20)
    if (!where) return ApiResponse.success({ data: [], total: 0, totalPages: 0, totals: { paidOut: 0, serviceFees: 0, totalDue: 0, collected: 0 }, summary: null, collect: null, client: null })
    const everyStatus = filters.clientId ? await chargesWhere(session.user as any, { ...filters, status: "all" }) : null
    const [rows, total, totals, summary, collect, client] = await Promise.all([
        prisma.taskCost.findMany({ where, select: CHARGE_ROW, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip, take: limit }),
        prisma.taskCost.count({ where }),
        chargeTotals(where),
        everyStatus ? chargeTotals(everyStatus).then(t => ({ due: t.totalDue, collected: t.collected })) : null,
        toCollect(session.user as any, filters, where),
        filters.clientId ? chargeClient(session.user as any, filters.clientId) : null,
    ])
    // Who paid each, in Arabic too, by the id beside their name; the id itself isn't sent.
    const arabic = new Map<string, string>()
    for (const companyId of new Set(rows.map(r => r.task.companyId))) {
        for (const [id, name] of await arabicNames(prisma, companyId, rows.filter(r => r.task.companyId === companyId).map(r => r.authorId))) arabic.set(id, name)
    }
    return ApiResponse.success({
        data: rows.map(({ authorId, task: { id, title, client }, ...r }) => ({ ...r, task: { id, title, client }, authorNameAr: arabic.get(authorId ?? "") ?? null, amount: Number(r.amount), serviceFee: Number(r.serviceFee) })),
        total,
        totalPages: Math.ceil(total / limit),
        totals,
        summary,
        collect,
        client,
    })
}, { permission: "charges.view" })

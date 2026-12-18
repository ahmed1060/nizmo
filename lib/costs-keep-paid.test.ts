import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { paidTaskCosts } from "@/lib/paid-task-costs"

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, refresh: () => {} }),
    useSearchParams: () => new URLSearchParams(""),
    usePathname: () => "/dashboard/costs",
}))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => key }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: () => "Costs" }) }))
vi.mock("@/lib/useCan", () => ({ useCan: () => ({ can: () => true, companyWide: () => true }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }))
vi.mock("@/components/DateRangePicker", () => ({ default: () => null }))
vi.mock("@/components/locations/usePlaceFilters", () => ({ usePlaceFilters: () => [] }))
vi.mock("@/components/lists/useNameFilter", () => ({ useNameFilter: () => [] }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))

const paidBack = (fields: object = {}) => ({
    userId: "u1", status: "PAID", payWay: "CASH", fromCustody: null, paidAt: new Date("2026-12-18T08:00:00Z"),
    payslipYear: null, payslipMonth: null, ...fields,
})
const cost = (id: string, authorId: string, amount: number, reimbursement: object | null = null, fromAdvance = 0) =>
    ({ id, authorId, description: `cost ${id}`, amount, fromAdvance, reimbursement })
const task = (fields: object) => ({
    id: "t1", totalCost: 300, paymentStatus: "PENDING_PAYMENT", memberCosts: { u1: 200, u2: 100 }, memberPaymentStatus: {}, costs: [], ...fields,
})

describe("what's paid of a task's costs", () => {
    it("lists a cost paid back on its own, with how, and leaves out what's still due", () => {
        const rows = paidTaskCosts(task({ costs: [cost("c1", "u1", 200, paidBack()), cost("c2", "u2", 100)] }))
        expect(rows.map(row => [row.costId, row.userId, row.amount, row.how?.status, row.how?.payWay])).toEqual([["c1", "u1", 200, "PAID", "CASH"]])
    })

    it("lists a cost added to a payslip as on its way, and one only approved as nothing", () => {
        const rows = paidTaskCosts(task({
            costs: [
                cost("c1", "u1", 200, paidBack({ status: "APPROVED", payWay: "PAYSLIP", payslipYear: 2026, payslipMonth: 12, paidAt: null })),
                cost("c2", "u2", 100, paidBack({ userId: "u2", status: "APPROVED", payWay: null, paidAt: null })),
            ],
        }))
        expect(rows.map(row => [row.costId, row.how?.status, row.how?.payslip])).toEqual([["c1", "APPROVED", { year: 2026, month: 12 }]])
    })

    it("lists each cost of a share marked paid whole, with no how, and the share itself where its costs don't add up to it", () => {
        const byCosts = paidTaskCosts(task({ memberPaymentStatus: { u1: "PAID" }, costs: [cost("c1", "u1", 150), cost("c2", "u1", 50)] }))
        expect(byCosts.map(row => [row.costId, row.amount, row.how])).toEqual([["c1", 150, null], ["c2", 50, null]])
        const byShare = paidTaskCosts(task({ memberPaymentStatus: { u1: "PAID" }, costs: [] }))
        expect(byShare).toEqual([{ taskId: "t1", userId: "u1", description: null, amount: 200, how: null }])
    })

    it("never lists what custody paid in full, nor counts what it paid of a cost", () => {
        const rows = paidTaskCosts(task({
            memberCosts: { u1: 50 }, totalCost: 50, memberPaymentStatus: { u1: "PAID" },
            costs: [cost("c1", "u1", 80, null, 80), cost("c2", "u1", 70, null, 20)],
        }))
        expect(rows.map(row => [row.costId, row.amount])).toEqual([["c2", 50]])
    })

    it("lists a paid task's own part, no one's share, and none of it with an employee picked", () => {
        const paid = task({ paymentStatus: "PAID", totalCost: 350, memberPaymentStatus: { u1: "PAID", u2: "PAID" } })
        expect(paidTaskCosts(paid).find(row => row.userId === null)).toEqual({ taskId: "t1", userId: null, description: null, amount: 50, how: null })
        expect(paidTaskCosts(paid, "u2").map(row => row.userId)).toEqual(["u2"])
    })

    it("doesn't take a payment to someone else as this person's", () => {
        expect(paidTaskCosts(task({ costs: [cost("c1", "u1", 200, paidBack({ userId: "u2" }))] }))).toEqual([])
    })
})

describe("the Employee costs list", () => {
    const row = (fields: object) => ({
        taskId: "t1", costId: "c1", title: "Fix the gate", description: "Travel", status: "APPROVED",
        updatedAt: "2026-12-18T09:00:00Z", amount: 300, userId: "u1", recipient: { id: "u1", firstName: "Ali", lastName: "Hassan" }, ...fields,
    })
    async function list(rows: object[]) {
        const { default: CostsClient } = await import("@/app/(dashboard)/dashboard/costs/CostsClient")
        return renderToStaticMarkup(h(CostsClient, { rows: rows as never, total: 2, dueTasks: 1, page: 1, totalPages: 1, totalDue: 300, canPayBatch: true, costName: null }))
    }

    it("keeps a paid cost, marked paid with how, and offers no Pay back for it", async () => {
        const html = await list([row({ paid: { status: "PAID", payWay: "CASH", fromCustody: null, paidOn: "2026-12-18", payslip: null } })])
        expect(html).toContain("my_costs_task_paid")
        expect(html).toContain("expenses_paid_CASH")
        expect(html).not.toMatch(/<button[^>]*>expenses_pay_back<\/button>[\s\S]*<\/table>/)
    })

    it("says nothing of how for a share marked paid inside the task", async () => {
        const html = await list([row({ paid: { status: "PAID", payWay: null, fromCustody: null, paidOn: null, payslip: null } })])
        expect(html).toContain("my_costs_task_paid")
        expect(html).not.toContain("expenses_paid_CASH")
    })

    it("marks one added to a payslip as on its way, and counts only the tasks still to pay", async () => {
        const html = await list([row({ costId: "c2", paid: { status: "APPROVED", payWay: "PAYSLIP", fromCustody: null, paidOn: null, payslip: { year: 2026, month: 12 } } })])
        expect(html).toContain("costs_paid_on_its_way")
        expect(html).toContain("expenses_on_payslip")
        expect(html).toMatch(/costs_total_tasks<\/dt><dd>1<\/dd>/)
    })

    it("lists what's still due before what's paid", async () => {
        const html = await list([
            row({ taskId: "t2", costId: "c9", title: "Paid one", paid: { status: "PAID", payWay: "CASH", fromCustody: null, paidOn: "2026-12-18", payslip: null }, updatedAt: "2026-12-19T09:00:00Z" }),
            row({ title: "Due one" }),
        ])
        expect(html.indexOf("Due one")).toBeLessThan(html.indexOf("Paid one"))
    })
})

describe("the paid list", () => {
    it("is only read, never paid from: Pay back reads what's due alone", () => {
        const pays = readFileSync("lib/services/task-cost-payment.service.ts", "utf8")
        expect(pays).not.toContain("paidCostsList")
        expect(readFileSync("app/api/tasks/payment/bulk/route.ts", "utf8")).not.toContain("paidCosts")
    })

    it("has its words in both languages", async () => {
        const { en } = await import("@/lib/translations/en")
        const { ar } = await import("@/lib/translations/ar")
        for (const key of ["costs_paid_share", "costs_paid_on_its_way"] as const) {
            expect(en[key]).toBeTruthy()
            expect(ar[key]).toBeTruthy()
        }
    })
})

describe("a paid share with a cost name picked", () => {
    it("keeps what of it is costs of the name, by whoever spent them, less what an advance paid", async () => {
        const { namedShare } = await import("@/lib/services/task-cost-payment-query")
        const task = {
            memberCosts: { u1: 300 },
            costs: [
                { id: "c1", authorId: "u1", amount: 200, fromAdvance: 50 },
                { id: "c2", authorId: "u1", amount: 100, fromAdvance: 0 },
                { id: "c3", authorId: null, amount: 40, fromAdvance: 0 },
            ],
        }
        expect(namedShare(task, new Set(["c1", "c3"]), "u1")).toBe(150)
        expect(namedShare(task, new Set(["c1", "c3"]), null)).toBe(40)
        expect(namedShare(task, new Set(["c2"]), null)).toBe(0)
    })
})

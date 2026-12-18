import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { dueParts, namedParts } from "@/lib/costs-total"

const address = { query: "" }
const lang = vi.hoisted(() => ({ locale: "en" as "en" | "ar" }))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, refresh: () => {} }),
    useSearchParams: () => new URLSearchParams(address.query),
    // The tab tints what someone else changed, told apart by its address (REALTIME_PLAN.md, part 4b).
    usePathname: () => "/dashboard/costs",
}))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: lang.locale, t: (key: string) => key }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: () => "Costs" }) }))
vi.mock("@/lib/useCan", () => ({ useCan: () => ({ can: () => true, companyWide: () => true }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }))
// Its filters aren't what's checked here.
vi.mock("@/components/DateRangePicker", () => ({ default: () => null }))
vi.mock("@/components/locations/usePlaceFilters", () => ({ usePlaceFilters: () => [] }))
vi.mock("@/components/lists/useNameFilter", () => ({ useNameFilter: () => [] }))

const ali = { id: "u1", firstName: "Ali", lastName: "Hassan" }
const mona = { id: "u2", firstName: "Mona", lastName: "Adel" }
const task = (fields: object) => ({
    id: "t1", title: "Fix the gate", status: "APPROVED", updatedAt: "2026-10-20T09:00:00Z",
    totalCost: 300, memberCosts: null, memberPaymentStatus: null, assignees: [ali, mona], ...fields,
})

async function costsPage(tasks: ReturnType<typeof task>[], query = "", costName: string | null = null) {
    address.query = query
    const params = new URLSearchParams(query)
    const employeeId = params.get("employeeId")
    const rows = tasks.flatMap(task => {
        const parts = costName
            ? namedParts([{ ...task, costs: ("costs" in task ? task.costs : []) as Parameters<typeof namedParts>[0][number]["costs"] }], employeeId)
            : dueParts([task], employeeId)
        return parts.map(part => ({
            ...part, title: task.title, status: task.status, updatedAt: task.updatedAt,
            recipient: task.assignees.find(person => person.id === part.userId),
            assignees: part.userId === null ? task.assignees : undefined,
        }))
    })
    const { default: CostsClient } = await import("@/app/(dashboard)/dashboard/costs/CostsClient")
    return renderToStaticMarkup(h(CostsClient, { rows, total: tasks.length, page: 1, totalPages: 1, totalDue: 0, canPayBatch: false, costName }))
}

describe("the Costs page's cards", () => {
    it("shows a cost not split by member as the task's, under its assignees' names", async () => {
        const html = await costsPage([task({})])
        expect(html).toContain("Fix the gate")
        expect(html).toContain("Ali Hassan, Mona Adel")
        expect(html).toContain("300.00")
    })

    it("names no one it doesn't know, for a task left with no assignees", async () => {
        expect(await costsPage([task({ assignees: [] })])).toContain("unknown_user")
    })

    it("leaves that card out with an employee picked: it's no one's share", async () => {
        expect(await costsPage([task({})], "employeeId=u2")).not.toContain("Fix the gate")
    })

    it("still shows a split cost as each member's, and only the picked one's in the filter", async () => {
        const split = task({ memberCosts: { u1: 100, u2: 200 }, memberPaymentStatus: { u1: "PENDING_PAYMENT", u2: "PENDING_PAYMENT" } })
        const all = await costsPage([split])
        expect(all).toContain("Ali Hassan")
        expect(all).toContain("Mona Adel")
        const picked = await costsPage([split], "employeeId=u2")
        expect(picked).toContain("Mona Adel")
        expect(picked).not.toContain("Ali Hassan")
    })

    it("shows only the shares still to pay: not one paid already, or one of nothing", async () => {
        // Mona's share paid with her picked in the filter; Ali's removed down to nothing.
        const html = await costsPage([task({ totalCost: 200, memberCosts: { u1: 0, u2: 200 }, memberPaymentStatus: { u2: "PAID" } }), task({ id: "t2", title: "Paint the lobby", totalCost: 150, memberCosts: { u1: 150 }, memberPaymentStatus: {} })])
        expect(html).not.toContain("Fix the gate")
        expect(html).toContain("Paint the lobby")
        expect(html).toContain("150.00")
    })

    it("shows what of a cost is no one's share as the task's own, beside the shares", async () => {
        // 100 EGP from before shares, then Ali's 50.
        const html = await costsPage([task({ totalCost: 150, memberCosts: { u1: 50 }, memberPaymentStatus: {} })])
        expect(html).toContain("50.00")
        expect(html).toContain("Ali Hassan, Mona Adel")
        expect(html).toContain("100.00")
        // Not with an employee picked: it's no one's share.
        expect(await costsPage([task({ totalCost: 150, memberCosts: { u1: 50 }, memberPaymentStatus: {} })], "employeeId=u1")).not.toContain("Ali Hassan, Mona Adel")
    })

    it("with a cost name picked, shows what's due of the costs of that name, each person's and no one's (CLIENTS_PLAN.md §5.9)", async () => {
        // Ali's 40 and 12.50 of Diesel, Mona's share paid, and 75 from before costs had their person.
        const html = await costsPage([task({
            totalCost: 400, memberCosts: { u1: 180, u2: 60 }, memberPaymentStatus: { u2: "PAID" },
            costs: [{ authorId: "u1", amount: 40 }, { authorId: "u1", amount: 12.5 }, { authorId: "u2", amount: 20 }, { authorId: null, amount: 75 }],
        })], "costNameId=n1", "Diesel")
        expect(html).toContain("52.50")
        // Each amount says it's the Diesel, not the task's total cost.
        expect(html).toContain("Diesel")
        expect(html).not.toContain("total_cost")
        expect(html).toContain("75.00")
        // Not each whole share, nor Mona's Diesel, her share being paid.
        expect(html).not.toContain("180.00")
        expect(html).not.toContain("20.00")
    })
})

/**
 * Each person in the page's language (LATER_CHANGES_PLAN.md §3.1, 8m): on an
 * Arabic page, a share's person and the names of a task's own row are in
 * Arabic where they have it, and in English where they don't yet.
 */
describe("the Costs page's names, in Arabic", () => {
    const aliAr = { ...ali, firstNameAr: "علي", lastNameAr: "حسن" }
    async function inArabic(tasks: ReturnType<typeof task>[], query = "", costName: string | null = null) {
        lang.locale = "ar"
        try { return await costsPage(tasks, query, costName) } finally { lang.locale = "en" }
    }

    it("names each share's person in Arabic, and one with no Arabic name in English", async () => {
        const html = await inArabic([task({ assignees: [aliAr, mona], memberCosts: { u1: 100, u2: 200 }, memberPaymentStatus: {} })])
        expect(html).toContain("علي حسن")
        expect(html).not.toContain("Ali Hassan")
        expect(html).toContain("Mona Adel")
    })

    it("names a task's own row by its people in Arabic, with the Arabic comma", async () => {
        expect(await inArabic([task({ assignees: [aliAr, mona] })])).toContain("علي حسن، Mona Adel")
    })

    it("names them in Arabic with a cost name picked too", async () => {
        const html = await inArabic([task({ assignees: [aliAr, mona], memberCosts: { u1: 40 }, memberPaymentStatus: {}, costs: [{ authorId: "u1", amount: 40 }, { authorId: null, amount: 10 }] })], "costNameId=n1", "Diesel")
        expect(html).toContain("علي حسن")
        expect(html).toContain("علي حسن، Mona Adel")
        expect(html).not.toContain("Ali Hassan")
    })

    it("keeps English names on an English page", async () => {
        const html = await costsPage([task({ assignees: [aliAr, mona] })])
        expect(html).toContain("Ali Hassan, Mona Adel")
        expect(html).not.toContain("علي")
    })
})

describe("the Employee costs tab", () => {
    async function tab(query = "", payable = true) {
        address.query = query
        const { default: CostsClient } = await import("@/app/(dashboard)/dashboard/costs/CostsClient")
        const rows = [{ taskId: "t1", ...(payable && { costId: "cost-1" }), title: "Fix the gate", description: "Travel",
            status: "APPROVED", updatedAt: "2026-10-20T09:00:00Z", amount: 300, userId: "u1", recipient: ali }]
        return renderToStaticMarkup(h(CostsClient, { rows, total: 1, page: 1, totalPages: 1, totalDue: 300, canPayBatch: payable, costName: query.includes("costNameId") ? "Travel" : null }))
    }
    const header = (html: string) => html.match(/<header class="ui-page-header">[\s\S]*?<\/header>/)?.[0] ?? ""

    it("has Pay back in the header and beside each payable cost", async () => {
        const html = await tab()
        expect(header(html)).toContain("costs_subtitle")
        expect(header(html)).toContain("expenses_pay_back")
        expect(header(html)).toContain("ui-btn-primary")
        expect(html.match(/<button[^>]*>expenses_pay_back<\/button>/g)?.length).toBeGreaterThanOrEqual(2)
    })

    it("pays an older balance on its own row, never in a batch, and keeps exact payments under a cost name filter", async () => {
        // Paying costs from inside a task is gone (task transfer in place), so an older balance with no cost lines is paid here.
        const legacy = await tab("", false)
        expect(header(legacy)).not.toContain("expenses_pay_back")
        expect(legacy).toMatch(/<button[^>]*>expenses_pay_back<\/button>/)
        expect(header(await tab("costNameId=n1"))).toContain("expenses_pay_back")
    })

    it("shows the tasks to pay and the total due as tiles, the list as a table and as cards", async () => {
        const html = await tab()
        expect(html).toContain('<dl class="ui-tiles">')
        expect(html).toContain("costs_total_tasks")
        expect(html).toMatch(/costs_total_due<\/dt><dd>300\.00 egp<\/dd>/)
        expect(html).toContain('<table class="ui-table">')
        expect(html).toContain("ui-list-card")
    })
})

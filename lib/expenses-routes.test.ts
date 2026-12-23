import { beforeEach, describe, it, expect, vi } from "vitest"

/**
 * What the expense routes hand the service, and what Add cost is told
 * (LATER_CHANGES_PLAN.md §7.25): by the owner's choice on PR 460, an
 * expense's cost name, the saved name it was picked as, and its details;
 * the Expenses tab's cost name filter; and whether the company takes cost
 * names from the saved list only. The service is checked on its own, in
 * expenses.db.test.ts; here, only that nothing is dropped on the way.
 */

const calls: { method: string; args: unknown[] }[] = []
const state = { fromListOnly: true }

vi.mock("@/lib/api-utils", () => ({
    withStandardHandler: (fn: (req: Request, session: unknown, json: unknown, ctx: unknown) => Promise<Response>) =>
        async (req: Request, ctx?: unknown) => fn(req, { user: { id: "u1", role: "EMPLOYEE", companyId: "c1" } }, req.method === "GET" ? undefined : await req.json(), ctx),
}))
vi.mock("@/lib/services/expense.service", () => ({
    ExpenseService: new Proxy({}, {
        get: (_t, method: string) => async (...args: unknown[]) => {
            calls.push({ method, args })
            return method === "list" ? { rows: [], total: 0, pages: 1, page: 1, persons: [], waiting: 0 } : { id: "x" }
        },
    }),
}))
vi.mock("@/lib/prisma", () => ({
    prisma: {
        company: { findUnique: async () => ({ receiptsAsked: false, receiptFrom: 0, costNamesFromListOnly: state.fromListOnly }) },
        user: { findMany: async () => [] },
    },
}))
vi.mock("@/lib/permissions/can", () => ({ can: () => false }))
vi.mock("@/lib/services/filter-zone", () => ({ filterTimeZone: async () => "Africa/Cairo" }))

const list = () => import("@/app/api/expenses/route")
const one = () => import("@/app/api/expenses/[id]/route")
const send = (method: string, body: unknown) => new Request("http://localhost/api/expenses", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
const DRAFT = { amount: "95.00", spentOn: "2026-11-29", purpose: "Taxi", nameEntryId: "ln-taxi", details: "to the client's office", receiptUrl: null }

beforeEach(() => { calls.length = 0; state.fromListOnly = true })

describe("the expense routes", () => {
    it("hand on the cost name filter", async () => {
        await (await list()).GET(new Request("http://localhost/api/expenses?costName=ln-taxi"), {})
        expect(calls[0]).toMatchObject({ method: "list", args: [expect.anything(), expect.objectContaining({ costName: "ln-taxi" })] })
    })

    it("tell Add cost whether names come from the saved list only", async () => {
        const on = await (await (await list()).GET(new Request("http://localhost/api/expenses"), {})).json()
        state.fromListOnly = false
        const off = await (await (await list()).GET(new Request("http://localhost/api/expenses"), {})).json()
        expect([on.data.namesFromList, off.data.namesFromList]).toEqual([true, false])
    })

    it("hand on the cost name, the saved name and the details when adding", async () => {
        await (await list()).POST(send("POST", DRAFT), {})
        expect(calls[0]).toMatchObject({ method: "add", args: [expect.anything(), expect.objectContaining({ purpose: "Taxi", nameEntryId: "ln-taxi", details: "to the client's office" })] })
    })

    it("hand them on when changing too", async () => {
        await (await one()).PATCH(send("PATCH", { ...DRAFT, seenAt: "2026-11-29T10:00:00.000Z" }), { params: Promise.resolve({ id: "e1" }) })
        expect(calls[0]).toMatchObject({ method: "change", args: ["e1", expect.anything(), expect.objectContaining({ purpose: "Taxi", nameEntryId: "ln-taxi", details: "to the client's office" }), "2026-11-29T10:00:00.000Z"] })
    })

    it("hand on what the list showed when deleting, and delete without it for a page opened before (LATER_CHANGES_PLAN.md §7.66)", async () => {
        await (await one()).DELETE(send("DELETE", { seenAt: "2026-11-29T10:00:00.000Z" }), { params: Promise.resolve({ id: "e1" }) })
        await (await one()).DELETE(send("DELETE", {}), { params: Promise.resolve({ id: "e1" }) })
        expect(calls).toMatchObject([{ method: "remove", args: ["e1", expect.anything(), "2026-11-29T10:00:00.000Z"] }, { method: "remove", args: ["e1", expect.anything(), null] }])
    })
})

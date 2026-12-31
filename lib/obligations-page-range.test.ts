import { describe, it, expect, vi } from "vitest"
import { withGrants } from "@/lib/permissions/test-actors"
import { dueWeekObligations } from "@/lib/due-week"
import { resolveTimeZone } from "@/lib/timezone"
import { periodRange } from "@/lib/appraisal-period"
import { countingWithin } from "@/lib/deadline-extension"
import { obligationsToDecide } from "@/lib/to-decide"

/**
 * The Obligations list on a page past its last goes to the last there is,
 * as the Tasks list does (lib/tasks-page-range.test.ts). It sends what each
 * row shows, and the time an obligation is judged overdue by.
 */

const state = { count: 0, args: null as any, counted: null as any, props: null as any }

vi.mock("next-auth", () => ({ getServerSession: async () => ({ user: withGrants({ id: "admin", role: "ADMIN", companyId: "c1" }) }) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`) } }))
vi.mock("@/app/(dashboard)/dashboard/obligations/ObligationsClient", () => ({ default: () => null }))
vi.mock("@/lib/prisma", () => ({
    prisma: {
        company: { findUnique: async () => null },
        systemSettings: { findUnique: async () => null },
        obligation: { findMany: async (args: any) => {
            // In progress first reads each row's id, status and last change before the page's rows (§7.33, 33c-3).
            if (!args.select?.title) return [{ id: "r1", status: "PENDING", updatedAt: new Date() }]
            state.args = args; return []
        }, count: async (args: any) => { state.counted = args; return state.count } },
    },
}))

async function open(query: Record<string, string>, count: number) {
    state.count = count
    const { default: ObligationsPage } = await import("@/app/(dashboard)/dashboard/obligations/page")
    return ObligationsPage({ searchParams: Promise.resolve(query) }).then((el: any) => { state.props = el?.props; return "shown" }, (e: Error) => e.message)
}

describe("the Obligations list on a page that isn't there", () => {
    it("goes to the last page there is, with the same filters", async () => {
        expect(await open({ page: "3", status: "PENDING" }, 12)).toBe("REDIRECT /dashboard/obligations?page=2&status=PENDING")
    })

    it("goes to the first from a page that's no page at all, and stays on one that's there", async () => {
        expect(await open({ page: "0" }, 12)).toBe("REDIRECT /dashboard/obligations?page=1")
        expect(await open({ page: "2" }, 12)).toBe("shown")
        expect(await open({}, 0)).toBe("shown")
    })
})

describe("what the Obligations list is sent", () => {
    it("has each one's assignees with their ids, and the time it's judged overdue by", async () => {
        expect(await open({}, 1)).toBe("shown")
        // Each name in Arabic too, for the page's language (PR 415).
        expect(state.args.select.assignees).toEqual({ select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } })
        expect(state.args.select.recurrence).toBe(true)
        expect(typeof state.props.now).toBe("number")
        expect(state.props.currentUserId).toBe("admin")
    })
})

describe("the Obligations list's filter for what's due in seven days (LATER_CHANGES_PLAN.md §7.74)", () => {
    it("asks as Home's My work this week does, by the company's own days", async () => {
        for (const status of ["DUE_WEEK", "DUE_WEEK_OR_LATE"] as const) {
            expect(await open({ status }, 1)).toBe("shown")
            expect(state.counted.where).toEqual({ companyId: "c1", AND: [dueWeekObligations(status, new Date(state.props.now), resolveTimeZone(null, null))] })
        }
    })
})

describe("the Obligations list's Overdue filter (LATER_CHANGES_PLAN.md §7.73)", () => {
    it("asks for what's overdue by the clock the rows are marked by, within what the viewer sees", async () => {
        expect(await open({ status: "OVERDUE" }, 1)).toBe("shown")
        const now = new Date(state.props.now)
        expect(state.counted.where).toEqual({ companyId: "c1", AND: [{
            status: { in: ["PENDING", "IN_PROGRESS"] },
            OR: [{ extendedTo: null, deadline: { lt: now } }, { extendedTo: { lt: now } }],
        }] })
    })
})

describe("what a number on Home or in the month's report opened (LATER_CHANGES_PLAN.md §7.73, §7.74)", () => {
    it("is the overdue obligations due in the report's month, by the date that counts", async () => {
        expect(await open({ status: "OVERDUE", due: "2026-12-01..2026-12-31" }, 1)).toBe("shown")
        const month = periodRange("2026-12-01..2026-12-31", new Date(), resolveTimeZone(null, null))!
        expect(state.counted.where.AND).toHaveLength(2)
        expect(state.counted.where.AND).toContainEqual(countingWithin(month.gte, month.lt))
    })

    it("is what waits for their own decision, their own obligations left out", async () => {
        const admin = withGrants({ id: "admin", role: "ADMIN", companyId: "c1" })
        expect(await open({ status: "PENDING_CONFIRMATION", toDecide: "1" }, 1)).toBe("shown")
        expect(state.counted.where.AND).toContainEqual(obligationsToDecide(admin))
    })
})

describe("the Obligations list's order (LATER_CHANGES_PLAN.md §7.33, 33c-3)", () => {
    it("is the query's for a sort it can say, the id after, on the page asked for", async () => {
        expect(await open({ sortBy: "createdAt", sortOrder: "desc", page: "2" }, 25)).toBe("shown")
        expect(state.args.orderBy).toEqual([{ createdAt: "desc" }, { id: "asc" }])
        expect([state.args.skip, state.args.take]).toEqual([10, 10])
    })

    it("by deadline, goes by the date that counts: the page's rows fetched by their ids (§7.34, 34a-1)", async () => {
        expect(await open({ sortBy: "deadline", sortOrder: "desc" }, 1)).toBe("shown")
        expect(state.args.where).toEqual({ id: { in: ["r1"] } })
        expect(state.args.orderBy).toBeUndefined()
    })

    it("In progress first, the page's rows fetched by their ids", async () => {
        expect(await open({}, 1)).toBe("shown")
        expect(state.args.where).toEqual({ id: { in: ["r1"] } })
        expect(state.args.orderBy).toBeUndefined()
    })
})

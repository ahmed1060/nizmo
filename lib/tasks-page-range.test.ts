import { describe, it, expect, vi } from "vitest"
import { withGrants } from "@/lib/permissions/test-actors"
import { dueWeekTasks } from "@/lib/due-week"
import { resolveTimeZone } from "@/lib/timezone"
import { periodRange } from "@/lib/appraisal-period"
import { countingWithin } from "@/lib/deadline-extension"
import { seenAt } from "@/lib/permissions/home"
import { tasksToDecide } from "@/lib/to-decide"
import { tasksIn } from "@/lib/work-archive"

/**
 * The Tasks list on a page past its last, as when its last task is deleted
 * and the page is refreshed: it goes to the last page there is now, as the
 * Employee costs tab does (lib/costs-page-range.test.ts). Its pager is in
 * the list's footer, and an empty list shows only its empty state.
 *
 * It sends each task's client and location for the line under its title.
 */

const state = { count: 0, keys: null as any, rows: null as any, props: null as any }

vi.mock("next-auth", () => ({ getServerSession: async () => ({ user: withGrants({ id: "admin", role: "ADMIN", companyId: "c1" }) }) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`) } }))
vi.mock("@/app/(dashboard)/dashboard/tasks/TasksClient", () => ({ default: () => null }))
vi.mock("@/lib/prisma", () => ({
    prisma: {
        company: { findUnique: async () => null },
        systemSettings: { findUnique: async () => null },
        task: { findMany: async (args: any) => {
            if (!args.select?.title) {
                state.keys = args
                return Array.from({ length: state.count }, (_, i) => ({
                    id: `r${i + 1}`, status: "PENDING", updatedAt: new Date("2026-12-13"),
                    deadline: new Date("2026-12-14"), nestedUnderTaskId: null,
                }))
            }
            if (args.select?.place) state.rows = args
            return []
        }, count: async () => 0 },
    },
}))

async function open(query: Record<string, string>, count: number) {
    state.count = count
    state.keys = state.rows = null
    const { default: TasksPage } = await import("@/app/(dashboard)/dashboard/tasks/page")
    return TasksPage({ searchParams: Promise.resolve(query) }).then((el: any) => { state.props = el?.props; return "shown" }, (e: Error) => e.message)
}

describe("the Tasks list on a page that isn't there", () => {
    it("goes to the last page there is, with the same filters", async () => {
        // 12 tasks is two pages of ten.
        expect(await open({ page: "3", status: "PENDING", search: "gate" }, 12)).toBe("REDIRECT /dashboard/tasks?page=2&status=PENDING&search=gate")
    })

    it("goes to the first from a page that's no page at all", async () => {
        expect(await open({ page: "0" }, 12)).toBe("REDIRECT /dashboard/tasks?page=1")
        expect(await open({ page: "x" }, 12)).toBe("REDIRECT /dashboard/tasks?page=1")
    })

    it("stays on a page that's there, and on the first when there's nothing", async () => {
        expect(await open({ page: "2" }, 12)).toBe("shown")
        expect(await open({ page: "1" }, 0)).toBe("shown")
        expect(await open({}, 12)).toBe("shown")
    })
})

describe("what the Tasks list is sent", () => {
    it("has each task's client and location, and the time it's judged overdue by", async () => {
        expect(await open({}, 1)).toBe("shown")
        // Each client's name in Arabic too, for the page's language (PR 413).
        expect(state.rows.select.client).toEqual({ select: { name: true, nameAr: true } })
        expect(state.rows.select.place).toEqual({ select: { name: true, client: { select: { name: true, nameAr: true } } } })
        expect(typeof state.props.now).toBe("number")
    })
})

describe("the Tasks list's filter for what's due in seven days (LATER_CHANGES_PLAN.md §7.74)", () => {
    it("asks as Home's My work this week does, by the company's own days", async () => {
        for (const status of ["DUE_WEEK", "DUE_WEEK_OR_LATE"] as const) {
            expect(await open({ status }, 1)).toBe("shown")
            expect(state.keys.where).toEqual({ companyId: "c1", AND: [dueWeekTasks(status, new Date(state.props.now), resolveTimeZone(null, null))] })
        }
    })
})

describe("the Tasks list's Overdue filter (LATER_CHANGES_PLAN.md §7.73)", () => {
    it("asks for what's overdue by the clock the rows are marked by, within what the viewer sees", async () => {
        expect(await open({ status: "OVERDUE" }, 1)).toBe("shown")
        const now = new Date(state.props.now)
        expect(state.keys.where).toEqual({ companyId: "c1", AND: [{
            status: { in: ["PENDING", "IN_PROGRESS"] },
            OR: [{ extendedTo: null, deadline: { lt: now } }, { extendedTo: { lt: now } }],
        }] })
    })
})

describe("what a number on Home or in the month's report opened (LATER_CHANGES_PLAN.md §7.73, §7.74)", () => {
    it("is the overdue tasks due in the report's month, by the date that counts", async () => {
        expect(await open({ status: "OVERDUE", due: "2026-12-01..2026-12-31" }, 1)).toBe("shown")
        const month = periodRange("2026-12-01..2026-12-31", new Date(), resolveTimeZone(null, null))!
        expect(state.keys.where.AND).toHaveLength(2)
        expect(state.keys.where.AND).toContainEqual(countingWithin(month.gte, month.lt))
        // No period at all, as an address typed wrong.
        expect(await open({ due: "soon" }, 1)).toBe("shown")
        expect(state.keys.where).toEqual({ companyId: "c1", AND: [tasksIn(false)] })
    })

    it("is every task, the archive's with the list's, as the Super Admin's Total tasks counts them", async () => {
        expect(await open({ archive: "all" }, 1)).toBe("shown")
        expect(state.keys.where).toEqual({ companyId: "c1" })
        expect(await open({ archive: "1" }, 1)).toBe("shown")
        expect(state.keys.where).toEqual({ companyId: "c1", AND: [tasksIn(true)] })
    })

    it("is what waits for their own decision, their own tasks left out", async () => {
        const admin = withGrants({ id: "admin", role: "ADMIN", companyId: "c1" })
        expect(await open({ status: "PENDING_CONFIRMATION", toDecide: "1" }, 1)).toBe("shown")
        expect(state.keys.where.AND).toContainEqual(tasksToDecide(admin))
        expect(await open({ view: "team", toDecide: "1" }, 1)).toBe("shown")
        expect(state.keys.where.AND).toContainEqual(tasksToDecide(seenAt(admin, "TEAM"), admin))
    })
})

describe("the Tasks list's order (LATER_CHANGES_PLAN.md §7.33, 33c-3)", () => {
    it("is the query's for a sort it can say, the id after, on the page asked for", async () => {
        expect(await open({ sortBy: "createdAt", sortOrder: "desc", page: "2" }, 25)).toBe("shown")
        expect(state.keys.orderBy).toEqual([{ createdAt: "desc" }, { id: "asc" }])
        expect(state.rows.where.AND[1]).toEqual({ id: { in: Array.from({ length: 10 }, (_, i) => `r${i + 11}`) } })
    })

    it("by deadline, goes by the date that counts: the page's rows fetched by their ids (§7.34, 34a-2)", async () => {
        expect(await open({ sortBy: "deadline", sortOrder: "desc" }, 1)).toBe("shown")
        expect(state.rows.where.AND).toEqual([{ companyId: "c1", AND: [tasksIn(false)] }, { id: { in: ["r1"] } }])
        expect(state.rows.orderBy).toBeUndefined()
    })

    it("In progress first, the page's rows fetched by their ids", async () => {
        expect(await open({}, 1)).toBe("shown")
        expect(state.rows.where.AND).toEqual([{ companyId: "c1", AND: [tasksIn(false)] }, { id: { in: ["r1"] } }])
        expect(state.rows.orderBy).toBeUndefined()
    })
})

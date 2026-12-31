import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { activeFirst, listSortOf, orderByOf, pageInOrder, LIST_SORTS } from "./list-sort"

/**
 * Tasks' and Obligations' sort, across the whole list by the server
 * (LATER_CHANGES_PLAN.md §7.33, 33c-3; DESIGN.md, the lists' sort): the
 * order asked for in the address, In progress first by each row's status and
 * last change, the others in the query, the id after so pages never overlap.
 */

const at = (iso: string) => new Date(iso)

describe("the order asked for", () => {
    it("is one of the five the select offers, or In progress first", () => {
        expect(Object.keys(LIST_SORTS)).toEqual(["smart_asc", "deadline_asc", "deadline_desc", "createdAt_desc", "createdAt_asc"])
        expect(listSortOf("deadline", "desc")).toBe("deadline_desc")
        expect(listSortOf("createdAt", "asc")).toBe("createdAt_asc")
        expect(listSortOf(null, null)).toBe("smart_asc")
        expect(listSortOf("title", "asc")).toBe("smart_asc")
        expect(listSortOf("deadline", "sideways")).toBe("smart_asc")
    })

    it("is said in the query for all but In progress first, with the id after", () => {
        expect(orderByOf("deadline_asc")).toEqual([{ deadline: "asc" }, { id: "asc" }])
        expect(orderByOf("deadline_desc")).toEqual([{ deadline: "desc" }, { id: "asc" }])
        expect(orderByOf("createdAt_desc")).toEqual([{ createdAt: "desc" }, { id: "asc" }])
    })
})

describe("In progress first", () => {
    it("orders by status's place, then the latest change, then the id; a status not listed last", () => {
        const rows = [
            { id: "done", status: "COMPLETED", updatedAt: at("2026-12-03T10:00:00Z") },
            { id: "odd", status: "SOMETHING_ELSE", updatedAt: at("2026-12-03T11:00:00Z") },
            { id: "b", status: "IN_PROGRESS", updatedAt: at("2026-12-01T10:00:00Z") },
            { id: "a", status: "IN_PROGRESS", updatedAt: at("2026-12-01T10:00:00Z") },
            { id: "newer", status: "IN_PROGRESS", updatedAt: at("2026-12-02T10:00:00Z") },
            { id: "handed", status: "PENDING_CONFIRMATION", updatedAt: at("2026-12-03T09:00:00Z") },
            { id: "waiting", status: "PENDING", updatedAt: at("2026-12-03T09:00:00Z") },
        ]
        expect(activeFirst(rows).map(r => r.id)).toEqual(["newer", "a", "b", "handed", "waiting", "done", "odd"])
    })

    it("pages across the whole list, fetching the page's rows by id in that order", async () => {
        const keys = Array.from({ length: 12 }, (_, i) => ({ id: `r${String(i).padStart(2, "0")}`, status: i % 2 ? "PENDING" : "IN_PROGRESS", updatedAt: at(`2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z`) }))
        const byIds = vi.fn(async (ids: string[]) => [...ids].reverse().map(id => ({ id })))
        const ordered = vi.fn(async () => [])
        const second = await pageInOrder("smart_asc", 10, 10, { keys: async () => keys, byIds, ordered })
        expect(ordered).not.toHaveBeenCalled()
        // The in-progress ones, latest first (r10 r08 … r00), then the waiting ones (r11 r09 … r01): the second page is r03 and r01.
        expect(second.map(r => r.id)).toEqual(["r03", "r01"])
        expect(byIds).toHaveBeenCalledWith(["r03", "r01"])
        expect((await pageInOrder("smart_asc", 0, 10, { keys: async () => keys, byIds, ordered })).map(r => r.id))
            .toEqual(["r10", "r08", "r06", "r04", "r02", "r00", "r11", "r09", "r07", "r05"])
    })

    it("past the last, asks for no rows", async () => {
        const byIds = vi.fn(async () => [])
        expect(await pageInOrder("smart_asc", 20, 10, { keys: async () => [{ id: "x", status: "PENDING", updatedAt: at("2026-12-01T00:00:00Z") }], byIds, ordered: async () => [] })).toEqual([])
        expect(byIds).not.toHaveBeenCalled()
    })

    it("the others are the query's own order", async () => {
        const ordered = vi.fn(async () => [{ id: "q" }])
        const keys = vi.fn(async () => [])
        expect(await pageInOrder("deadline_desc", 0, 10, { keys, byIds: async () => [], ordered })).toEqual([{ id: "q" }])
        expect(ordered).toHaveBeenCalledWith([{ deadline: "desc" }, { id: "asc" }])
        expect(keys).not.toHaveBeenCalled()
    })

    it("the deadline sorts go by the date that counts, its extension once extended, across the whole list (review on PR 477)", async () => {
        const d = (s: string) => new Date(s)
        // "late" was due first but is extended past the others; "tie" and "a-tie" fall due together.
        const due = [
            { id: "late", deadline: d("2026-12-01T09:00:00Z"), extendedTo: d("2026-12-20T09:00:00Z") },
            { id: "soon", deadline: d("2026-12-05T09:00:00Z"), extendedTo: null },
            { id: "tie", deadline: d("2026-12-10T09:00:00Z") },
            { id: "a-tie", deadline: d("2026-12-03T09:00:00Z"), extendedTo: d("2026-12-10T09:00:00Z") },
        ]
        const ordered = vi.fn(async () => [])
        const byIds = vi.fn(async (ids: string[]) => [...ids].reverse().map(id => ({ id })))
        const read = { keys: async () => [], byIds, ordered, dueKeys: async () => due }
        expect((await pageInOrder("deadline_asc", 0, 10, read)).map(r => r.id)).toEqual(["soon", "a-tie", "tie", "late"])
        expect((await pageInOrder("deadline_desc", 0, 10, read)).map(r => r.id)).toEqual(["late", "a-tie", "tie", "soon"])
        // Paged after ordering, not before.
        expect((await pageInOrder("deadline_asc", 1, 2, read)).map(r => r.id)).toEqual(["a-tie", "tie"])
        expect(ordered).not.toHaveBeenCalled()
        // Newest and oldest are still the query's own.
        await pageInOrder("createdAt_desc", 0, 10, read)
        expect(ordered).toHaveBeenCalledWith([{ createdAt: "desc" }, { id: "asc" }])
    })

    it("the Obligations list passes each row's extension for its deadline sorts", () => {
        const page = readFileSync("app/(dashboard)/dashboard/obligations/page.tsx", "utf8")
        expect(page).toContain("dueKeys: () => prisma.obligation.findMany({ where: whereClause, select: { id: true, deadline: true, extendedTo: true } }),")
    })
})

describe("the lists", () => {
    const LISTS = ["app/(dashboard)/dashboard/obligations", "app/(dashboard)/dashboard/tasks"]
    const client = (dir: string) => readFileSync(`${dir}/${dir.endsWith("tasks") ? "TasksClient" : "ObligationsClient"}.tsx`, "utf8")

    it("show the rows in the order the server sent, with no sort of their own", () => {
        for (const dir of LISTS) {
            const code = client(dir)
            expect(code, dir).not.toMatch(/\]\.sort\(/)
            expect(code, dir).toContain("listSortOf(picked.get('sortBy'), picked.get('sortOrder'), archive)")
        }
    })

    it("go to the first page when another sort is picked", () => {
        for (const dir of LISTS) expect(client(dir), dir).toContain("go({ sortBy: by, sortOrder: order })")
    })

    it("are each read in that order by their page", () => {
        for (const dir of LISTS) {
            const page = readFileSync(`${dir}/page.tsx`, "utf8")
            expect(page, dir).toContain("const sort = listSortOf((searchParams as any).sortBy, (searchParams as any).sortOrder, archive)")
            expect(page, dir).toContain(dir.endsWith("tasks") ? "nestedTaskPageKeys(ordered, skip, limit)" : "pageInOrder")
        }
    })
})

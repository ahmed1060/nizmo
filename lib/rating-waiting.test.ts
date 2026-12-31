import { describe, it, expect, vi, beforeEach } from "vitest"
import { OBLIGATIONS_AWAITING_RATING, TASKS_AWAITING_RATING } from "./completed-work"
import { withGrants } from "./permissions/test-actors"

/**
 * What Home's "waiting for your rating" reads (LATER_CHANGES_PLAN.md §7.6):
 * only the person's company's work awaiting its rating, not work they're on,
 * and nothing at all for someone who may not rate.
 */

const asked = vi.hoisted(() => [] as { table: string; where: Record<string, unknown> }[])
const rows = vi.hoisted(() => ({ task: [] as unknown[], obligation: [] as unknown[] }))
vi.mock("@/lib/prisma", () => {
    const findMany = (table: "task" | "obligation") => async ({ where }: { where: Record<string, unknown> }) => { asked.push({ table, where }); return rows[table] }
    return { prisma: { task: { findMany: findMany("task") }, obligation: { findMany: findMany("obligation") } } }
})

const { RatingService } = await import("./services/rating.service")
beforeEach(() => { asked.length = 0; rows.task = []; rows.obligation = [] })

describe("waiting for someone's rating", () => {
    it("reads only their company's work awaiting its rating, and not work they're on", async () => {
        await RatingService.waitingFor(withGrants({ id: "a1", role: "ADMIN", companyId: "c1" }))
        expect(asked.map(a => a.table)).toEqual(["task", "obligation"])
        const [task, obligation] = asked.map(a => a.where)
        // Nor a task they were moved off, as they're rated on it with the rest.
        expect(task).toEqual({ ...TASKS_AWAITING_RATING, companyId: "c1", assignees: { none: { id: "a1" } }, formerAssignees: { none: { id: "a1" } } })
        expect(obligation).toEqual({ ...OBLIGATIONS_AWAITING_RATING, companyId: "c1", assignees: { none: { id: "a1" } } })
    })

    it("has waited since the first was handed in, where every one says when (§7.73)", async () => {
        const admin = withGrants({ id: "a1", role: "ADMIN", companyId: "c1" })
        const at = (day: string | null) => ({ companyId: "c1", handedInAt: day && new Date(day), assignees: [{ id: "e1", teamLeaderId: null }], formerAssignees: [] })
        rows.task = [at("2026-12-20"), at("2026-12-17"), at("2026-12-22")]
        expect(await RatingService.longestWaiting(admin, "TASK")).toEqual(new Date("2026-12-17"))
        rows.task.push(at(null))
        expect(await RatingService.longestWaiting(admin, "TASK")).toBeNull()
        expect(await RatingService.longestWaiting(admin, "OBLIGATION")).toBeNull()
    })

    it("reads nothing for someone who may not rate", async () => {
        expect(await RatingService.waitingFor(withGrants({ id: "e1", role: "EMPLOYEE", companyId: "c1" }))).toEqual({ tasks: 0, obligations: 0 })
        expect(asked).toEqual([])
    })
})

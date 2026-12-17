import { describe, it, expect, vi, beforeEach } from "vitest"
import { withGrants } from "./permissions/test-actors"

/**
 * What Home's "waiting for your rating" reads (LATER_CHANGES_PLAN.md §7.6):
 * only the person's company's work awaiting its rating, not work they're on,
 * and nothing at all for someone who may not rate.
 */

const asked = vi.hoisted(() => [] as { table: string; where: Record<string, unknown> }[])
vi.mock("@/lib/prisma", () => {
    const findMany = (table: string) => async ({ where }: { where: Record<string, unknown> }) => { asked.push({ table, where }); return [] }
    return { prisma: { task: { findMany: findMany("task") }, obligation: { findMany: findMany("obligation") } } }
})

const { RatingService } = await import("./services/rating.service")
beforeEach(() => { asked.length = 0 })

describe("waiting for someone's rating", () => {
    it("reads only their company's work awaiting its rating, and not work they're on", async () => {
        await RatingService.waitingFor(withGrants({ id: "a1", role: "ADMIN", companyId: "c1" }))
        expect(asked.map(a => a.table)).toEqual(["task", "obligation"])
        const [task, obligation] = asked.map(a => a.where)
        // Nor a task they were moved off, as they're rated on it with the rest.
        expect(task).toEqual({ status: "AWAITING_RATING", companyId: "c1", assignees: { none: { id: "a1" } }, formerAssignees: { none: { id: "a1" } } })
        expect(obligation).toEqual({ status: "AWAITING_RATING", companyId: "c1", assignees: { none: { id: "a1" } } })
    })

    it("reads nothing for someone who may not rate", async () => {
        expect(await RatingService.waitingFor(withGrants({ id: "e1", role: "EMPLOYEE", companyId: "c1" }))).toEqual({ tasks: 0, obligations: 0 })
        expect(asked).toEqual([])
    })
})

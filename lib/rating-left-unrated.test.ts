import { beforeEach, describe, expect, it, vi } from "vitest"
import { withGrants } from "./permissions/test-actors"

/**
 * Work completed without a rating while its company let it, once the company
 * asks for ratings again (UI_PLAN.md §4.9): its page offers whoever may rate
 * it the rating, and rating it completes it for the month it was finished in.
 */

const FINISHED_ON = new Date("2026-11-20T10:00:00Z")
const state = vi.hoisted(() => ({ work: {} as Record<string, unknown>, saved: [] as { of: string; args: any }[] }))
vi.mock("@/lib/prisma", () => {
    const save = (of: string) => async (args: unknown) => { state.saved.push({ of, args }); return {} }
    const table = (of: string) => ({ findUnique: async () => state.work, update: save(`${of}.update`) })
    const db = {
        $executeRaw: async () => 1,
        task: table("task"), obligation: table("obligation"), user: { update: save("user.update") },
        workRating: { createMany: save("workRating.createMany"), findMany: async () => [] },
        ratingLater: { deleteMany: save("ratingLater.deleteMany") }, notification: { createMany: save("notification.createMany") },
    }
    return { prisma: { ...db, $transaction: async (run: (tx: unknown) => unknown) => run(db) } }
})
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {} } }))

const { RatingService } = await import("./services/rating.service")
const admin = withGrants({ id: "a1", role: "ADMIN", companyId: "c1" })
const employee = withGrants({ id: "e1", role: "EMPLOYEE", companyId: "c1" })
const optional = (on: boolean) => ({ ratingDetailsShown: true, taskRatingOptional: on, obligationRatingOptional: on })

beforeEach(() => {
    state.saved = []
    state.work = {
        companyId: "c1", status: "COMPLETED", title: "File the return", completedUnratedAt: FINISHED_ON,
        assignees: [{ id: "e1", teamLeaderId: null }], formerAssignees: [], company: optional(false),
    }
})

describe.each(["TASK", "OBLIGATION"] as const)("a completed %s left unrated", kind => {
    it("is offered for rating to whoever may rate it, as one that awaits its rating, and to nobody else", async () => {
        expect(await RatingService.pageFor(kind, "w1", admin)).toEqual({ mayRate: true, ratings: [] })
        expect(await RatingService.pageFor(kind, "w1", employee)).toEqual({ mayRate: false, ratings: [] })
    })

    it("says it isn't rated yet where the company lets work complete without a rating", async () => {
        state.work.company = optional(true)
        expect(await RatingService.pageFor(kind, "w1", admin)).toEqual({ mayRate: true, unrated: true, ownUnrated: false, ratings: [] })
    })

    it("is completed by its rating, for the month it was finished in", async () => {
        await RatingService.rate(kind, "w1", { user: admin } as never, [{ userId: "e1", points: 8, tags: [], note: null }])
        const sent = (of: string) => state.saved.find(s => s.of === of)!.args.data
        expect(sent("workRating.createMany")).toMatchObject([{ userId: "e1", points: 8, workCompletedAt: FINISHED_ON }])
        expect(sent(kind === "TASK" ? "task.update" : "obligation.update")).toMatchObject({ status: "COMPLETED", completedUnratedAt: null })
    })
})

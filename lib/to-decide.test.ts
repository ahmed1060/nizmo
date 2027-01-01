import { describe, it, expect } from "vitest"
import { OBLIGATIONS_AWAITING_RATING, TASKS_AWAITING_RATING } from "./completed-work"
import { encodeGrants } from "./permissions/grants"
import { seenAt } from "./permissions/home"
import { obligationsToApprove, obligationsToDecide, obligationsToRate, tasksToDecide, tasksToRate, tasksToReview } from "./to-decide"

/**
 * What waits for someone's own decision (LATER_CHANGES_PLAN.md §7.74): Home's
 * numbers count by it, and the lists they open show by it. A procedures
 * manager's Task reviews said 16 and opened 17, their own among them.
 */

const holding = (grants: Record<string, string>) => ({ id: "u1", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants(grants as any) })
const me = { some: { id: "u1" } }
const theirs = { NOT: { OR: [{ assignees: me }, { formerAssignees: me }] } }
const NOTHING = { id: { in: [] } }

describe("work handed in", () => {
    it("is everyone's but their own, for whoever decides the company's", () => {
        const viewer = holding({ "tasks.review": "COMPANY", "obligations.approve": "COMPANY" })
        expect(tasksToReview(viewer)).toEqual({ status: "PENDING_CONFIRMATION", AND: [theirs] })
        expect(obligationsToApprove(viewer)).toEqual({ status: "PENDING_CONFIRMATION", AND: [{ NOT: { assignees: me } }] })
        // Counted for their team alone, their own still isn't theirs to decide.
        expect(JSON.stringify(tasksToReview(seenAt(viewer, "TEAM"), viewer))).toContain(JSON.stringify(theirs))
    })

    it("is the team's for whoever decides a team's, and none for anyone else", () => {
        const leader = holding({ "tasks.review": "TEAM", "obligations.approve": "TEAM" })
        expect(tasksToReview(leader)).toEqual({ status: "PENDING_CONFIRMATION", AND: [{ assignees: { some: { OR: [{ teamLeaderId: "u1" }, { id: "u1" }] } } }] })
        expect(JSON.stringify(obligationsToApprove(leader))).toContain('"teamLeaderId":"u1"')
        expect(tasksToReview(holding({}))).toBeNull()
        expect(obligationsToApprove(holding({}))).toBeNull()
    })
})

describe("work to rate", () => {
    it("is what the lists have as Awaiting rating, never with them on it, and for a team with nobody from outside it", () => {
        const all = { none: { id: "u1" } }
        const team = { ...all, every: { teamLeaderId: "u1" } }
        const someone = [{ assignees: { some: {} } }, { formerAssignees: { some: {} } }]
        expect(tasksToRate(holding({ "tasks.rate": "COMPANY" }))).toEqual({ AND: [TASKS_AWAITING_RATING], assignees: all, formerAssignees: all, OR: someone })
        expect(tasksToRate(holding({ "tasks.rate": "TEAM" }))).toEqual({ AND: [TASKS_AWAITING_RATING], assignees: team, formerAssignees: team, OR: someone })
        expect(obligationsToRate(holding({ "obligations.rate": "TEAM" }))).toEqual({ ...OBLIGATIONS_AWAITING_RATING, assignees: { ...team, some: {} } })
        expect(tasksToRate(holding({}))).toBeNull()
    })
})

describe("the lists' filter", () => {
    it("is either of the two they decide, and nothing for someone who decides neither", () => {
        const both = holding({ "tasks.review": "COMPANY", "tasks.rate": "COMPANY", "obligations.approve": "COMPANY" })
        expect(tasksToDecide(both)).toEqual({ OR: [tasksToReview(both), tasksToRate(both)] })
        expect(obligationsToDecide(both)).toEqual({ OR: [obligationsToApprove(both)] })
        expect(tasksToDecide(holding({}))).toEqual(NOTHING)
        expect(obligationsToDecide(holding({}))).toEqual(NOTHING)
    })
})

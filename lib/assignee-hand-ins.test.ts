import { describe, expect, it } from "vitest"
import { countsAsHandIn, latestHandIns, reassignedHandIns, recordAssigneeHandIn, reopenAssigneeHandIns, requestAssigneeHandIns, resubmissionCandidates } from "./assignee-hand-ins"

describe("individual hand-ins", () => {
    const people = ["omar", "mariam", "ahmed"]
    const now = new Date("2026-12-12T14:00:00Z")

    it("waits for the last assigned person and ignores retries", () => {
        const first = recordAssigneeHandIn(null, people, "omar", now)!
        expect(first.complete).toBe(false)
        expect(recordAssigneeHandIn(first.history, people, "omar", now)).toBeNull()
        expect(recordAssigneeHandIn(first.history, people, "someone-else", now)).toBeNull()
        const second = recordAssigneeHandIn(first.history, people, "mariam", now)!
        expect(second.complete).toBe(false)
        expect(recordAssigneeHandIn(second.history, people, "ahmed", now)?.complete).toBe(true)
    })

    it("carries an older review without making up a time, and offers only new people during a round", () => {
        const reopened = reopenAssigneeHandIns(null, people, ["omar"], false)
        const latest = latestHandIns(reopened)
        expect(latest.get("mariam")).toMatchObject({ carried: true, submittedAt: null })
        const assignees = people.map(id => ({ id }))
        expect(resubmissionCandidates({ status: "IN_PROGRESS", assignees, assigneeHandIns: reopened })).toEqual(["mariam", "ahmed"])
        expect(resubmissionCandidates({ status: "IN_PROGRESS", assignees, assigneeHandIns: null })).toEqual([])
    })

    it("reopens for a replacement and finalizes if the only outstanding assignee is removed", () => {
        const history = people.map(assigneeId => ({ assigneeId, submittedAt: now.toISOString() }))
        const replacement = reassignedHandIns(history, people, ["mariam", "ahmed", "nour"], "PENDING_CONFIRMATION", now)!
        expect(replacement.status).toBe("IN_PROGRESS")
        expect(countsAsHandIn(latestHandIns(replacement.assigneeHandIns).get("nour"))).toBe(false)
        expect(countsAsHandIn(latestHandIns(replacement.assigneeHandIns).get("omar"))).toBe(false)
        expect(replacement.assigneeHandIns.slice(0, 3)).toEqual(history)
        expect(reassignedHandIns(replacement.assigneeHandIns, ["mariam", "ahmed", "nour"], ["mariam", "ahmed"], "IN_PROGRESS", now)).toMatchObject({
            status: "PENDING_CONFIRMATION", handedInAt: now,
        })
    })

    it("keeps earlier hand-ins and only resets the requested people", () => {
        const history = people.map(assigneeId => ({ assigneeId, submittedAt: now.toISOString() }))
        const reopened = requestAssigneeHandIns(history, ["omar"])
        const then = new Date("2026-12-13T14:00:00Z")
        const expanded = requestAssigneeHandIns(reopened, ["mariam"])
        expect(expanded.slice(0, 3)).toEqual(history)
        expect(latestHandIns(expanded).get("ahmed")?.submittedAt).toBe(now.toISOString())
        const next = recordAssigneeHandIn(expanded, people, "omar", then)!
        expect(next.complete).toBe(false)
        expect(recordAssigneeHandIn(next.history, people, "mariam", then)?.complete).toBe(true)
    })
})

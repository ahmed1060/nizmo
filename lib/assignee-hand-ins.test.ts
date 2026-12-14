import { describe, expect, it } from "vitest"
import { countsAsHandIn, latestHandIns, reassignedHandIns, recordAssigneeHandIn, reopenAssigneeHandIns, requestAssigneeHandIns, resubmissionCandidates, transferHandIn } from "./assignee-hand-ins"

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

    describe("handing a task over", () => {
        const assignees = people.map(id => ({ id }))
        const deadline = new Date("2026-12-13T14:00:00Z")

        it("records only that person's hand-in, and the task waits for the others", () => {
            const left = transferHandIn({ status: "IN_PROGRESS", deadline, assignees, assigneeHandIns: null }, "omar", now, "Omar Adel")
            expect(left.status).toBeUndefined()
            expect(left.handedInAt).toBeUndefined()
            const latest = latestHandIns(left.assigneeHandIns)
            expect(countsAsHandIn(latest.get("omar"))).toBe(true)
            expect(countsAsHandIn(latest.get("mariam"))).toBe(false)
            expect(latest.get("omar")).toMatchObject({ assigneeName: "Omar Adel" })
        })

        it("starts a task not yet started, and marks a late hand-over late", () => {
            const late = new Date("2026-12-14T14:00:00Z")
            const left = transferHandIn({ status: "PENDING", deadline, assignees, assigneeHandIns: null }, "omar", late)
            expect(left.status).toBe("IN_PROGRESS")
            expect(latestHandIns(left.assigneeHandIns).get("omar")).toMatchObject({ late: true })
        })

        it("goes to Pending confirmation when it was the last hand-in waited for", () => {
            const history = [{ assigneeId: "mariam", submittedAt: now.toISOString() }, { assigneeId: "ahmed", submittedAt: now.toISOString() }]
            const left = transferHandIn({ status: "IN_PROGRESS", deadline, assignees, assigneeHandIns: history }, "omar", now)
            expect(left).toMatchObject({ status: "PENDING_CONFIRMATION", handedInAt: now })
        })

        it("changes nothing when that person has already handed in", () => {
            const history = [{ assigneeId: "omar", submittedAt: now.toISOString() }]
            expect(transferHandIn({ status: "IN_PROGRESS", deadline, assignees, assigneeHandIns: history }, "omar", now)).toEqual({})
        })

        it("hands the whole task in when someone who isn't on it hands it over, as before", () => {
            expect(transferHandIn({ status: "IN_PROGRESS", deadline, assignees, assigneeHandIns: null }, "manager", now))
                .toEqual({ status: "PENDING_CONFIRMATION", handedInAt: now })
        })

        it("doesn't wait for someone whose account was deleted", () => {
            const left = transferHandIn({
                status: "IN_PROGRESS", deadline, assigneeHandIns: null,
                assignees: [{ id: "omar" }, { id: "mariam", status: "DELETED" }],
            }, "omar", now)
            expect(left).toMatchObject({ status: "PENDING_CONFIRMATION", handedInAt: now })
        })
    })
})

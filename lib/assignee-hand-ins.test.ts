import { describe, expect, it } from "vitest"
import { latestHandIns, recordAssigneeHandIn, requestAssigneeHandIns } from "./assignee-hand-ins"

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

    it("keeps earlier hand-ins and only resets the requested people", () => {
        const history = people.map(assigneeId => ({ assigneeId, submittedAt: now.toISOString() }))
        const reopened = requestAssigneeHandIns(history, ["omar"])
        const then = new Date("2026-12-13T14:00:00Z")
        const expanded = requestAssigneeHandIns(reopened, ["mariam"])
        expect(expanded.slice(0, 3)).toEqual(history)
        expect(latestHandIns(expanded).get("ahmed")).toBe(now.toISOString())
        const next = recordAssigneeHandIn(expanded, people, "omar", then)!
        expect(next.complete).toBe(false)
        expect(recordAssigneeHandIn(next.history, people, "mariam", then)?.complete).toBe(true)
    })
})

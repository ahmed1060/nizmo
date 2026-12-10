import { describe, expect, it } from "vitest"
import { reopenDeadlineMode } from "./work-reopen"

describe("the effective deadline for Return to In progress", () => {
    const deadline = new Date("2026-12-02T09:00:00Z")
    const extendedTo = new Date("2026-12-04T09:00:00Z")

    it("keeps an extension still in force, then blocks unfinished work at its exact deadline", () => {
        const item = { status: "PENDING_CONFIRMATION", deadline, extendedTo }
        expect(reopenDeadlineMode(item, extendedTo.getTime() - 1)).toBe("keep")
        expect(reopenDeadlineMode(item, extendedTo.getTime())).toBe("blocked")
    })

    it.each(["COMPLETED", "AWAITING_RATING"])("requires a new deadline for %s as soon as its deadline arrives", status => {
        const item = { status, deadline }
        expect(reopenDeadlineMode(item, deadline.getTime() - 1)).toBe("keep")
        expect(reopenDeadlineMode(item, deadline.getTime())).toBe("extend")
    })

    it("names the work in quotes in the English notice, as the other task notices do", async () => {
        const { en } = await import("./translations/en")
        expect(en.notice_work_sent_back.startsWith('"{title}"')).toBe(true)
    })
})

import { describe, expect, it } from "vitest"
import { reopenDeadlineMode, reopenedWorkNotice } from "./work-reopen"

describe("the effective deadline for Return to In progress", () => {
    const deadline = new Date("2026-12-02T09:00:00Z")
    const extendedTo = new Date("2026-12-04T09:00:00Z")

    it("keeps an extension still in force, then requires a new deadline at its exact deadline", () => {
        const item = { status: "PENDING_CONFIRMATION", deadline, extendedTo }
        expect(reopenDeadlineMode(item, extendedTo.getTime() - 1)).toBe("keep")
        expect(reopenDeadlineMode(item, extendedTo.getTime())).toBe("extend")
    })

    it.each(["COMPLETED", "AWAITING_RATING"])("requires a new deadline for %s as soon as its deadline arrives", status => {
        const item = { status, deadline }
        expect(reopenDeadlineMode(item, deadline.getTime() - 1)).toBe("keep")
        expect(reopenDeadlineMode(item, deadline.getTime())).toBe("extend")
    })

    it.each(["APPROVED", "REJECTED"])("blocks overdue returns from %s", status => {
        expect(reopenDeadlineMode({ status, deadline }, deadline.getTime())).toBe("blocked")
    })

    it("uses the resulting deadline in the company's time zone in submission notices", () => {
        const item = { status: "PENDING_CONFIRMATION", deadline, extendedTo, title: "Report" }
        const reason = "Add the totals"
        const newDeadline = new Date("2026-12-05T22:15:00Z")
        expect(reopenedWorkNotice(item, reason, null, "Africa/Cairo")).toEqual({
            key: "notice_submission_sent_back",
            params: { title: item.title, reason, date: { date: "2026-12-04T00:00:00.000Z" }, time: { time: "11:00" } },
        })
        expect(reopenedWorkNotice(item, reason, newDeadline, "Africa/Cairo").params).toMatchObject({
            date: { date: "2026-12-06T00:00:00.000Z" }, time: { time: "00:15" },
        })
    })

    it("names the work in quotes in the English notice, as the other task notices do", async () => {
        const { en } = await import("./translations/en")
        expect(en.notice_work_sent_back.startsWith('"{title}"')).toBe(true)
    })
})

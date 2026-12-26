import { describe, it, expect } from "vitest"
import { countingDeadline, mayExtend, extendedDeadline, extendDaysOf, isOverdue, overdueWork, EXTEND_DAYS_MAX } from "./deadline-extension"

/**
 * Extending a deadline (LATER_CHANGES_PLAN.md §7.34, 34a-1): the date that
 * counts, when it may be extended, and the new date, counted in whole days on
 * the company's clock from today at the deadline's own time of day.
 */

const CAIRO = "Africa/Cairo"

describe("the deadline that counts", () => {
    it("is the extension once there is one, else the deadline", () => {
        const deadline = new Date("2026-11-30T10:00:00Z")
        expect(countingDeadline({ deadline, extendedTo: null }).toISOString()).toBe(deadline.toISOString())
        expect(countingDeadline({ deadline, extendedTo: new Date("2026-12-05T10:00:00Z") }).toISOString()).toBe("2026-12-05T10:00:00.000Z")
        expect(countingDeadline({ deadline: deadline.toISOString(), extendedTo: "2026-12-05T10:00:00Z" }).toISOString()).toBe("2026-12-05T10:00:00.000Z")
    })
})

describe("when it may be extended", () => {
    const now = new Date("2026-12-04T12:00:00Z")
    it("only once the date that counts has passed, Pending or In progress", () => {
        const past = new Date("2026-12-03T10:00:00Z")
        expect(mayExtend({ deadline: past, extendedTo: null, status: "PENDING" }, now)).toBe(true)
        expect(mayExtend({ deadline: past, extendedTo: null, status: "IN_PROGRESS" }, now)).toBe(true)
        for (const status of ["PENDING_CONFIRMATION", "APPROVED", "AWAITING_RATING", "COMPLETED", "REJECTED", "ARCHIVED"])
            expect(mayExtend({ deadline: past, extendedTo: null, status }, now), status).toBe(false)
        expect(mayExtend({ deadline: new Date("2026-12-05T10:00:00Z"), extendedTo: null, status: "PENDING" }, now)).toBe(false)
    })
    it("again, once its extension has passed too", () => {
        const past = new Date("2026-11-30T10:00:00Z")
        expect(mayExtend({ deadline: past, extendedTo: new Date("2026-12-06T10:00:00Z"), status: "IN_PROGRESS" }, now)).toBe(false)
        expect(mayExtend({ deadline: past, extendedTo: new Date("2026-12-04T11:00:00Z"), status: "IN_PROGRESS" }, now)).toBe(true)
    })
})

describe("overdue (LATER_CHANGES_PLAN.md §7.73)", () => {
    const now = new Date("2026-12-24T12:00:00Z")
    const past = new Date("2026-12-23T10:00:00Z"), ahead = new Date("2026-12-25T10:00:00Z")

    it("is past the date that counts and still being worked on, not handed in or decided", () => {
        for (const status of ["PENDING", "IN_PROGRESS"]) expect(isOverdue({ deadline: past, status }, now.getTime()), status).toBe(true)
        for (const status of ["PENDING_CONFIRMATION", "APPROVED", "AWAITING_RATING", "COMPLETED", "REJECTED", "ARCHIVED"])
            expect(isOverdue({ deadline: past, status }, now.getTime()), status).toBe(false)
        expect(isOverdue({ deadline: ahead, status: "PENDING" }, now.getTime())).toBe(false)
        // Due this very moment, it isn't late yet.
        expect(isOverdue({ deadline: now, status: "PENDING" }, now.getTime())).toBe(false)
    })
    it("goes by the extension once there is one", () => {
        expect(isOverdue({ deadline: past, extendedTo: ahead, status: "IN_PROGRESS" }, now.getTime())).toBe(false)
        expect(isOverdue({ deadline: new Date("2026-12-01T10:00:00Z"), extendedTo: past, status: "IN_PROGRESS" }, now.getTime())).toBe(true)
    })
    it("is the same question of a query", () => {
        expect(overdueWork(now)).toEqual({
            status: { in: ["PENDING", "IN_PROGRESS"] },
            OR: [{ extendedTo: null, deadline: { lt: now } }, { extendedTo: { lt: now } }],
        })
    })
})

describe("the new date", () => {
    it("is today at the deadline's time of day, on the company's clock, plus the days", () => {
        // 30 Nov at 21:00 in Cairo (UTC+2); now 4 Dec 12:00 UTC: 4 Dec 21:00 Cairo + 3 days.
        const deadline = new Date("2026-11-30T19:00:00Z")
        expect(extendedDeadline({ deadline, extendedTo: null }, 3, CAIRO, new Date("2026-12-04T12:00:00Z")).toISOString()).toBe("2026-12-07T19:00:00.000Z")
    })
    it("counts from today on the company's clock, not UTC's", () => {
        // 1:30 on 5 Dec in Cairo is still 4 Dec in UTC; today there is 5 Dec.
        const deadline = new Date("2026-12-01T08:00:00Z")
        expect(extendedDeadline({ deadline, extendedTo: null }, 1, CAIRO, new Date("2026-12-04T23:30:00Z")).toISOString()).toBe("2026-12-06T08:00:00.000Z")
    })
    it("keeps the time of the extension being extended", () => {
        const at = extendedDeadline({ deadline: new Date("2026-11-20T06:00:00Z"), extendedTo: new Date("2026-12-01T13:15:00Z") }, 2, CAIRO, new Date("2026-12-04T09:00:00Z"))
        expect(at.toISOString()).toBe("2026-12-06T13:15:00.000Z")
    })
    it("asks for whole days from 1 to 30", () => {
        expect(EXTEND_DAYS_MAX).toBe(30)
        expect(extendDaysOf(3)).toBe(3)
        expect(extendDaysOf("7")).toBe(7)
        for (const bad of [0, 31, 2.5, -1, "x", null, undefined]) expect(extendDaysOf(bad), String(bad)).toBeNull()
    })
})

describe("the date that counts, in a query", () => {
    const now = new Date("2026-12-04T12:00:00Z")
    const later = new Date("2026-12-11T00:00:00Z")
    it("is past: the deadline while not extended, else the extension", async () => {
        const { pastCounting } = await import("./deadline-extension")
        expect(pastCounting(now)).toEqual({ OR: [{ extendedTo: null, deadline: { lt: now } }, { extendedTo: { lt: now } }] })
    })
    it("is within a week the same way", async () => {
        const { countingWithin } = await import("./deadline-extension")
        expect(countingWithin(now, later)).toEqual({ OR: [{ extendedTo: null, deadline: { gte: now, lt: later } }, { extendedTo: { gte: now, lt: later } }] })
    })
    it("orders nearest first", async () => {
        const { byCountingDeadline } = await import("./deadline-extension")
        const a = { id: "a", deadline: "2026-12-01T00:00:00Z", extendedTo: "2026-12-09T00:00:00Z" }
        const b = { id: "b", deadline: "2026-12-05T00:00:00Z", extendedTo: null }
        expect(byCountingDeadline([a, b]).map(x => x.id)).toEqual(["b", "a"])
    })
})

describe("handed in late (34a-3)", () => {
    const deadline = "2026-12-01T10:00:00Z"
    it("is handed in after the deadline as set, an extension's days or not", async () => {
        const { handedInLate } = await import("./deadline-extension")
        expect(handedInLate({ deadline, handedInAt: "2026-12-01T10:00:01Z" })).toBe(true)
        expect(handedInLate({ deadline, extendedTo: "2026-12-05T10:00:00Z", handedInAt: "2026-12-03T09:00:00Z" })).toBe(true)
    })
    it("isn't on time, or with no hand-in kept", async () => {
        const { handedInLate } = await import("./deadline-extension")
        expect(handedInLate({ deadline, handedInAt: "2026-12-01T10:00:00Z" })).toBe(false)
        expect(handedInLate({ deadline, handedInAt: "2026-11-30T08:00:00Z" })).toBe(false)
        expect(handedInLate({ deadline, handedInAt: null })).toBe(false)
        expect(handedInLate({ deadline })).toBe(false)
    })
})

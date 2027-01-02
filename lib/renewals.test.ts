import { describe, expect, it } from "vitest"
import { firstDayForAll, firstRenewalDay, isDay, keptOn, onCompanyDay, renewalDayFits, renewalDayText, renewalOn, renewalsAhead } from "./renewals"
import { nextRepeat, type Repeating } from "./recurrence"
import { calendarDateStr } from "./time"

/** The renewals register's days (LATER_CHANGES_PLAN.md §7.86): which may be picked, and what follows one. */

const CAIRO = "Africa/Cairo"
const at = (iso: string) => new Date(iso)

describe("the days a next renewal may be on", () => {
    const due = { deadline: at("2027-01-20T10:00:00Z"), extendedTo: null }

    it("starts the day after the one there is now, its extension, and today", () => {
        expect(firstRenewalDay(due, CAIRO, at("2027-01-02T08:00:00Z"))).toBe("2027-01-21")
        expect(firstRenewalDay({ ...due, extendedTo: at("2027-01-31T10:00:00Z") }, CAIRO, at("2027-01-02T08:00:00Z"))).toBe("2027-02-01")
        // Already the 6th in Cairo.
        expect(firstRenewalDay(due, CAIRO, at("2027-02-05T23:00:00Z"))).toBe("2027-02-07")
    })

    it("takes that day on, up to five years ahead, and only a real day", () => {
        expect(["2027-01-20", "2027-01-21", "2032-12-31", "2033-01-01", "2027-02-30", "", "soon"].map(d => renewalDayFits(d, "2027-01-21")))
            .toEqual([false, true, true, false, false, false, false])
        expect(isDay("2027-2-1")).toBe(false)
    })

    it("is the last of several ones' first days", () => {
        expect(firstDayForAll([{ from: "2027-01-21" }, { from: "2027-03-02" }, { from: "2027-02-01" }])).toBe("2027-03-02")
    })
})

describe("the day picked, as it's kept", () => {
    it("keeps the time of day there, across summer time", () => {
        // Noon in Cairo: 10:00 UTC in winter, 09:00 in summer.
        expect(onCompanyDay("2027-02-25", at("2027-01-20T10:00:00Z"), CAIRO)).toEqual(at("2027-02-25T10:00:00Z"))
        expect(onCompanyDay("2027-06-25", at("2027-01-20T10:00:00Z"), CAIRO)).toEqual(at("2027-06-25T09:00:00Z"))
    })

    const monthly = { deadline: at("2027-01-20T10:00:00Z"), recurrence: "MONTHLY" }

    it("goes on from it, or keeps the usual date it replaced for one alone", () => {
        expect(renewalOn(monthly, "2027-02-25", false, CAIRO)).toEqual({ nextDeadline: at("2027-02-25T10:00:00Z"), repeatBase: null, repeatDay: 25 })
        expect(renewalOn(monthly, "2027-02-25", true, CAIRO)).toEqual({ nextDeadline: at("2027-02-25T10:00:00Z"), repeatBase: at("2027-02-20T10:00:00Z"), repeatDay: 20 })
    })

    it("is the series' own when it's the usual date, whichever was chosen", () => {
        for (const once of [true, false]) expect(renewalOn(monthly, "2027-02-20", once, CAIRO)).toEqual({ nextDeadline: at("2027-02-20T10:00:00Z"), repeatBase: null, repeatDay: 20 })
    })

    it("says the day of the month as the company's calendar has it", () => {
        expect(keptOn({ deadline: at("2027-02-28T10:00:00Z"), repeatDay: 30 }, CAIRO)).toBe(30)
        expect(keptOn(monthly, CAIRO)).toBe(20)
        // Midnight in Cairo, which is the day before in UTC.
        expect(keptOn({ deadline: at("2027-02-09T22:00:00Z"), repeatDay: 9 }, CAIRO)).toBe(10)
        expect(keptOn({ deadline: at("2027-02-28T22:00:00Z"), repeatDay: 31 }, CAIRO)).toBe(1)
    })
})

describe("the dates a pick brings", () => {
    const of = (recurrence: string, deadline: string, kept: object = {}) => ({ zone: CAIRO, series: { recurrence, deadline: at(deadline), nextDeadline: null, repeatBase: null, repeatDay: null, ...kept } })
    const monthly = of("MONTHLY", "2027-01-20T10:00:00Z")

    it("goes on from the day, or back to the usual one", () => {
        expect(renewalsAhead(monthly, "2027-02-25", false)).toEqual(["2027-02-25", "2027-03-25", "2027-04-25"])
        expect(renewalsAhead(monthly, "2027-02-25", true)).toEqual(["2027-02-25", "2027-03-20", "2027-04-20"])
    })

    it("starts from what was picked before", () => {
        const moved = of("MONTHLY", "2027-01-20T10:00:00Z", { nextDeadline: at("2027-02-25T10:00:00Z"), repeatBase: at("2027-02-20T10:00:00Z"), repeatDay: 20 })
        expect(renewalsAhead(moved, "2027-02-25", true)).toEqual(["2027-02-25", "2027-03-20", "2027-04-20"])
        expect(renewalsAhead(moved, "2027-02-20", false)).toEqual(["2027-02-20", "2027-03-20", "2027-04-20"])
    })

    it("is back on the 30th after February", () => {
        expect(renewalsAhead(of("MONTHLY", "2027-01-30T10:00:00Z"), "2027-02-28", false)).toEqual(["2027-02-28", "2027-03-30", "2027-04-30"])
    })

    it("is the overnight run's for one due at midnight, which is the day before in UTC (found by Codex on #688)", () => {
        const midnight = of("MONTHLY", "2027-01-30T22:00:00Z")
        const made: string[] = []
        let last: Repeating = { ...midnight.series, ...renewalOn(midnight.series, "2027-03-01", false, CAIRO) }
        for (let i = 0; i < 3; i++) {
            const next = nextRepeat(last)!
            made.push(calendarDateStr(next.deadline, CAIRO))
            last = { ...next, recurrence: "MONTHLY" }
        }
        expect(made).toEqual(["2027-03-01", "2027-03-31", "2027-05-01"])
        expect(renewalsAhead(midnight, "2027-03-01", false)).toEqual(made)
    })

    it("reads the other ones by their own step", () => {
        expect(renewalsAhead(of("DAILY", "2027-01-20T10:00:00Z"), "2027-02-01", true)).toEqual(["2027-02-01", "2027-02-02", "2027-02-03"])
        expect(renewalsAhead(of("WEEKLY", "2027-01-20T10:00:00Z"), "2027-01-28", true)).toEqual(["2027-01-28", "2027-02-03", "2027-02-10"])
        expect(renewalsAhead(of("YEARLY", "2027-01-20T10:00:00Z"), "2028-02-01", false)).toEqual(["2028-02-01", "2029-02-01", "2030-02-01"])
    })

    it("writes a day without this year, and with another", () => {
        expect(renewalDayText("2027-02-20", "2027-01-02", "en")).toBe("20 Feb")
        expect(renewalDayText("2028-02-20", "2027-01-02", "en")).toBe("20 Feb 2028")
    })
})

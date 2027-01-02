import { describe, expect, it } from "vitest"
import { firstDayForAll, firstRenewalDay, isDay, keptOn, onCompanyDay, renewalDayFits, renewalDayText, renewalOn, renewalsAhead } from "./renewals"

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
    const monthly = { recurrence: "MONTHLY", current: "2027-01-20", usual: "2027-02-20", keeps: 20 }

    it("goes on from the day, or back to the usual one", () => {
        expect(renewalsAhead(monthly, "2027-02-25", false)).toEqual(["2027-02-25", "2027-03-25", "2027-04-25"])
        expect(renewalsAhead(monthly, "2027-02-25", true)).toEqual(["2027-02-25", "2027-03-20", "2027-04-20"])
    })

    it("is back on the 30th after February", () => {
        expect(renewalsAhead({ recurrence: "MONTHLY", current: "2027-01-30", usual: "2027-02-28", keeps: 30 }, "2027-02-28", false)).toEqual(["2027-02-28", "2027-03-30", "2027-04-30"])
    })

    it("reads the other ones by their own step", () => {
        expect(renewalsAhead({ recurrence: "DAILY", current: "2027-01-20", usual: "2027-01-21", keeps: 20 }, "2027-02-01", true)).toEqual(["2027-02-01", "2027-02-02", "2027-02-03"])
        expect(renewalsAhead({ recurrence: "WEEKLY", current: "2027-01-20", usual: "2027-01-27", keeps: 20 }, "2027-01-28", true)).toEqual(["2027-01-28", "2027-02-03", "2027-02-10"])
        expect(renewalsAhead({ recurrence: "YEARLY", current: "2027-01-20", usual: "2028-01-20", keeps: 20 }, "2028-02-01", false)).toEqual(["2028-02-01", "2029-02-01", "2030-02-01"])
    })

    it("writes a day without this year, and with another", () => {
        expect(renewalDayText("2027-02-20", "2027-01-02", "en")).toBe("20 Feb")
        expect(renewalDayText("2028-02-20", "2027-01-02", "en")).toBe("20 Feb 2028")
    })
})

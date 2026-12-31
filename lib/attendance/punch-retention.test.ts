import { describe, it, expect } from "vitest"
import { keptYearStart, punchesKeptFrom, punchesMayBeGone, punchMayGo } from "./punch-retention"

/** How long raw punches are kept (ATTENDANCE_PLAN.md §15): their own year and the next. */

describe("how long a punch is kept", () => {
    it("keeps this year's and the one before's", () => {
        expect(keptYearStart("2027-12-31")).toBe("2026-01-01")
        expect(keptYearStart("2028-01-01")).toBe("2027-01-01")
        expect(keptYearStart("2028-12-31")).toBe("2027-01-01")
    })

    it("keeps the last evening before them too, for the night shift that ends in January", () => {
        expect(punchesKeptFrom("2027-01-01")).toBe("2026-12-31")
    })

    it("keeps the whole of a December that January's payroll reaches into, and the evening before it", () => {
        expect(punchesKeptFrom("2026-12-26")).toBe("2026-11-30")
    })

    it("counts a month as gone once any day it's worked out from may be", () => {
        expect(punchesMayBeGone("2026-12", "2026-12-31")).toBe(true)
        expect(punchesMayBeGone("2027-01", "2026-12-31")).toBe(false)
        expect(punchesMayBeGone("2026-11", "2026-11-30")).toBe(true)
        expect(punchesMayBeGone("2026-12", "2026-11-30")).toBe(false)
    })
})

describe("whether one punch may go", () => {
    const days = (o: Record<string, boolean>) => new Map(Object.entries(o))
    const paid = () => true

    it("goes with its locked day", () => {
        expect(punchMayGo("2026-03-10", days({ "2026-03-09": true, "2026-03-10": true, "2026-03-11": true }), paid)).toBe(true)
    })

    it("stays while its day is open", () => {
        expect(punchMayGo("2026-03-10", days({ "2026-03-10": false }), paid)).toBe(false)
    })

    it("stays while a day beside it is open: a night shift's, before or after", () => {
        expect(punchMayGo("2026-04-01", days({ "2026-03-31": false, "2026-04-01": true, "2026-04-02": true }), paid)).toBe(false)
        expect(punchMayGo("2026-04-30", days({ "2026-04-29": true, "2026-04-30": true, "2026-05-01": false }), paid)).toBe(false)
    })

    it("goes with the night before's, when it left after midnight on a day of no attendance", () => {
        expect(punchMayGo("2026-03-11", days({ "2026-03-10": true }), paid)).toBe(true)
    })

    it("stays beside a payroll month still open, with no day worked out there yet", () => {
        const locked = days({ "2026-03-30": true, "2026-03-31": true })
        expect(punchMayGo("2026-03-31", locked, date => date < "2026-04-01")).toBe(false)
        expect(punchMayGo("2026-03-30", locked, date => date < "2026-04-01")).toBe(true)
    })

    it("stays where it belongs to no day", () => {
        expect(punchMayGo("2026-03-10", days({}), paid)).toBe(false)
        expect(punchMayGo("2026-03-10", days({ "2026-03-07": true, "2026-03-13": true }), paid)).toBe(false)
    })
})

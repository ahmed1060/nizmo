import { describe, it, expect, vi, afterEach } from "vitest"
import fs from "fs"
import { calendarBounds, firstAllowedDay, isoOf, monthAt, moveDay, moveDayWithin, monthOf, yearPage } from "./calendar-keys"
import { startDay } from "./usePickerKeyboard"

/**
 * Moving around the date pickers' calendars from the keyboard. The pickers
 * couldn't be opened or used without a mouse, so a keyboard user couldn't
 * set a task deadline, an obligation date or a day off (accessibility audit,
 * 4 October 2026, C1).
 */
describe("arrow keys in a calendar", () => {
    it("move a day and a week, across the end of a month", () => {
        expect(moveDay("2026-10-31", "ArrowRight", false)).toBe("2026-11-01")
        expect(moveDay("2026-10-01", "ArrowLeft", false)).toBe("2026-09-30")
        expect(moveDay("2026-10-28", "ArrowDown", false)).toBe("2026-11-04")
        expect(moveDay("2026-10-03", "ArrowUp", false)).toBe("2026-09-26")
    })

    it("follow reading direction in Arabic: the right arrow is the day before", () => {
        expect(moveDay("2026-10-15", "ArrowRight", true)).toBe("2026-10-14")
        expect(moveDay("2026-10-15", "ArrowLeft", true)).toBe("2026-10-16")
    })

    it("Home and End go to the start and end of the week (Sunday to Saturday)", () => {
        expect(moveDay("2026-10-15", "Home", false)).toBe("2026-10-11")
        expect(moveDay("2026-10-15", "End", false)).toBe("2026-10-17")
    })

    it("Page Up and Down move a month, to its last day when shorter", () => {
        expect(moveDay("2026-01-31", "PageDown", false)).toBe("2026-02-28")
        expect(moveDay("2026-03-15", "PageUp", false)).toBe("2026-02-15")
        expect(moveDay("2026-12-10", "PageDown", false)).toBe("2027-01-10")
    })

    it("other keys don't move", () => {
        expect(moveDay("2026-10-15", "a", false)).toBeNull()
        expect(moveDay("2026-10-15", "Enter", false)).toBeNull()
    })

    it("gives the month to show for a day", () => {
        expect(monthOf("2026-10-15").getMonth()).toBe(9)
        expect(monthOf("2026-10-15").getDate()).toBe(1)
    })
})

describe("the day a picker opens on", () => {
    afterEach(() => vi.useRealTimers())

    it("is the chosen day, else today, else the nearest allowed day", () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date(2026, 9, 4, 12))
        expect(startDay("2026-10-20", null, null)).toBe("2026-10-20")
        expect(startDay(null, null, null)).toBe("2026-10-04")
        expect(startDay(null, "2026-11-01", null)).toBe("2026-11-01")
        expect(startDay(null, null, "2026-09-30")).toBe("2026-09-30")
        // A chosen day that's no longer allowed isn't where it opens.
        expect(startDay("2026-09-01", "2026-10-01", null)).toBe("2026-10-04")
    })
})

describe("choosing a month or year", () => {
    it("keeps the first and last months even when only some days can be picked", () => {
        const { first, last } = calendarBounds("2026-11-07", "2028-02-19")
        expect(isoOf(monthAt(first))).toBe("2026-11-01")
        expect(isoOf(monthAt(last))).toBe("2028-02-01")
    })

    it("opens on the displayed year and pages in both directions", () => {
        const page = yearPage(2026, 1800, 2200)
        expect(page.years[20]).toBe(2026)
        expect(yearPage(page.earlier!, 1800, 2200).years.at(-1)).toBe(page.years[0] - 1)
        expect(yearPage(page.later!, 1800, 2200).years[0]).toBe(page.years.at(-1)! + 1)
    })

    it("only offers allowed years when the bounds narrow the list", () => {
        expect(yearPage(2025, 2026, 2028)).toEqual({
            active: 2026,
            years: [2026, 2027, 2028],
            earlier: null,
            later: null,
        })
    })
})

describe("moving with the keyboard inside a picker's limits", () => {
    it("doesn't go before the first day that may be chosen", () => {
        expect(moveDayWithin("2026-11-07", "ArrowLeft", false, "2026-11-07", null)).toBeNull()
        expect(moveDayWithin("2026-11-07", "ArrowRight", true, "2026-11-07", null)).toBeNull()
        expect(moveDayWithin("2026-11-10", "ArrowUp", false, "2026-11-07", null)).toBeNull()
        expect(moveDayWithin("2026-11-20", "PageUp", false, "2026-11-07", null)).toBeNull()
        expect(moveDayWithin("2026-11-08", "ArrowLeft", false, "2026-11-07", null)).toBe("2026-11-07")
    })
    it("doesn't go past the last day that may be chosen", () => {
        expect(moveDayWithin("2026-12-31", "ArrowRight", false, null, "2026-12-31")).toBeNull()
        expect(moveDayWithin("2026-12-28", "ArrowDown", false, null, "2026-12-31")).toBeNull()
        expect(moveDayWithin("2026-12-01", "PageDown", false, null, "2026-12-31")).toBeNull()
        expect(moveDayWithin("2026-12-30", "ArrowRight", false, null, "2026-12-31")).toBe("2026-12-31")
    })
    it("reads a limit given with a time as its day", () => {
        expect(moveDayWithin("2026-11-07", "ArrowLeft", false, "2026-11-07T09:00", null)).toBeNull()
    })
    it("moves freely without limits", () => {
        expect(moveDayWithin("2026-11-07", "ArrowLeft", false)).toBe("2026-11-06")
    })
})

describe("the pickers pass their limits to the keyboard", () => {
    it.each(["components/DatePickerSingle.tsx", "components/DateRangePicker.tsx"])("%s passes both limits", f => {
        expect(fs.readFileSync(f, "utf8")).toMatch(/usePickerKeyboard\(\{[^}]*minDate, maxDate/)
    })
    it("the date-and-time picker passes its first day", () => {
        expect(fs.readFileSync("components/DateTimePicker.tsx", "utf8")).toMatch(/usePickerKeyboard\(\{[^}]*minDate, popupRef/)
    })
    it("the keyboard hook uses the bounded move", () => {
        expect(fs.readFileSync("lib/usePickerKeyboard.ts", "utf8")).toContain("moveDayWithin(from, e.key, rtl, minDate, maxDate)")
    })
})

describe("where the keyboard enters a month's days", () => {
    it("is the first day that may be chosen, where it falls later in that month", () => {
        expect(firstAllowedDay("2026-11-01", "2026-11-20")).toBe("2026-11-20")
        expect(firstAllowedDay("2026-11-01", "2026-11-20T09:00")).toBe("2026-11-20")
        // From there the arrows can move on.
        expect(moveDayWithin(firstAllowedDay("2026-11-01", "2026-11-20"), "ArrowRight", false, "2026-11-20", null)).toBe("2026-11-21")
    })
    it("is the month's first day otherwise", () => {
        expect(firstAllowedDay("2026-11-01", null)).toBe("2026-11-01")
        expect(firstAllowedDay("2026-12-01", "2026-11-20")).toBe("2026-12-01")
        expect(firstAllowedDay("2026-11-01", "2026-11-01")).toBe("2026-11-01")
    })
    it("is what the day grid puts in the Tab order", () => {
        expect(fs.readFileSync("lib/usePickerKeyboard.ts", "utf8")).toContain("focusIso && shownIsos.inMonth(focusIso) ? focusIso : firstAllowed")
    })
})


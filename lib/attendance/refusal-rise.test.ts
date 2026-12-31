import { describe, expect, it } from "vitest"
import { isRise, usualPerDay } from "./refusal-rise"

/** The rule for a sudden rise in refused check-ins (ATTENDANCE_PLAN.md §13.4), as the product owner set it on 31 December 2026. */

const FROM = new Date("2026-12-30T08:00:00Z")
const daysBefore = (n: number) => new Date(FROM.getTime() - n * 86_400_000)

describe("a sudden rise in refused check-ins", () => {
    it("is 10 or more, of 3 employees or more, and 3 times what's usual or more", () => {
        expect(isRise({ refused: 10, people: 3 }, 0)).toBe(true)
        expect(isRise({ refused: 9, people: 9 }, 0)).toBe(false)
        // One person trying again and again, or two.
        expect(isRise({ refused: 40, people: 2 }, 0)).toBe(false)
        // A company where that many are refused every day.
        expect(isRise({ refused: 24, people: 9 }, 8)).toBe(true)
        expect(isRise({ refused: 24, people: 9 }, 8.1)).toBe(false)
    })

    it("takes what's usual from the 30 days before", () => {
        expect(usualPerDay(60, FROM, daysBefore(200))).toBe(2)
        expect(usualPerDay(60, FROM, null)).toBe(2)
        expect(usualPerDay(0, FROM, daysBefore(200))).toBe(0)
    })

    it("takes it over the days the company has had the app, where they're fewer", () => {
        expect(usualPerDay(60, FROM, daysBefore(5))).toBe(12)
        // Its first day counts as a whole one, and so does one that began after.
        expect(usualPerDay(6, FROM, daysBefore(0.25))).toBe(6)
        expect(usualPerDay(0, FROM, new Date(FROM.getTime() + 3_600_000))).toBe(0)
    })
})

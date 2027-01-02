import { afterEach, describe, it, expect } from "vitest"
import { nextOccurrence, nextRepeat, RECURRENCE_STYLE, seriesAfterEdit, usualNext, type Repeating } from "./recurrence"

const d = (s: string) => new Date(s + "T09:00:00.000Z")
const iso = (x: Date | null) => (x === null ? null : x.toISOString().slice(0, 10))

describe("MONTHLY clamps instead of skipping the short month", () => {
    it("31 January goes to 28 February, not 3 March", () => {
        // The defect: setMonth overflowed, so a monthly obligation due on the
        // 31st never produced a February instance at all.
        expect(iso(nextOccurrence(d("2026-01-31"), "MONTHLY"))).toBe("2026-02-28")
    })

    it("31 January goes to 29 February in a leap year", () => {
        expect(iso(nextOccurrence(d("2028-01-31"), "MONTHLY"))).toBe("2028-02-29")
    })

    it("31 March goes to 30 April", () => {
        expect(iso(nextOccurrence(d("2026-03-31"), "MONTHLY"))).toBe("2026-04-30")
    })

    it("an ordinary day-of-month is untouched", () => {
        expect(iso(nextOccurrence(d("2026-09-18"), "MONTHLY"))).toBe("2026-10-18")
        expect(iso(nextOccurrence(d("2026-12-15"), "MONTHLY"))).toBe("2027-01-15")
    })

    it("from a deadline alone, a series doesn't climb back after clamping", () => {
        // 28 February says nothing of a 31st: the day the series keeps does
        // (nextRepeat, below).
        let cursor: Date | null = d("2026-01-31")
        const chain: (string | null)[] = []
        for (let i = 0; i < 4; i++) {
            cursor = nextOccurrence(cursor!, "MONTHLY")
            chain.push(iso(cursor))
        }
        expect(chain).toEqual(["2026-02-28", "2026-03-28", "2026-04-28", "2026-05-28"])
    })

    it("no month is ever skipped, whatever the starting day", () => {
        for (let day = 1; day <= 31; day++) {
            const start = new Date(Date.UTC(2026, 0, day, 9))
            const next = nextOccurrence(start, "MONTHLY")!
            expect(next.getUTCMonth()).toBe(1) // February, never March
        }
    })
})

describe("YEARLY clamps the leap day", () => {
    it("29 February goes to 28 February, not 1 March", () => {
        expect(iso(nextOccurrence(d("2028-02-29"), "YEARLY"))).toBe("2029-02-28")
    })

    it("an ordinary date is unremarkable", () => {
        expect(iso(nextOccurrence(d("2026-10-03"), "YEARLY"))).toBe("2027-10-03")
    })
})

describe("DAILY and WEEKLY need no clamping", () => {
    it("crosses a month boundary", () => {
        expect(iso(nextOccurrence(d("2026-09-30"), "DAILY"))).toBe("2026-10-01")
        expect(iso(nextOccurrence(d("2026-01-31"), "DAILY"))).toBe("2026-02-01")
    })

    it("crosses a year boundary", () => {
        expect(iso(nextOccurrence(d("2026-12-31"), "DAILY"))).toBe("2027-01-01")
        expect(iso(nextOccurrence(d("2026-12-28"), "WEEKLY"))).toBe("2027-01-04")
    })

    it("adds exactly seven days", () => {
        expect(iso(nextOccurrence(d("2026-09-11"), "WEEKLY"))).toBe("2026-09-18")
    })

    it("steps onto the leap day rather than over it", () => {
        expect(iso(nextOccurrence(d("2028-02-28"), "DAILY"))).toBe("2028-02-29")
    })
})

describe("recurrences with no next instance", () => {
    it("ONE_TIME yields null, not its own deadline repeated", () => {
        expect(nextOccurrence(d("2026-09-18"), "ONE_TIME")).toBeNull()
    })

    it("an unrecognised value yields null rather than silently repeating", () => {
        // Defensive rather than a live fix: recurrence is a database enum, so
        // today only the five known values exist. But the old switch fell
        // through and left the deadline unchanged, so the day someone adds a
        // sixth member without touching it, every such obligation would have
        // been handed its own deadline back and read as a due instance.
        expect(nextOccurrence(d("2026-09-18"), "FORTNIGHTLY")).toBeNull()
        expect(nextOccurrence(d("2026-09-18"), "")).toBeNull()
    })
})

describe("shared invariants", () => {
    it("never mutates its input", () => {
        const start = d("2026-01-31")
        nextOccurrence(start, "MONTHLY")
        expect(iso(start)).toBe("2026-01-31")
    })

    it("preserves the time of day, so a deadline does not creep earlier", () => {
        const start = new Date("2026-01-31T15:00:00.000Z")
        expect(nextOccurrence(start, "MONTHLY")!.toISOString()).toBe("2026-02-28T15:00:00.000Z")
    })

    it("every styled recurrence except ONE_TIME has a next instance", () => {
        for (const key of Object.keys(RECURRENCE_STYLE)) {
            const next = nextOccurrence(d("2026-09-15"), key)
            if (key === "ONE_TIME") expect(next).toBeNull()
            else expect(next).not.toBeNull()
        }
    })

    it("the next instance is always strictly later", () => {
        const start = d("2026-01-31")
        for (const key of ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]) {
            expect(nextOccurrence(start, key)!.getTime()).toBeGreaterThan(start.getTime())
        }
    })
})

/** The deadlines of the next `count` of a series, each made from the one before it, as the overnight run makes them. */
function chain(item: Repeating, count: number): string[] {
    const made: string[] = []
    let last: Repeating = item
    for (let i = 0; i < count; i++) {
        const next = nextRepeat(last)!
        made.push(iso(next.deadline)!)
        last = { ...next, recurrence: item.recurrence }
    }
    return made
}

describe("the day of the month a series keeps (LATER_CHANGES_PLAN.md §7.86)", () => {
    it("goes back to the 30th or 31st after a short month, from one that kept nothing yet", () => {
        expect(chain({ deadline: d("2027-01-30"), recurrence: "MONTHLY" }, 4)).toEqual(["2027-02-28", "2027-03-30", "2027-04-30", "2027-05-30"])
        expect(chain({ deadline: d("2027-01-31"), recurrence: "MONTHLY" }, 4)).toEqual(["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"])
    })

    it("is what it was for any other day, and the time stays", () => {
        expect(chain({ deadline: d("2027-01-20"), recurrence: "MONTHLY" }, 3)).toEqual(["2027-02-20", "2027-03-20", "2027-04-20"])
        expect(nextRepeat({ deadline: "2027-02-28T10:30:00.000Z", recurrence: "MONTHLY", repeatDay: 31 })!.deadline.toISOString()).toBe("2027-03-31T10:30:00.000Z")
    })

    it("brings 29 February back in a leap year", () => {
        expect(chain({ deadline: d("2028-02-29"), recurrence: "YEARLY" }, 4)).toEqual(["2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"])
    })

    it("isn't kept by a daily or weekly one", () => {
        for (const recurrence of ["DAILY", "WEEKLY"]) expect(nextRepeat({ deadline: d("2027-01-31"), recurrence })!.repeatDay).toBeNull()
    })
})

describe("the clock it's counted on (found by Codex on #687)", () => {
    const zone = process.env.TZ
    afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone })

    it("is UTC's in a browser too, whatever its own, so a page says the date the overnight run makes", () => {
        for (const there of ["UTC", "Africa/Cairo", "America/New_York", "Pacific/Auckland"]) {
            process.env.TZ = there
            // Midnight in Cairo: 1 March there, 28 February in UTC.
            const midnight = { deadline: "2027-02-28T22:00:00.000Z", recurrence: "MONTHLY", repeatDay: 31 }
            expect(nextRepeat(midnight)!.deadline.toISOString(), there).toBe("2027-03-31T22:00:00.000Z")
            expect(nextRepeat({ ...midnight, repeatDay: null })!.repeatDay, there).toBe(28)
            // Across the start of summer time there, the same time of day.
            expect(nextRepeat({ deadline: "2027-04-28T22:00:00.000Z", recurrence: "WEEKLY" })!.deadline.toISOString(), there).toBe("2027-05-05T22:00:00.000Z")
            const edited = seriesAfterEdit({ ...midnight, nextDeadline: "2027-04-02T22:00:00.000Z" }, { deadline: new Date("2027-02-28T20:00:00.000Z"), recurrence: "MONTHLY" })
            expect(edited.nextDeadline!.toISOString(), there).toBe("2027-04-02T20:00:00.000Z")
        }
    })
})

describe("the next one, its date picked by hand (§7.86)", () => {
    const monthly = { deadline: d("2027-01-20"), recurrence: "MONTHLY" }

    it("from then on, the series goes on from the new date", () => {
        const head = { ...monthly, nextDeadline: d("2027-02-25"), repeatDay: 25 }
        expect(chain(head, 3)).toEqual(["2027-02-25", "2027-03-25", "2027-04-25"])
        expect(iso(usualNext(head))).toBe("2027-02-25")
        const toLast = { ...monthly, nextDeadline: d("2027-03-31"), repeatDay: 31 }
        expect(chain(toLast, 3)).toEqual(["2027-03-31", "2027-04-30", "2027-05-31"])
    })

    it("only the next one, the one after is back on the usual date", () => {
        const later = { ...monthly, nextDeadline: d("2027-02-25"), repeatBase: d("2027-02-20"), repeatDay: 20 }
        expect(chain(later, 3)).toEqual(["2027-02-25", "2027-03-20", "2027-04-20"])
        expect(iso(usualNext(later))).toBe("2027-02-20")
        // Moved earlier, its own usual date isn't made as well.
        const earlier = { ...monthly, nextDeadline: d("2027-02-10"), repeatBase: d("2027-02-20"), repeatDay: 20 }
        expect(chain(earlier, 3)).toEqual(["2027-02-10", "2027-03-20", "2027-04-20"])
    })

    it("only the next one, moved past usual dates, those are skipped", () => {
        const far = { ...monthly, nextDeadline: d("2027-04-05"), repeatBase: d("2027-02-20"), repeatDay: 20 }
        expect(chain(far, 3)).toEqual(["2027-04-05", "2027-04-20", "2027-05-20"])
        // On the usual date itself, the one after is the next, not the same day again.
        const on = { ...monthly, nextDeadline: d("2027-03-20"), repeatBase: d("2027-02-20"), repeatDay: 20 }
        expect(chain(on, 2)).toEqual(["2027-03-20", "2027-04-20"])
    })

    it("only the next one keeps the 31st for the ones after", () => {
        const head = { deadline: d("2027-01-31"), recurrence: "MONTHLY", nextDeadline: d("2027-03-02"), repeatBase: d("2027-02-28"), repeatDay: 31 }
        expect(chain(head, 3)).toEqual(["2027-03-02", "2027-03-31", "2027-04-30"])
    })

    it("a weekly one changes its weekday, or comes back to it, and a daily one waits until the date", () => {
        const weekly = { deadline: d("2027-01-04"), recurrence: "WEEKLY", nextDeadline: d("2027-01-13") }
        expect(chain(weekly, 3)).toEqual(["2027-01-13", "2027-01-20", "2027-01-27"])
        expect(chain({ ...weekly, repeatBase: d("2027-01-11") }, 3)).toEqual(["2027-01-13", "2027-01-18", "2027-01-25"])
        expect(chain({ deadline: d("2027-01-04"), recurrence: "DAILY", nextDeadline: d("2027-01-10") }, 3)).toEqual(["2027-01-10", "2027-01-11", "2027-01-12"])
    })

    it("is none once stopped, whatever was picked, or when it doesn't repeat", () => {
        expect(nextRepeat({ ...monthly, repeatStoppedAt: d("2027-01-05") })).toBeNull()
        expect(nextRepeat({ ...monthly, nextDeadline: d("2027-02-25"), repeatStoppedAt: d("2027-01-05") })).toBeNull()
        expect(nextRepeat({ ...monthly, recurrence: "ONE_TIME" })).toBeNull()
        expect(nextRepeat({ ...monthly, recurrence: "ONE_TIME", nextDeadline: d("2027-02-25") })).toBeNull()
        expect(nextRepeat({ deadline: d("2027-01-20") })).toBeNull()
    })
})

describe("its series once it's edited (§7.86)", () => {
    const head = { deadline: d("2027-01-20"), recurrence: "MONTHLY", nextDeadline: d("2027-02-25"), repeatBase: d("2027-02-20"), repeatDay: 20 }
    const NONE = { nextDeadline: null, repeatBase: null, repeatDay: null }
    const edited = (item: Repeating, deadline: string, recurrence = "MONTHLY") => {
        const kept = seriesAfterEdit(item, { deadline: new Date(deadline), recurrence })
        return { ...kept, deadline: new Date(deadline), recurrence }
    }

    it("starts over when it repeats differently", () => {
        expect(edited(head, "2027-01-20T09:00:00.000Z", "WEEKLY")).toMatchObject(NONE)
        expect(edited(head, "2027-01-20T09:00:00.000Z", "ONE_TIME")).toMatchObject(NONE)
    })

    it("is left alone by any other edit, and takes a new time of day", () => {
        expect(edited(head, "2027-01-20T09:00:00.000Z")).toMatchObject({ nextDeadline: head.nextDeadline, repeatBase: head.repeatBase, repeatDay: 20 })
        const later = edited(head, "2027-01-20T12:00:00.000Z")
        expect(nextRepeat(later)!.deadline.toISOString()).toBe("2027-02-25T12:00:00.000Z")
        expect(later.repeatBase!.toISOString()).toBe("2027-02-20T12:00:00.000Z")
        // One clamped to 28 February still goes back to the 31st.
        expect(chain(edited({ deadline: d("2027-02-28"), recurrence: "MONTHLY", repeatDay: 31 }, "2027-02-28T12:00:00.000Z"), 1)).toEqual(["2027-03-31"])
    })

    it("keeps a date picked by hand while it's still after the deadline, then goes on from the new day", () => {
        expect(chain(edited(head, "2027-01-28T09:00:00.000Z"), 2)).toEqual(["2027-02-25", "2027-03-20"])
        expect(edited(head, "2027-02-25T09:00:00.000Z")).toMatchObject(NONE)
        expect(chain(edited(head, "2027-02-27T09:00:00.000Z"), 1)).toEqual(["2027-03-27"])
        // None picked: as before any of this was kept, from the deadline's new day.
        expect(chain(edited({ deadline: d("2027-02-28"), recurrence: "MONTHLY", repeatDay: 31 }, "2027-02-26T09:00:00.000Z"), 2)).toEqual(["2027-03-26", "2027-04-26"])
    })
})

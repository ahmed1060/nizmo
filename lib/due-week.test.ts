import { describe, expect, it } from "vitest"
import { DUE_WEEK, DUE_WEEK_OR_LATE, dueWeekObligations, dueWeekTasks, isDueWeek, obligationsDueInWeek, tasksDueInWeek } from "./due-week"
import { isOverdue } from "./deadline-extension"

/**
 * Home's My work this week and the lists its links open, by one condition
 * (LATER_CHANGES_PLAN.md §7.74): its links opened the whole list (the owner,
 * 27 December). Rows are matched here as Postgres would, a null comparing as
 * neither true nor false.
 */

type Row = { status: string; deadline: Date; extendedTo: Date | null }
type Known = boolean | null
const all = (parts: Known[]): Known => parts.includes(false) ? false : parts.includes(null) ? null : true
const any = (parts: Known[]): Known => parts.includes(true) ? true : parts.includes(null) ? null : false
function matches(where: any, row: any): Known {
    return all(Object.entries(where).map(([key, want]: [string, any]) => {
        if (key === "OR") return any(want.map((w: any) => matches(w, row)))
        const value = row[key]
        if (want === null) return value === null
        if (typeof want === "string") return value === want
        if (value === null) return null
        return all(Object.entries(want).map(([op, x]: [string, any]) => {
            if (op === "in") return x.includes(value)
            if (op === "notIn") return !x.includes(value)
            if (op === "gte") return value.getTime() >= x.getTime()
            if (op === "lt") return value.getTime() < x.getTime()
            throw new Error(op)
        }))
    }))
}

const now = new Date("2026-12-24T10:00:00Z")
const cairo = "Africa/Cairo"
const row = (deadline: string, status = "PENDING", extendedTo: string | null = null): Row =>
    ({ status, deadline: new Date(deadline), extendedTo: extendedTo ? new Date(extendedTo) : null })
const inWeek = (r: Row, of = tasksDueInWeek) => matches(of(now, cairo), r) === true

describe("what's due in the next seven days", () => {
    it("is to the end of the seventh day where the company is", () => {
        expect(inWeek(row("2026-12-24T12:00:00Z"))).toBe(true)
        // Cairo's 31 December starts at 22:00 UTC the day before.
        expect(inWeek(row("2026-12-30T21:59:00Z"))).toBe(true)
        expect(inWeek(row("2026-12-30T22:00:00Z"))).toBe(false)
    })

    it("goes by the date that counts, once extended", () => {
        expect(inWeek(row("2026-12-01T10:00:00Z", "IN_PROGRESS", "2026-12-26T10:00:00Z"))).toBe(true)
        expect(inWeek(row("2026-12-26T10:00:00Z", "PENDING", "2027-01-05T10:00:00Z"))).toBe(false)
    })

    it("leaves out what's overdue, keeping what was due earlier today and waits for a decision", () => {
        for (const of of [tasksDueInWeek, obligationsDueInWeek] as (typeof tasksDueInWeek)[]) {
            expect(inWeek(row("2026-12-24T09:00:00Z"), of)).toBe(false)
            expect(inWeek(row("2026-12-24T08:00:00Z", "PENDING_CONFIRMATION"), of)).toBe(true)
            expect(inWeek(row("2026-12-23T08:00:00Z", "PENDING_CONFIRMATION"), of)).toBe(false)
        }
        // Due this very moment, it isn't overdue yet.
        expect(inWeek(row(now.toISOString()))).toBe(true)
    })

    it("is what's left to do or decide: a rejected task is done again, a rejected or archived obligation isn't", () => {
        const due = "2026-12-26T10:00:00Z"
        const has = (of: any, statuses: string[]) => statuses.filter(s => inWeek(row(due, s), of))
        expect(has(tasksDueInWeek, ["PENDING", "IN_PROGRESS", "PENDING_CONFIRMATION", "REJECTED", "APPROVED", "COMPLETED", "AWAITING_RATING"]))
            .toEqual(["PENDING", "IN_PROGRESS", "PENDING_CONFIRMATION", "REJECTED"])
        expect(has(obligationsDueInWeek, ["PENDING", "IN_PROGRESS", "PENDING_CONFIRMATION", "REJECTED", "APPROVED", "COMPLETED", "ARCHIVED"]))
            .toEqual(["PENDING", "IN_PROGRESS", "PENDING_CONFIRMATION"])
    })
})

describe("the lists' filter for it", () => {
    it("has what's overdue too only where that's asked for", () => {
        const late = row("2026-12-01T09:00:00Z")
        expect(isOverdue(late, now.getTime())).toBe(true)
        for (const of of [dueWeekTasks, dueWeekObligations] as (typeof dueWeekTasks)[]) {
            expect(matches(of(DUE_WEEK, now, cairo), late)).not.toBe(true)
            expect(matches(of(DUE_WEEK_OR_LATE, now, cairo), late)).toBe(true)
            expect(matches(of(DUE_WEEK_OR_LATE, now, cairo), row("2026-12-26T10:00:00Z"))).toBe(true)
            expect(matches(of(DUE_WEEK_OR_LATE, now, cairo), row("2027-01-26T10:00:00Z"))).not.toBe(true)
        }
    })

    it("is neither a status nor any other word", () => {
        expect([DUE_WEEK, DUE_WEEK_OR_LATE].every(isDueWeek)).toBe(true)
        for (const other of ["PENDING", "OVERDUE", "", undefined, null]) expect(isDueWeek(other)).toBe(false)
    })
})

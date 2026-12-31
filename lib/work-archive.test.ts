import { describe, expect, it } from "vitest"
import { countsAsShown, OBLIGATIONS_AWAITING_RATING, OBLIGATIONS_COMPLETED, obligationsCompletedIn, TASKS_AWAITING_RATING, TASKS_COMPLETED, TASKS_LEFT_UNRATED, tasksCompletedIn } from "./completed-work"
import { listSortOf, sortsIn } from "./list-sort"
import { shownStatus } from "./rating"
import { ar } from "./translations/ar"
import { en } from "./translations/en"
import { ARCHIVED_STATUSES, FINISHED, LISTED_STATUSES, obligationsIn, obligationsWithStatus, showsArchive, tasksIn, tasksWithStatus } from "./work-archive"

/**
 * The archive of the Tasks and Obligations lists (UI_PLAN.md §4.9): which work
 * is where, and that every number finds what it counted. Rows are matched
 * here as Postgres would, a null comparing as neither true nor false.
 */

type Known = boolean | null
const not = (known: Known): Known => known === null ? null : !known
const all = (parts: Known[]): Known => parts.includes(false) ? false : parts.includes(null) ? null : true
const any = (parts: Known[]): Known => not(all(parts.map(not)))
const list = (x: any) => Array.isArray(x) ? x : [x]
function matches(where: any, row: any): Known {
    return all(Object.entries(where).map(([key, want]: [string, any]) => {
        if (key === "AND") return all(list(want).map(w => matches(w, row)))
        if (key === "OR") return any(want.map((w: any) => matches(w, row)))
        if (key === "NOT") return all(list(want).map(w => not(matches(w, row))))
        if (!(key in row)) throw new Error(`no ${key}`)
        const value = row[key]
        if (want === null) return value === null
        if (typeof want === "string" || typeof want === "boolean") return value === null ? null : value === want
        if (Array.isArray(value)) return all(Object.entries(want).map(([op, w]) => {
            const is = (r: any) => matches(w, r) === true
            if (op === "some") return value.some(is)
            if (op === "none") return !value.some(is)
            if (op === "every") return value.every(is)
            throw new Error(op)
        }))
        // A relation: there and matching, or not.
        if (key === "company" || key === "nestedUnder") return value !== null && matches(want, value) === true
        return all(Object.entries(want).map(([op, x]: [string, any]) => {
            if (op === "not" && x === null) return value !== null
            if (value === null) return null
            if (op === "in") return x.includes(value)
            if (op === "gte") return value.getTime() >= x.getTime()
            if (op === "lt") return value.getTime() < x.getTime()
            throw new Error(op)
        }))
    }))
}
const has = (where: any, row: any) => matches(where, row) === true

const NOVEMBER = { gte: new Date("2026-11-01"), lt: new Date("2026-12-01") }
const DECEMBER = { gte: new Date("2026-12-01"), lt: new Date("2027-01-01") }
const IN_NOVEMBER = new Date("2026-11-20")

/** A task or an obligation in a company that asks for ratings, or lets work complete without one. */
function work(status: string, { unrated = null as Date | null, optional = false, company = true, ratedFor = null as Date | null } = {}): any {
    return {
        status, completedUnratedAt: unrated,
        companyId: company ? "c1" : null,
        company: company ? { taskRatingOptional: optional, obligationRatingOptional: optional } : null,
        ratings: ratedFor ? [{ workCompletedAt: ratedFor, createdAt: new Date("2026-12-31") }] : [],
        nestedUnderTaskId: null, nestedUnder: null, nestedFinishedAt: null, nestedTasks: [],
    }
}
/** An original task with the ones nested under it. */
function group(original: any, members: any[], finished = false) {
    original.nestedFinishedAt = finished ? new Date("2026-12-20") : null
    original.nestedTasks = members
    for (const member of members) Object.assign(member, { nestedUnderTaskId: "original", nestedUnder: original })
    return [original, ...members]
}
const rated = () => work("COMPLETED")
const leftUnrated = (more = {}) => work("COMPLETED", { unrated: IN_NOVEMBER, ...more })
const archived = (task: any) => has(tasksIn(true), task)
/** Which of them, by their place: a group's tasks hold each other. */
const which = (rows: any[], is: (row: any) => boolean) => rows.flatMap((row, i) => is(row) ? [i] : [])
const STATUSES = [...LISTED_STATUSES, ...ARCHIVED_STATUSES]

/** One of everything there can be. */
const everyTask = () => [
    ...STATUSES.map(status => work(status)),
    work("COMPLETED", { company: false }), leftUnrated(), leftUnrated({ optional: true }), leftUnrated({ company: false }),
    ...group(rated(), [rated(), work("REJECTED")], true),
    ...group(rated(), [rated(), leftUnrated()], true),
    ...group(work("AWAITING_RATING"), [rated()], true),
    ...group(rated(), [rated(), rated()]),
    ...group(rated(), [work("PENDING")]),
]

describe("what's in the archive", () => {
    it("has each task in the list or the archive, never both and never neither", () => {
        for (const task of everyTask()) expect([has(tasksIn(false), task), has(tasksIn(true), task)].filter(Boolean)).toHaveLength(1)
        for (const obligation of [...STATUSES, "ARCHIVED"].flatMap(status => [work(status), work(status, { company: false }), work(status, { optional: true })]).concat(leftUnrated(), leftUnrated({ optional: true })))
            expect([has(obligationsIn(false), obligation), has(obligationsIn(true), obligation)].filter(Boolean)).toHaveLength(1)
    })

    it("is work completed and rated, or rejected: approved work is still to be paid, and unrated work to be rated", () => {
        expect(STATUSES.filter(status => archived(work(status)))).toEqual(["COMPLETED", "REJECTED"])
        expect(STATUSES.filter(status => has(obligationsIn(true), work(status)))).toEqual(["COMPLETED", "REJECTED"])
    })

    it("keeps work completed without a rating in the list, awaiting it, till it's rated", () => {
        const old = leftUnrated()
        for (const [inList, waiting, completed] of [[tasksIn(false), TASKS_AWAITING_RATING, TASKS_COMPLETED], [obligationsIn(false), OBLIGATIONS_AWAITING_RATING, OBLIGATIONS_COMPLETED]])
            expect([has(inList, old), has(waiting, old), has(completed, old)]).toEqual([true, true, false])
        expect(shownStatus(old, false)).toBe("AWAITING_RATING")
        // As RatingService.rate leaves it: completed, and dated by when it was finished.
        const now = work("COMPLETED", { ratedFor: IN_NOVEMBER })
        for (const [inArchive, waiting, completed] of [[tasksIn(true), TASKS_AWAITING_RATING, TASKS_COMPLETED], [obligationsIn(true), OBLIGATIONS_AWAITING_RATING, OBLIGATIONS_COMPLETED]])
            expect([has(inArchive, now), has(waiting, now), has(completed, now)]).toEqual([true, false, true])
        // In the month it was finished, not the one it was rated in.
        for (const completedIn of [tasksCompletedIn, obligationsCompletedIn]) {
            expect([has(completedIn(NOVEMBER), old), has(completedIn(DECEMBER), old)]).toEqual([false, false])
            expect([has(completedIn(NOVEMBER), now), has(completedIn(DECEMBER), now)]).toEqual([true, false])
        }
    })

    it("has it completed where the company lets work complete without a rating", () => {
        const done = leftUnrated({ optional: true })
        expect([archived(done), has(TASKS_COMPLETED, done), has(TASKS_AWAITING_RATING, done), has(tasksCompletedIn(NOVEMBER), done)]).toEqual([true, true, false, true])
        expect([has(obligationsIn(true), done), has(OBLIGATIONS_AWAITING_RATING, done)]).toEqual([true, false])
        expect(shownStatus(done, true)).toBe("COMPLETED")
    })

    it("moves a task group as one, once it's finished and everything in it is over", () => {
        const where = (tasks: any[]) => [...new Set(tasks.map(archived))]
        expect(where(group(rated(), [rated(), work("REJECTED")], true))).toEqual([true])
        // Everything's rated, and nobody has finished the group.
        expect(where(group(rated(), [rated(), rated()]))).toEqual([false])
        // Finished with one still to rate, wherever in it.
        expect(where(group(rated(), [rated(), work("AWAITING_RATING")], true))).toEqual([false])
        expect(where(group(rated(), [rated(), leftUnrated()], true))).toEqual([false])
        expect(where(group(leftUnrated(), [rated()], true))).toEqual([false])
        expect(where(group(work("AWAITING_RATING"), [rated()], true))).toEqual([false])
    })
})

describe("a status picked", () => {
    it("finds every task that shows it, in a group too, so a number opens all it counted", () => {
        const tasks = everyTask()
        for (const status of STATUSES) {
            const shows = which(tasks, task => shownStatus(task, task.company?.taskRatingOptional) === status)
            expect(shows.length, status).toBeGreaterThan(0)
            expect(which(tasks, task => has(tasksWithStatus(status)!, task)), status).toEqual(shows)
        }
    })

    it("counts the same as the chart, from its counts by the database's status", () => {
        const tasks = everyTask()
        const counts = [...new Set(tasks.map(task => task.status))].map(status => ({ status, _count: tasks.filter(task => task.status === status).length }))
        for (const { status, _count } of countsAsShown(counts, tasks.filter(task => has(TASKS_LEFT_UNRATED, task)).length))
            expect(tasks.filter(task => has(tasksWithStatus(status)!, task)), status).toHaveLength(_count)
        // The company's own on the day it was decided: 77 completed, 29 of them unrated, and 31 waiting.
        expect(countsAsShown([{ status: "COMPLETED", _count: 77 }, { status: "PENDING", _count: 4 }, { status: "AWAITING_RATING", _count: 31 }], 29))
            .toEqual([{ status: "PENDING", _count: 4 }, { status: "AWAITING_RATING", _count: 60 }, { status: "COMPLETED", _count: 48 }])
        expect(countsAsShown([], 0).every(c => c._count === 0)).toBe(true)
    })

    it("finds an obligation as it shows, with one archived since under no status", () => {
        const obligations = [...STATUSES.map(status => work(status)), leftUnrated(), leftUnrated({ optional: true })]
        for (const status of STATUSES)
            expect(which(obligations, o => has(obligationsWithStatus(status), o)), status).toEqual(which(obligations, o => shownStatus(o, o.company.obligationRatingOptional) === status))
        expect(has(obligationsWithStatus("COMPLETED"), work("ARCHIVED"))).toBe(false)
    })

    it("Finished groups are the archive's groups alone, and a word that's no status finds nothing", () => {
        const tasks = everyTask()
        expect(which(tasks, task => has(tasksWithStatus(FINISHED)!, task))).toEqual(which(tasks, task => archived(task) && !!(task.nestedUnderTaskId || task.nestedTasks.length)))
        for (const word of ["NOT_RATED_YET", "nonsense"]) expect(tasksWithStatus(word)).toBeNull()
    })
})

describe("which view an address shows", () => {
    it("is the one asked for, unless the status or period picked is only in the other", () => {
        expect(showsArchive({})).toBe(false)
        expect(showsArchive({ archive: "1" })).toBe(true)
        for (const status of [...ARCHIVED_STATUSES, FINISHED]) expect(showsArchive({ status }), status).toBe(true)
        for (const status of [...LISTED_STATUSES, "OVERDUE", "DUE_WEEK"]) expect(showsArchive({ archive: "1", status }), status).toBe(false)
        for (const completed of ["month", "2026-12-01..2026-12-31"]) expect(showsArchive({ completed }), completed).toBe(true)
        expect(showsArchive({ completed: "nonsense" })).toBe(false)
    })

    it("opens the archive on the newest, with no In progress first to pick", () => {
        expect(listSortOf(null, null)).toBe("smart_asc")
        expect(listSortOf(null, null, true)).toBe("createdAt_desc")
        expect(listSortOf("smart", "asc", true)).toBe("createdAt_desc")
        expect(listSortOf("deadline", "asc", true)).toBe("deadline_asc")
        expect(sortsIn(true)).toEqual(sortsIn(false).filter(sort => sort !== "smart_asc"))
    })
})

describe("its words", () => {
    it("are in both languages", () => {
        expect([en.work_archive, ar.work_archive]).toEqual(["Archive", "الأرشيف"])
        for (const words of [en, ar]) for (const key of ["archive_search", "archive_search_list"] as const) expect(words[key]).toContain("{count}")
    })
})

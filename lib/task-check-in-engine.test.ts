import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { measureDay, type EnginePunch } from "./attendance/engine"
import type { ExpectedDay } from "./attendance/calendar"
import { stripComments } from "./strip-comments"

/**
 * A task's check-in in the day's reading (LATER_CHANGES_PLAN.md §7.24, 24a;
 * DESIGN.md, A task's check-in as attendance): on a working day it counts as
 * any fingerprint, so the day's check-in is the earliest of them all and its
 * check-out the latest, lateness, early leave and overtime included; on a
 * rest day, a holiday, leave or a mission it's left out, and the day is read
 * from its other punches.
 */

const WORK: ExpectedDay = { kind: "WORK", hours: { startMinutes: 540, endMinutes: 1020, breakMinutes: 60 }, versionId: "v1", overrideId: null }
const REST: ExpectedDay = { kind: "REST", versionId: "v1" }
const HOLIDAY: ExpectedDay = { kind: "HOLIDAY", holiday: { id: "h", date: "2026-10-04", name: "A holiday", isPaid: true, source: "PUBLIC" }, versionId: "v1" }
let n = 0
const device = (time: string): EnginePunch => ({ id: `d${++n}`, at: `2026-10-04T${time}:00`, direction: null })
const task = (time: string): EnginePunch => ({ id: `t${++n}`, at: `2026-10-04T${time}:00`, direction: null, fromTask: true })
const measure = (expected: ExpectedDay, punches: EnginePunch[], extra: Partial<Parameters<typeof measureDay>[0]> = {}) =>
    measureDay({ date: "2026-10-04", expected, punches, onLeave: false, suspended: false, ...extra })

describe("a task's check-in on a working day", () => {
    it("is the day's first fingerprint on a day with none, its lateness counted", () => {
        expect(measure(WORK, [task("10:00")])).toMatchObject({ status: "INCOMPLETE", firstIn: "2026-10-04T10:00:00", lateMinutes: 60 })
    })

    it("with another, the earliest is the check-in and the latest the check-out, overtime included", () => {
        expect(measure(WORK, [task("09:00"), device("11:00"), device("15:00"), task("19:00")])).toMatchObject({
            status: "PRESENT", firstIn: "2026-10-04T09:00:00", lastOut: "2026-10-04T19:00:00", lateMinutes: 0, overtimeMinutes: 120, punchCount: 4,
        })
        expect(measure(WORK, [task("10:00"), task("17:00")])).toMatchObject({ status: "PRESENT", lateMinutes: 60, workedMinutes: 420 })
    })
})

describe("a task's check-in on a day that isn't a working one", () => {
    it("is left out on a rest day or a holiday", () => {
        expect(measure(REST, [task("10:00"), task("12:00")])).toMatchObject({ status: "REST", punchCount: 0, overtimeMinutes: 0 })
        expect(measure(HOLIDAY, [task("10:00"), task("12:00")])).toMatchObject({ status: "HOLIDAY", punchCount: 0 })
        // A device's scans still read as work on a day off.
        expect(measure(REST, [device("10:00"), task("09:00"), device("12:00")])).toMatchObject({ status: "WORKED_REST_DAY", firstIn: "2026-10-04T10:00:00", overtimeMinutes: 120 })
    })

    it("is left out on leave or a mission", () => {
        expect(measure(WORK, [task("10:00")], { onLeave: true })).toMatchObject({ status: "LEAVE", punchCount: 0 })
        expect(measure(WORK, [task("10:00")], { mission: "DAYS" })).toMatchObject({ status: "MISSION", punchCount: 0 })
        // By hours, the day is read from its other punches only: with none, nothing came.
        expect(measure(WORK, [task("10:00")], { mission: "TO_END" })).toMatchObject({ status: "ABSENT", punchCount: 0 })
        expect(measure(WORK, [device("08:55"), task("16:00")], { mission: "FROM_START" })).toMatchObject({ punchCount: 1, lastOut: "2026-10-04T08:55:00" })
    })
})

describe("the day's reading is told which punches are a task's", () => {
    it("from the punch's source", () => {
        const service = stripComments(readFileSync("lib/services/attendance-engine.service.ts", "utf8"))
        expect(service).toContain(`select: { id: true, userId: true, punchAtLocal: true, direction: true, source: true },`)
        expect(service).toContain(`...(p.source === "TASK" ? { fromTask: true } : {})`)
    })
})

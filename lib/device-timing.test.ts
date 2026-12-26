import { describe, expect, it } from "vitest"
import type { DeviceKind } from "@/lib/device-notice"
import { batchesDue, DEFAULT_CHOICES, isQuiet, type DeviceChoices, type WaitingNotice } from "@/lib/device-timing"

const CAIRO = "Africa/Cairo"
/** 24 December 2026 in Cairo, two hours ahead of UTC. */
const at = (hhmm: string, day = 24) => new Date(`2026-12-${day}T${hhmm}:00+02:00`)
let ids = 0
const notice = (messageKey: string | null, createdAt: Date): WaitingNotice => ({ id: `n${++ids}`, messageKey, createdAt })
const due = (waiting: WaitingNotice[], now: Date, { choices = {}, last = {} }: { choices?: Partial<DeviceChoices>; last?: Partial<Record<DeviceKind, Date>> } = {}) =>
    batchesDue(waiting, { now, timeZone: CAIRO, choices: { ...DEFAULT_CHOICES, ...choices }, last: new Map(Object.entries(last) as [DeviceKind, Date][]) })
        .map(batch => [batch.kind, batch.notices.length])

describe("quiet hours", () => {
    it("run from 10 PM to 8 AM in the company's time zone, over midnight", () => {
        for (const [time, quiet] of [["21:59", false], ["22:00", true], ["03:00", true], ["07:59", true], ["08:00", false], ["12:00", false]] as const) {
            expect(isQuiet(at(time), CAIRO, DEFAULT_CHOICES), time).toBe(quiet)
        }
    })

    it("can be within one day, turned off, or of no length", () => {
        const afternoon = { ...DEFAULT_CHOICES, quietFrom: 14 * 60, quietTo: 16 * 60 }
        expect(isQuiet(at("15:00"), CAIRO, afternoon)).toBe(true)
        expect(isQuiet(at("16:00"), CAIRO, afternoon)).toBe(false)
        expect(isQuiet(at("23:00"), CAIRO, { ...DEFAULT_CHOICES, quietOn: false })).toBe(false)
        expect(isQuiet(at("23:00"), CAIRO, { ...DEFAULT_CHOICES, quietFrom: 480, quietTo: 480 })).toBe(false)
    })
})

describe("what goes to a person's devices now", () => {
    it("is what's new, with those of a kind waiting together as one", () => {
        const waiting = [notice("notice_obligation_given", at("10:00")), notice("notice_expense_sent", at("10:01")), notice("notice_task_assigned", at("10:02"))]
        expect(due(waiting, at("10:05"))).toEqual([["ASSIGNED_WORK", 2], ["DECISIONS", 1]])
    })

    it("isn't what stays in the bell, or a kind they turned off", () => {
        const waiting = [notice("notice_task_updated", at("10:00")), notice(null, at("10:00")), notice("notice_expense_sent", at("10:00"))]
        expect(due(waiting, at("10:05"), { choices: { kindsOff: ["DECISIONS"] } })).toEqual([])
    })

    it("holds the next of a kind until an hour after the last, and then sends them as one", () => {
        const waiting = [notice("notice_expense_sent", at("10:10")), notice("notice_dayoff_requested", at("10:50"))]
        const last = { DECISIONS: at("10:00") }
        expect(due(waiting, at("10:55"), { last })).toEqual([])
        expect(due(waiting, at("11:00"), { last })).toEqual([["DECISIONS", 2]])
        // Another kind's isn't held by it.
        expect(due([notice("notice_task_assigned", at("10:50"))], at("10:55"), { last })).toEqual([["ASSIGNED_WORK", 1]])
    })

    it("keeps the night's for the morning, as one", () => {
        const night = [notice("notice_obligation_given", at("22:30", 23)), notice("notice_obligation_given", at("05:00")), notice("notice_obligation_due", at("05:00"))]
        expect(due(night, at("05:05"))).toEqual([])
        expect(due(night, at("07:59"))).toEqual([])
        expect(due(night, at("08:00"))).toEqual([["ASSIGNED_WORK", 3]])
    })

    it("keeps for the morning what was held for its hour, or not yet gone, when the night began", () => {
        expect(due([notice("notice_expense_sent", at("21:40", 23))], at("22:30", 23), { last: { DECISIONS: at("21:30", 23) } })).toEqual([])
        expect(due([notice("notice_expense_sent", at("21:40", 23))], at("08:00"), { last: { DECISIONS: at("21:30", 23) } })).toEqual([["DECISIONS", 1]])
        const justBefore = [notice("notice_expense_sent", at("21:58", 23))]
        expect(due(justBefore, at("22:00", 23))).toEqual([])
        expect(due(justBefore, at("08:00"))).toEqual([["DECISIONS", 1]])
    })

    it("sends a check-in reminder and a client's security at any hour, each by itself", () => {
        expect(due([notice("notice_att_checkin_reminder", at("06:00"))], at("06:05"))).toEqual([["ATTENDANCE", 1]])
        const security = [notice("notice_portal_security_new_browser", at("23:00")), notice("notice_portal_security_password", at("23:01"))]
        expect(due(security, at("23:05"), { last: { CLIENT: at("22:59") } })).toEqual([["CLIENT", 1], ["CLIENT", 1]])
    })

    it("never sends one late: half an hour after it was due, it's in the bell alone", () => {
        const one = [notice("notice_expense_sent", at("10:00"))]
        expect(due(one, at("10:30"))).toEqual([["DECISIONS", 1]])
        expect(due(one, at("10:31"))).toEqual([])
        expect(due([notice("notice_expense_sent", at("03:00"))], at("08:31"))).toEqual([])
        expect(due([notice("notice_att_checkin_reminder", at("09:00"))], at("09:31"))).toEqual([])
        // Not yet written, by a clock that runs ahead.
        expect(due(one, at("09:59"))).toEqual([])
    })

    it("ends the quiet hours by the clock on the wall when it changes in the night", () => {
        // Egypt's clocks go forward at midnight on the last Friday of April.
        const night = [notice("notice_obligation_given", new Date("2026-04-23T21:00:00Z"))]
        const changed = isQuiet(new Date("2026-04-24T05:30:00Z"), CAIRO, DEFAULT_CHOICES)
        expect(changed).toBe(false)
        expect(due(night, new Date("2026-04-24T04:59:00Z"))).toEqual([])
        expect(due(night, new Date("2026-04-24T05:00:00Z"))).toEqual([["ASSIGNED_WORK", 1]])
    })

    it("doesn't bring back one that was too late when a newer one of its kind went", () => {
        const old = notice("notice_expense_sent", at("09:00"))
        const fresh = notice("notice_expense_sent", at("10:55"))
        expect(due([old, fresh], at("11:00"))).toEqual([["DECISIONS", 1]])
        const last = { DECISIONS: at("11:00") }
        expect(due([old], at("12:00"), { last })).toEqual([])
        // One written as that went is still waiting, and goes an hour after it.
        expect(due([old, notice("notice_expense_sent", at("10:59"))], at("12:00"), { last })).toEqual([["DECISIONS", 1]])
    })

    it("ends with the hour the clocks skip, for quiet hours that end inside it", () => {
        // Cairo goes from midnight straight to 1:00, 22:00 UTC: 00:30 never comes that night.
        const choices = { quietTo: 30 }
        for (const written of ["2026-04-23T21:00:00Z", "2026-04-23T21:45:00Z"]) {
            const night = [notice("notice_obligation_given", new Date(written))]
            expect(due(night, new Date("2026-04-23T21:59:00Z"), { choices }), written).toEqual([])
            expect(due(night, new Date("2026-04-23T22:05:00Z"), { choices }), written).toEqual([["ASSIGNED_WORK", 1]])
        }
    })

    it("lets nothing be lost when the clocks go back, for quiet hours that end in the hour that comes twice", () => {
        // Cairo goes from midnight back to 11 PM, 21:00 UTC, on 30 October 2026: 11:30 PM comes at 20:30 and 21:30.
        const night = [notice("notice_obligation_given", new Date("2026-10-29T20:00:00Z"))]
        const choices = { quietTo: 23 * 60 + 30 }
        expect(due(night, new Date("2026-10-29T20:25:00Z"), { choices })).toEqual([])
        expect(due(night, new Date("2026-10-29T20:30:00Z"), { choices })).toEqual([["ASSIGNED_WORK", 1]])
        expect(due(night, new Date("2026-10-29T21:10:00Z"), { choices })).toEqual([])
    })
})

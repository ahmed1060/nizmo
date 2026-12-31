import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { AttendanceExceptionService as Exceptions } from "@/lib/services/attendance-exception.service"
import { AttendancePunchService as Punches } from "@/lib/services/attendance-punch.service"
import { AttendanceCalendarService as Calendar } from "@/lib/services/attendance-calendar.service"
import { AttendancePolicyService as Policy } from "@/lib/services/attendance-policy.service"
import { STANDARD_OFFICE } from "@/lib/attendance/policy"

/**
 * Daily exceptions against a real Postgres built from the migrations (§13.1):
 * what needs a decision, and what excusing or accepting it does to the day.
 *
 * The clock is held at 09:00 on Tuesday 20 October 2026 in Cairo (+03:00).
 * The office works Sunday to Thursday, 09:00–17:00, with an hour's break.
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

const BEFORE_ROLES = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId", "teamLeaderId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1', NULL),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1', NULL);
`

const NOW = new Date("2026-10-20T06:00:00Z")
const refusal = (code: string) => expect.objectContaining({ message: code })
const ALL = { kind: "COMPANY" } as const
const NONE = { permissions: null, missing: null, unmatched: false }

describe.skipIf(!ADMIN_URL)("daily exceptions, in Postgres", () => {
    const dbName = `exception_test_${Date.now()}`
    let db: Client

    beforeAll(async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: NOW })
        const admin = new Client({ connectionString: ADMIN_URL })
        await admin.connect()
        await admin.query(`CREATE DATABASE ${dbName}`)
        await admin.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const m of MIGRATIONS) {
            await db.query(sql(m))
            if (m === "20260920000000_team_leader") await db.query(BEFORE_ROLES)
        }
        process.env.POSTGRES_PRISMA_URL = url.toString()

        // 9,300.00 a month: 300.00 a day in October.
        await db.query(`INSERT INTO "SalaryChange"(id, "userId", "monthlyAmount", "effectiveFrom") VALUES ('s1', 'e1', 9300, '2026-01-01T00:00:00Z')`)
        await Calendar.createSchedule("c1", { name: "Office", version: { effectiveFrom: "2026-10-01", startMinutes: 540, endMinutes: 1020, breakMinutes: 60 } }, "a1")
        await Policy.saveVersion("c1", { effectiveFrom: "2026-10-01", body: STANDARD_OFFICE }, "a1")
        for (const [at, direction] of [
            ["2026-10-01T09:00", "IN"], ["2026-10-01T17:00", "OUT"],
            ["2026-10-04T09:40", "IN"], ["2026-10-04T17:00", "OUT"], // late 40: the first free one
            ["2026-10-05T09:05", "IN"], ["2026-10-05T17:00", "OUT"], // late 5: within grace
            // 6 October is Armed Forces Day, a public holiday.
            ["2026-10-07T09:45", "IN"], ["2026-10-07T17:00", "OUT"], // late 45: the second free one
            ["2026-10-08T10:00", "IN"], ["2026-10-08T17:00", "OUT"], // late 60: charged half a day
            ["2026-10-11T09:00", "IN"],                              // forgot to punch out
            ["2026-10-12T09:00", "IN"], ["2026-10-12T19:00", "OUT"], // two hours' overtime, waiting
        ] as const) await Punches.addManual("c1", { userId: "e1", at, direction, note: "terminal down" }, "a1")
    }, 180_000)

    afterAll(async () => {
        vi.useRealTimers()
        await (await import("@/lib/prisma")).prisma.$disconnect()
        await db?.end()
        const admin = new Client({ connectionString: ADMIN_URL })
        await admin.connect()
        await admin.query(`DROP DATABASE IF EXISTS ${dbName}`)
        await admin.end()
    })

    const day = async (date: string) => (await db.query(`SELECT * FROM "AttendanceDay" WHERE "userId" = 'e1' AND date = $1`, [date])).rows[0]
    const list = () => Exceptions.list("c1", { from: "2026-10-01", to: "2026-10-19" }, ALL, NONE)
    const dates = (rows: { userId: string; date: string }[], userId = "e1") => rows.filter(r => r.userId === userId).map(r => r.date).sort()

    it("lists only what needs a decision: lateness that counts, absences, a missing punch, overtime waiting", async () => {
        const out = await list()
        // Lateness within grace is not an exception; the free ones are, since they count.
        expect(dates(out.late)).toEqual(["2026-10-04", "2026-10-07", "2026-10-08"])
        expect(dates(out.incomplete)).toEqual(["2026-10-11"])
        expect(dates(out.overtime)).toEqual(["2026-10-12"])
        expect(dates(out.absent)).toEqual(["2026-10-13", "2026-10-14", "2026-10-15", "2026-10-18", "2026-10-19"])
        expect(out.counts).toMatchObject({ late: 3, early: 0, incomplete: 1, overtime: 1, permissions: null, missing: null, unmatched: null })
    })

    it("reads each kind with a bounded query, and says when there are more than it shows (review on #15)", async () => {
        const out = await Exceptions.list("c1", { from: "2026-10-01", to: "2026-10-19" }, ALL, NONE, 2)
        expect(dates(out.late)).toEqual(["2026-10-07", "2026-10-08"])
        expect(out.capped).toMatchObject({ late: true, incomplete: false, overtime: false })
        expect(out.counts.late).toBe(2)
    })

    it("lists one person's alone, and nobody outside whom the viewer sees", async () => {
        const of = (userId: string, visible: Parameters<typeof Exceptions.list>[2]) => Exceptions.list("c1", { from: "2026-10-01", to: "2026-10-19", userId }, visible, NONE)
        const ehab = await of("e1", ALL)
        expect(dates(ehab.late)).toEqual(["2026-10-04", "2026-10-07", "2026-10-08"])
        expect(ehab.counts).toMatchObject({ late: 3, incomplete: 1, overtime: 1, absent: 5 })
        const amal = await of("a1", ALL)
        expect(dates(amal.late, "e1")).toEqual([])
        expect(dates(amal.absent, "e1")).toEqual([])
        // Ehab is in nobody's team, so a leader who asks for that person by id is given nothing.
        const leader = await of("e1", { kind: "TEAM", leaderId: "a1" })
        expect(leader.counts).toMatchObject({ late: 0, incomplete: 0, overtime: 0, absent: 0 })
    })

    it("excuses lateness with a reason: not charged, recorded as excused, off the list", async () => {
        expect(await day("2026-10-08")).toMatchObject({ lateMinutes: 60, deductionMinor: 15000 })
        await expect(Exceptions.decide("c1", { userId: "e1", date: "2026-10-08", subject: "LATENESS", outcome: "EXCUSED" }, "a1")).rejects.toEqual(refusal("REASON_REQUIRED"))
        await expect(Exceptions.decide("c1", { userId: "e1", date: "2026-10-08", subject: "LATENESS", outcome: "EXCUSED", reason: "x" }, "e1")).rejects.toEqual(refusal("CANNOT_CORRECT_OWN"))
        await Exceptions.decide("c1", { userId: "e1", date: "2026-10-08", subject: "LATENESS", outcome: "EXCUSED", reason: "Metro strike" }, "a1")
        expect(await day("2026-10-08")).toMatchObject({ lateMinutes: 0, excusedMinutes: 60, deductionMinor: 0 })
        const out = await list()
        expect(dates(out.late)).toEqual(["2026-10-04", "2026-10-07"])
        expect(out.decided.map(d => [d.date, d.subject, d.outcome, d.reason])).toEqual([["2026-10-08", "LATENESS", "EXCUSED", "Metro strike"]])
    })

    it("excuses an absence — still an absence, charged nothing — or accepts one as charged", async () => {
        await Exceptions.decide("c1", { userId: "e1", date: "2026-10-13", subject: "ABSENCE", outcome: "EXCUSED", reason: "Hospital, note seen" }, "a1")
        expect(await day("2026-10-13")).toMatchObject({ status: "ABSENT", deductionMinor: 0 })
        await Exceptions.decide("c1", { userId: "e1", date: "2026-10-14", subject: "ABSENCE", outcome: "ACCEPTED" }, "a1")
        expect(await day("2026-10-14")).toMatchObject({ status: "ABSENT", deductionMinor: 30000 })
        expect(dates((await list()).absent)).toEqual(["2026-10-15", "2026-10-18", "2026-10-19"])
    })

    it("decides only an exception that is there: not a day in advance, not lateness that wasn't (review on #15)", async () => {
        await expect(Exceptions.decide("c1", { userId: "e1", date: "2026-10-27", subject: "ABSENCE", outcome: "EXCUSED", reason: "In advance" }, "a1")).rejects.toEqual(refusal("NOTHING_TO_DECIDE"))
        // The 1st was on time: no lateness to excuse, and not an absence either.
        await expect(Exceptions.decide("c1", { userId: "e1", date: "2026-10-01", subject: "LATENESS", outcome: "EXCUSED", reason: "x" }, "a1")).rejects.toEqual(refusal("NOTHING_TO_DECIDE"))
        await expect(Exceptions.decide("c1", { userId: "e1", date: "2026-10-01", subject: "ABSENCE", outcome: "ACCEPTED" }, "a1")).rejects.toEqual(refusal("NOTHING_TO_DECIDE"))
        // A decision already made can be changed: the 13th's excuse, accepted instead.
        await Exceptions.decide("c1", { userId: "e1", date: "2026-10-13", subject: "ABSENCE", outcome: "ACCEPTED" }, "a1")
        await Exceptions.decide("c1", { userId: "e1", date: "2026-10-13", subject: "ABSENCE", outcome: "EXCUSED", reason: "Hospital, note seen" }, "a1")
    })

    it("can be withdrawn: the day is charged as measured, and listed again", async () => {
        const { rows: [d] } = await db.query(`SELECT id FROM "AttendanceDayDecision" WHERE date = '2026-10-08'`)
        await expect(Exceptions.withdraw(d.id, "e1")).rejects.toEqual(refusal("CANNOT_CORRECT_OWN"))
        await Exceptions.withdraw(d.id, "a1")
        expect(await day("2026-10-08")).toMatchObject({ lateMinutes: 60, deductionMinor: 15000 })
        expect(dates((await list()).late)).toEqual(["2026-10-04", "2026-10-07", "2026-10-08"])
    })

    it("counts what waits on the other tabs, for whoever decides it", async () => {
        await db.query(`INSERT INTO "AttendancePunch"(id, "companyId", source, "sourceKey", "hardwareUserId", "punchAtLocal", "punchAt", "resolvedWithTimeZone")
            VALUES ('u1', 'c1', 'IMPORT', 'u1', '77', '2026-10-05 09:00', '2026-10-05 06:00', 'Africa/Cairo')`)
        await db.query(`INSERT INTO "PermissionRequest"(id, "companyId", "userId", date, type, "startMinutes", "endMinutes", minutes, reason) VALUES ('pr1', 'c1', 'e1', '2026-10-22', 'MIDDAY', 720, 780, 60, 'x')`)
        const out = await Exceptions.list("c1", { from: "2026-10-01", to: "2026-10-19" }, ALL, { permissions: ALL, missing: ALL, unmatched: true })
        expect(out.counts).toMatchObject({ permissions: 1, missing: 0, unmatched: 1 })
    })

    it("tells the person when a recent day becomes absent or has a punch missing, once (§13.4)", async () => {
        // The 20th: the 17th on is recent. Ehab's 18th and 19th were absent;
        // the 11th's missing punch and the earlier absences are older.
        const told = async () => (await db.query(`SELECT "messageKey", "messageParams"->'date'->>'date' AS d FROM "Notification" WHERE "userId" = 'e1' AND type = 'ATTENDANCE_DAY' ORDER BY 2, "createdAt"`)).rows
        expect(await told()).toEqual([
            { messageKey: "notice_att_day_absent", d: "2026-10-18T00:00:00.000Z" },
            { messageKey: "notice_att_day_absent", d: "2026-10-19T00:00:00.000Z" },
        ])
        // Rebuilding the month finds them absent already, and says nothing more.
        const { AttendanceEngineService } = await import("@/lib/services/attendance-engine.service")
        await db.query(`UPDATE "AttendanceDay" SET "inputsHash" = 'stale' WHERE "userId" = 'e1'`)
        await AttendanceEngineService.recomputeMonth("c1", "2026-10")
        expect(await told()).toHaveLength(2)
        // A punch in on the 19th with none out: incomplete now, and told.
        await Punches.addManual("c1", { userId: "e1", at: "2026-10-19T09:00", direction: "IN", note: "terminal down" }, "a1")
        expect((await told()).map(x => x.messageKey)).toEqual(["notice_att_day_absent", "notice_att_day_absent", "notice_att_day_incomplete"])
    })

    describe("an absence turned into leave (§13.1, mark-leave)", () => {
        const LEAVE = { userId: "e1", date: "2026-10-15", type: "SICK", days: 1, from: "CREDIT", reason: "Sent a doctor's note" } as const
        const mark = async (more: Record<string, unknown> = {}) => (await import("@/lib/services/attendance-absence-leave.service")).AttendanceAbsenceLeaveService.mark("c1", { ...LEAVE, ...more } as any, "a1")
        const credit = async () => (await db.query(`SELECT "dayOffCredit" AS n FROM "User" WHERE id = 'e1'`)).rows[0].n
        const leave = async () => (await db.query(`SELECT id, type, status, "daysDeducted", "deductionType" FROM "DayOffRequest" WHERE "userId" = 'e1' AND status = 'APPROVED'`)).rows
        const taken = async () => (await db.query(`SELECT COALESCE(SUM(amount), 0)::float AS n FROM "SalaryAdjustment" WHERE "userId" = 'e1' AND source = 'DAY_OFF' AND status = 'ACTIVE'`)).rows[0].n
        const all = () => Exceptions.list("c1", { from: "2026-10-01", to: "2026-10-19" }, ALL, { ...NONE, leave: () => true })

        it("is leave, charged nothing, off the list and under Decided, with the day off the balance", async () => {
            await db.query(`UPDATE "User" SET "dayOffCredit" = 2 WHERE id = 'e1'`)
            expect((await all()).absent.find(d => d.date === "2026-10-15" && d.userId === "e1")?.leave).toEqual({ credit: 2, asked: null })
            const { id } = await mark()
            expect(await day("2026-10-15")).toMatchObject({ status: "LEAVE", deductionMinor: 0 })
            expect(await credit()).toBe(1)
            expect(await leave()).toEqual([{ id, type: "SICK", status: "APPROVED", daysDeducted: 1, deductionType: "CREDIT" }])
            const out = await all()
            expect(dates(out.absent)).not.toContain("2026-10-15")
            expect(out.decided.find(d => d.id === id)?.leave).toEqual({ type: "SICK", days: 1, from: "CREDIT" })
            // Decided once, and not another way while it's leave.
            await expect(mark()).rejects.toEqual(refusal("NOTHING_TO_DECIDE"))
            await expect(Exceptions.decide("c1", { userId: "e1", date: "2026-10-15", subject: "ABSENCE", outcome: "ACCEPTED" }, "a1")).rejects.toEqual(refusal("NOTHING_TO_DECIDE"))
        })

        it("is an absence again once undone, with the day back on the balance", async () => {
            const [{ id }] = await leave()
            await Exceptions.withdraw(id, "a1")
            expect(await day("2026-10-15")).toMatchObject({ status: "ABSENT", deductionMinor: 30000 })
            expect([await credit(), await leave()]).toEqual([2, []])
            expect(dates((await all()).absent)).toContain("2026-10-15")
        })

        it("comes out of the salary instead, and goes back", async () => {
            const { id } = await mark({ from: "SALARY", days: 0.5 })
            expect([await taken(), await credit()]).toEqual([0.5, 2])
            await Exceptions.withdraw(id, "a1")
            expect([await taken(), await leave()]).toEqual([0, []])
        })

        it("comes out of the year the day is in, once that year is closed, and goes back to it (LATER_CHANGES_PLAN.md §7.81)", async () => {
            const last = async () => (await db.query(`SELECT "remainingCredit" AS n FROM "DayOffCreditSnapshot" WHERE "userId" = 'e1' AND year = 2026`)).rows[0].n
            // Taken while the year was open, closed since: what was left then is what the snapshot has.
            const { id: before } = await mark()
            await db.query(`INSERT INTO "DayOffCreditSnapshot"(id, "userId", year, "baseCredit", "remainingCredit") VALUES ('snap1', 'e1', 2026, 21, 1)`)
            await db.query(`UPDATE "User" SET "dayOffCredit" = 21 WHERE id = 'e1'`)
            await Exceptions.withdraw(before, "a1")
            expect([await last(), await credit()]).toEqual([2, 21])
            // Turned into leave after it closed: the old year's, never the new one's.
            expect((await all()).absent.find(d => d.date === "2026-10-15" && d.userId === "e1")?.leave?.credit).toBe(2)
            const { id: after } = await mark()
            expect([await last(), await credit()]).toEqual([1, 21])
            await Exceptions.withdraw(after, "a1")
            expect([await last(), await credit()]).toEqual([2, 21])
            await expect(mark({ days: 3 })).rejects.toEqual(refusal("INSUFFICIENT_CREDIT"))
            await db.query(`DELETE FROM "DayOffCreditSnapshot" WHERE id = 'snap1'`)
            await db.query(`UPDATE "User" SET "dayOffCredit" = 2 WHERE id = 'e1'`)
        })

        it("is refused for more than the balance holds, and beside leave they asked for, with nothing kept", async () => {
            await expect(mark({ days: 3 })).rejects.toEqual(refusal("INSUFFICIENT_CREDIT"))
            await db.query(`INSERT INTO "DayOffRequest"(id, "userId", type, status, date, "endDate", "updatedAt") VALUES ('ask1', 'e1', 'REGULAR', 'PENDING', '2026-10-14', '2026-10-16', now())`)
            await expect(mark()).rejects.toEqual(refusal("DAY_HAS_LEAVE_REQUEST"))
            expect((await all()).absent.find(d => d.date === "2026-10-15" && d.userId === "e1")?.leave?.asked).toMatchObject({ id: "ask1", from: "2026-10-14", to: "2026-10-16" })
            await db.query(`DELETE FROM "DayOffRequest" WHERE id = 'ask1'`)
            expect([await credit(), await leave(), await day("2026-10-15")]).toMatchObject([2, [], { status: "ABSENT" }])
            const { rows } = await db.query(`SELECT id FROM "AttendanceDayDecision" WHERE date = '2026-10-15'`)
            expect(rows).toEqual([])
        })
    })

    it("is refused in a month whose payroll is approved", async () => {
        await db.query(`INSERT INTO "PayrollRun"(id, "companyId", month, year, status, "payrollDay", "updatedAt") VALUES ('run10', 'c1', 10, 2026, 'APPROVED', 25, now())`)
        await expect(Exceptions.decide("c1", { userId: "e1", date: "2026-10-15", subject: "ABSENCE", outcome: "ACCEPTED" }, "a1")).rejects.toEqual(refusal("PAYROLL_MONTH_LOCKED"))
        const { AttendanceAbsenceLeaveService } = await import("@/lib/services/attendance-absence-leave.service")
        await expect(AttendanceAbsenceLeaveService.mark("c1", { userId: "e1", date: "2026-10-15", type: "SICK", days: 0, from: "CREDIT", reason: "Late" }, "a1")).rejects.toEqual(refusal("PAYROLL_MONTH_LOCKED"))
    })
})

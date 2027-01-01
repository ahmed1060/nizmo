import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { PayrollRunService as Payroll } from "@/lib/services/payroll-run.service"
import { AttendancePunchService as Punches } from "@/lib/services/attendance-punch.service"
import { AttendanceCalendarService as Calendar } from "@/lib/services/attendance-calendar.service"
import { AttendancePolicyService as Policy } from "@/lib/services/attendance-policy.service"
import { AttendanceExceptionService as Exceptions } from "@/lib/services/attendance-exception.service"
import { AttendanceEngineService as Engine } from "@/lib/services/attendance-engine.service"
import { AttendanceRequestService as Requests } from "@/lib/services/attendance-request.service"
import { STANDARD_OFFICE } from "@/lib/attendance/policy"
import { addDays, weekdayOf } from "@/lib/attendance/calendar"

/**
 * Payroll waits for every decision of its month, against a real Postgres
 * built from the migrations (LATER_CHANGES_PLAN.md §7.85; ATTENDANCE_PLAN.md §6.9,
 * §12.1, round 10, decision 14, PR 276): while a day is incomplete or a
 * departure to confirm, lateness or an absence isn't reviewed, or a request
 * or an expense waits, its payroll can't be approved, and nothing of it is
 * decided by approving. The register lists them.
 *
 * Attendance reaches payroll from October 2026; approved on 3 November.
 * Ehab works 09:00–17:00 every working day but the 4th, scanned in at 09:40
 * and never out, and the 5th, gone at 13:30, three and a half hours early.
 * He has permission hours and a missing punch asked for and not decided,
 * and two hours' overtime on the 8th nobody approved. September, before
 * attendance reaches payroll, has an incomplete day of his too.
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

const NOW = new Date("2026-11-03T06:00:00Z")
const SESSION = { user: { id: "a1", role: "ADMIN" } }

describe.skipIf(!ADMIN_URL)("payroll waits for every decision of its month, in Postgres", () => {
    const dbName = `payroll_waits_test_${Date.now()}`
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

        await db.query(`INSERT INTO "SalaryChange"(id, "userId", "monthlyAmount", "effectiveFrom") VALUES
            ('s1', 'e1', 9300, '2026-01-01T00:00:00Z'), ('s2', 'a1', 15000, '2026-01-01T00:00:00Z')`)
        await db.query(`INSERT INTO "EmploymentEvent"(id, "userId", type, "effectiveFrom") VALUES
            ('h1', 'e1', 'HIRED', '2026-01-01T00:00:00Z'), ('h2', 'a1', 'HIRED', '2026-01-01T00:00:00Z')`)
        await Calendar.createSchedule("c1", { name: "Office", version: { effectiveFrom: "2026-09-01", startMinutes: 540, endMinutes: 1020, breakMinutes: 60 } }, "a1")
        await Policy.saveVersion("c1", { effectiveFrom: "2026-09-01", body: STANDARD_OFFICE }, "a1")
        await db.query(`UPDATE "Company" SET "attendancePayrollFrom" = '2026-10-01' WHERE id = 'c1'`)

        const { rows: holidays } = await db.query(`SELECT to_char(date, 'YYYY-MM-DD') AS d FROM "PublicHoliday" WHERE date BETWEEN '2026-09-01' AND '2026-10-31'`)
        const off = new Set(holidays.map(h => h.d))
        const special: Record<string, string[]> = {
            "2026-09-30": ["09:00"],          // one scan, before attendance reaches payroll
            "2026-10-04": ["09:40"],          // one scan: incomplete
            "2026-10-05": ["09:00", "13:30"], // three and a half hours early: a departure to confirm
            "2026-10-08": ["09:00", "19:00"], // two hours' overtime, never decided
        }
        const rows: string[][] = [["AC-No.", "Check Time"]]
        for (let d = "2026-09-01"; d <= "2026-10-31"; d = addDays(d, 1)) {
            if (![0, 1, 2, 3, 4].includes(weekdayOf(d)) || off.has(d)) continue
            const dmy = (t: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} ${t}`
            rows.push(["2", dmy("09:00")], ["2", dmy("17:00")])
            for (const t of special[d] ?? ["09:00", "17:00"]) rows.push(["1", dmy(t)])
        }
        await Punches.mapCode("c1", { code: "1", userId: "e1" }, "a1")
        await Punches.mapCode("c1", { code: "2", userId: "a1" }, "e1")
        await Punches.importRows("c1", { name: "autumn.csv", hash: "autumn", rows }, { dateOrder: "DMY" }, "a1", true)

        await ask()
    }, 180_000)

    /** Asked for and not decided: permission hours on the 6th, a missing punch on the 7th. */
    const ask = async () => {
        await db.query(`INSERT INTO "PermissionRequest"(id, "companyId", "userId", date, type, "startMinutes", "endMinutes", minutes, reason) VALUES
            ('p1', 'c1', 'e1', '2026-10-06', 'MIDDAY', 720, 780, 60, 'Bank')`)
        await db.query(`INSERT INTO "MissingPunchRequest"(id, "companyId", "userId", date, "claimedAt", direction, reason) VALUES
            ('m1', 'c1', 'e1', '2026-10-07', '2026-10-07 17:05:00', 'OUT', 'Forgot')`)
    }

    afterAll(async () => {
        vi.useRealTimers()
        await (await import("@/lib/prisma")).prisma.$disconnect()
        await db?.end()
        const admin = new Client({ connectionString: ADMIN_URL })
        await admin.connect()
        await admin.query(`DROP DATABASE IF EXISTS ${dbName}`)
        await admin.end()
    })

    const status = async () => (await db.query(`SELECT status FROM "PayrollRun" WHERE "companyId" = 'c1' AND year = 2026 AND month = 10`)).rows[0]?.status ?? null
    const day = async (date: string) => (await db.query(`SELECT status, "overtimeStatus" FROM "AttendanceDay" WHERE "userId" = 'e1' AND date = $1`, [date])).rows[0]

    it("lists on the register the days to settle, with what each waits on and its scans, and the requests not yet decided", async () => {
        const view = await Payroll.view("c1", 2026, 10)
        expect(view.toSettle).toEqual({
            count: 2,
            byStatus: { INCOMPLETE: 1, TO_CONFIRM: 1 },
            days: [
                { userId: "e1", name: "Ehab One", nameAr: null, date: "2026-10-04", status: "INCOMPLETE", firstIn: "2026-10-04T09:40:00.000Z", lastOut: null },
                { userId: "e1", name: "Ehab One", nameAr: null, date: "2026-10-05", status: "TO_CONFIRM", firstIn: "2026-10-05T09:00:00.000Z", lastOut: "2026-10-05T13:30:00.000Z" },
            ],
            requests: { overtime: 1, leave: 0, permissions: 1, missions: 0, missing: 1, checkIns: 0, phones: 0, advances: 0 },
            nizmoCheckIns: 0, unreviewed: [], expenses: 0, unmatched: 0,
        })
    })

    it("names each day's person, and each on the register, in Arabic too, or none (LATER_CHANGES_PLAN.md §3.1, 8m)", async () => {
        await db.query(`UPDATE "User" SET "firstNameAr" = 'إيهاب', "lastNameAr" = 'واحد' WHERE id = 'e1'`)
        // Nadia was hired, with no salary on record, so payroll can't work her out.
        await db.query(`INSERT INTO "User"(id, email, password, "firstName", "lastName", "firstNameAr", "lastNameAr", role, "roleId", "lastDayOffResetYear", username, "companyId") SELECT 'n1', 'n1@x', 'p', 'Nadia', 'New', 'نادية', 'جديدة', 'EMPLOYEE', id, 2026, 'n1', 'c1' FROM "Role" WHERE "companyId" = 'c1' AND "builtIn" = 'EMPLOYEE'`)
        await db.query(`INSERT INTO "EmploymentEvent"(id, "userId", type, "effectiveFrom") VALUES ('h-n1', 'n1', 'HIRED', '2026-01-01T00:00:00Z')`)
        try {
            const view = await Payroll.view("c1", 2026, 10)
            expect(view.toSettle?.days.map(d => d.nameAr)).toEqual(["إيهاب واحد", "إيهاب واحد"])
            expect(view.register.entries.find(x => x.userId === "e1")).toMatchObject({ name: "Ehab One", nameAr: "إيهاب واحد" })
            expect(view.register.entries.find(x => x.userId === "a1")).toMatchObject({ name: "Amal One", nameAr: null })
            expect(view.refused).toEqual([expect.objectContaining({ userId: "n1", name: "Nadia New", nameAr: "نادية جديدة" })])
        } finally {
            await db.query(`DELETE FROM "EmploymentEvent" WHERE id = 'h-n1'`)
            await db.query(`DELETE FROM "User" WHERE id = 'n1'`)
            await db.query(`UPDATE "User" SET "firstNameAr" = NULL, "lastNameAr" = NULL WHERE id = 'e1'`)
        }
    })

    it("refuses to approve while they wait, naming whose they are, and changes nothing", async () => {
        const out = await Payroll.approve("c1", 2026, 10, SESSION)
        expect(out).toEqual({ refusal: expect.objectContaining({ code: "DAYS_TO_SETTLE", names: ["Ehab One"] }) })
        expect(await status()).toBeNull()
        // Overtime nobody decided is never rejected by approving.
        expect((await day("2026-10-08")).overtimeStatus).toBe("PENDING")
    })

    it("refuses a day whose stored row was out of date too, found inside approval's transaction, and keeps its recompute", async () => {
        // No request waits while the transaction's own checks are tried: one would refuse the month before it starts (Codex on PR 682).
        await db.query(`DELETE FROM "PermissionRequest"`)
        await db.query(`DELETE FROM "MissingPunchRequest"`)
        await Requests.decideOvertime("c1", { userId: "e1", date: "2026-10-08", status: "REJECTED" }, "a1")
        await Exceptions.decide("c1", { userId: "e1", date: "2026-10-04", subject: "INCOMPLETE", outcome: "ACCEPTED", reason: "Went home ill" }, "a1")
        await Exceptions.decide("c1", { userId: "e1", date: "2026-10-05", subject: "EARLY_LEAVE", outcome: "ACCEPTED" }, "a1")
        expect((await Payroll.view("c1", 2026, 10)).toSettle?.count).toBe(0)
        // The 11th's scan out gone, its day not worked out again: stored, it's still present.
        await db.query(`DELETE FROM "AttendancePunch" WHERE id = (SELECT id FROM "AttendancePunch" WHERE "userId" = 'e1' AND "punchAtLocal" >= '2026-10-11' AND "punchAtLocal" < '2026-10-12' ORDER BY "punchAtLocal" DESC LIMIT 1)`)
        expect((await day("2026-10-11")).status).toBe("PRESENT")

        const out = await Payroll.approve("c1", 2026, 10, SESSION)
        expect(out).toEqual({ refusal: expect.objectContaining({ code: "DAYS_TO_SETTLE", names: ["Ehab One"] }) })
        expect(await status()).toBeNull()
        expect((await day("2026-10-11")).status).toBe("INCOMPLETE")
        expect((await Payroll.view("c1", 2026, 10)).toSettle?.days.map(d => d.date)).toEqual(["2026-10-11"])
    })

    it("checks the register being approved, not the one read before: someone on it since is refused too, and nothing is kept (review on PR 276)", async () => {
        await Exceptions.decide("c1", { userId: "e1", date: "2026-10-11", subject: "INCOMPLETE", outcome: "EXCUSED", reason: "At a client" }, "a1")
        // As if Amal were put back on the payroll between the register read
        // before approving and the one approved: the first leaves her out.
        const compute = Payroll.compute.bind(Payroll)
        const spy = vi.spyOn(Payroll, "compute").mockImplementationOnce(async (...args: Parameters<typeof Payroll.compute>) => {
            const out = await compute(...args)
            return { ...out, register: { ...out.register, entries: out.register.entries.filter(e => e.userId !== "a1") } }
        })
        // Her scan out on the 12th gone, her day not worked out again.
        const { rows: [gone] } = await db.query(`SELECT row_to_json(p) AS row FROM "AttendancePunch" p WHERE "userId" = 'a1' AND "punchAtLocal" >= '2026-10-12' AND "punchAtLocal" < '2026-10-13' ORDER BY "punchAtLocal" DESC LIMIT 1`)
        await db.query(`DELETE FROM "AttendancePunch" WHERE id = $1`, [gone.row.id])
        try {
            const out = await Payroll.approve("c1", 2026, 10, SESSION)
            // Undone, the register read again can't show her day: the refusal carries it (review on PR 276).
            expect(out).toEqual({ refusal: expect.objectContaining({
                code: "DAYS_TO_SETTLE", names: ["Amal One"],
                waiting: expect.objectContaining({ count: 1, byStatus: { INCOMPLETE: 1, TO_CONFIRM: 0 }, days: [expect.objectContaining({ name: "Amal One", date: "2026-10-12", status: "INCOMPLETE", firstIn: "2026-10-12T09:00:00.000Z" })] }),
            }) })
        } finally {
            spy.mockRestore()
            await db.query(`INSERT INTO "AttendancePunch" SELECT * FROM json_populate_record(NULL::"AttendancePunch", $1)`, [JSON.stringify(gone.row)])
        }
        // Refused once the register to approve was built: all of it undone.
        expect(await status()).toBeNull()
        expect((await db.query(`SELECT status FROM "AttendanceDay" WHERE "userId" = 'a1' AND date = '2026-10-12'`)).rows[0].status).toBe("PRESENT")
    })

    it("blocks approval on a pending check-in linked to its task, then clears it once marked Wrong", async () => {
        const { prisma } = await import("@/lib/prisma")
        const entry = { type: "LOCATION_ADDED", date: "2026-10-08T04:00:00.000Z", authorId: "e1", attendance: true }
        const task = await prisma.task.create({
            data: { title: "Visit the warehouse", description: "Stock check", status: "IN_PROGRESS", companyId: "c1", createdBy: "a1", deadline: NOW, comments: [entry] },
        })
        try {
            const waiting = { taskId: task.id, taskTitle: task.title, userId: "e1", name: "Ehab One", date: "2026-10-08" }
            expect((await Payroll.view("c1", 2026, 10)).toSettle).toMatchObject({ count: 1, taskCheckIns: [waiting] })
            expect(await Payroll.approve("c1", 2026, 10, SESSION)).toMatchObject({
                refusal: { code: "DAYS_TO_SETTLE", waiting: { taskCheckIns: [waiting] } },
            })
            expect(await status()).toBeNull()
            await prisma.task.update({ where: { id: task.id }, data: { comments: [{ ...entry, verificationStatus: "WRONG" }] } })
            expect((await Payroll.view("c1", 2026, 10)).toSettle?.count).toBe(0)
        } finally {
            await prisma.task.delete({ where: { id: task.id } })
        }
    })

    /** What an approval refused for the month now waits on, past the days to settle. */
    const waiting = async () => {
        const out = await Payroll.approve("c1", 2026, 10, SESSION)
        expect(out).toMatchObject({ refusal: { code: "DAYS_TO_SETTLE" } })
        const { requests, unreviewed, expenses } = (out as { refusal: { waiting: { requests: Record<string, number>; unreviewed: unknown[]; expenses: number } } }).refusal.waiting
        return { requests: Object.fromEntries(Object.entries(requests).filter(([, n]) => n > 0)), unreviewed, expenses }
    }
    const undecided = { overtime: 1, permissions: 1, missing: 1 }

    it("is stopped by the requests alone, rejecting none of them", async () => {
        // Asked for again, and the 8th's overtime undecided.
        await ask()
        await db.query(`DELETE FROM "OvertimeApproval"`)
        await Engine.recomputeMonth("c1", "2026-10")
        expect(await waiting()).toEqual({ requests: undecided, unreviewed: [], expenses: 0 })
        expect(await status()).toBeNull()
        expect((await day("2026-10-08")).overtimeStatus).toBe("PENDING")
        expect((await db.query(`SELECT count(*)::int AS n FROM "OvertimeApproval"`)).rows[0].n).toBe(0)
    })

    it("is stopped by leave over its days and a salary advance repaid from it, not by next month's", async () => {
        await db.query(`INSERT INTO "DayOffRequest"(id, "userId", type, date, "endDate", "updatedAt") VALUES
            ('l1', 'e1', 'REGULAR', '2026-10-29', '2026-11-02', now()), ('l2', 'e1', 'REGULAR', '2026-11-10', NULL, now())`)
        await db.query(`INSERT INTO "SalaryAdvance"(id, "companyId", "userId", amount, months, "firstYear", "firstMonth", salary, "netPay", "otherDebts", "consentText", "consentLocale", "consentedAt", "updatedAt") VALUES
            ('v1', 'c1', 'e1', 500, 2, 2026, 10, 9300, 9300, 0, 'Agreed', 'en', now(), now()), ('v2', 'c1', 'a1', 500, 2, 2026, 11, 15000, 15000, 0, 'Agreed', 'en', now(), now())`)
        try {
            expect((await waiting()).requests).toEqual({ ...undecided, leave: 1, advances: 1 })
        } finally {
            await db.query(`DELETE FROM "DayOffRequest"`)
            await db.query(`DELETE FROM "SalaryAdvance"`)
        }
    })

    it("is stopped by an expense waiting only where it's paid back on a payslip, and only one spent by the month's end", async () => {
        const expense = (id: string, on: string) => db.query(`INSERT INTO "Expense"(id, "companyId", "userId", "addedById", amount, "spentOn", purpose, "updatedAt") VALUES ($1, 'c1', 'e1', 'e1', 50, $2, 'Taxi', now())`, [id, on])
        const ways = (list: string) => db.query(`UPDATE "Company" SET "reimbursementMethods" = ${list}::"ExpensePayWay"[] WHERE id = 'c1'`)
        // One spent in September too, which October would pay, and one of November's, never October's.
        await expense("x1", "2026-10-20")
        await expense("x2", "2026-09-20")
        await expense("x3", "2026-11-01")
        try {
            // No ways chosen is every way.
            expect((await waiting()).expenses).toBe(2)
            await ways(`ARRAY['CASH','PAYSLIP']`)
            expect((await waiting()).expenses).toBe(2)
            await ways(`ARRAY['CUSTODY']`)
            expect((await waiting()).expenses).toBe(0)
        } finally {
            await db.query(`DELETE FROM "Expense"`)
            await ways(`ARRAY[]`)
        }
    })

    it("is stopped by lateness and absence nobody reviewed, until all are deducted at once", async () => {
        // Ehab an hour late on the 12th, and absent on the 13th.
        const { rows: taken } = await db.query(`DELETE FROM "AttendancePunch" WHERE "userId" = 'e1' AND "punchAtLocal" >= '2026-10-12' AND "punchAtLocal" < '2026-10-14' RETURNING row_to_json("AttendancePunch") AS row`)
        await Punches.addManual("c1", { userId: "e1", at: "2026-10-12T10:00", direction: "IN", note: "terminal down" }, "a1")
        await Punches.addManual("c1", { userId: "e1", at: "2026-10-12T17:00", direction: "OUT", note: "terminal down" }, "a1")
        expect(taken).toHaveLength(4)
        const month = { from: "2026-10-01", to: "2026-10-31" }
        expect(await waiting()).toEqual({ requests: undecided, unreviewed: [{ year: 2026, month: 10, lateEarly: 1, absent: 1 }], expenses: 0 })
        // Never one's own, nor a day somebody asked leave for.
        expect(await Exceptions.deductible("c1", month, { kind: "COMPANY" }, "e1")).toEqual({ lateness: 0, earlyLeave: 0, absence: 0, asked: false, own: true })
        await db.query(`INSERT INTO "DayOffRequest"(id, "userId", type, date, "updatedAt") VALUES ('l3', 'e1', 'REGULAR', '2026-10-13', now())`)
        expect(await Exceptions.deductible("c1", month, { kind: "COMPANY" }, "a1")).toEqual({ lateness: 1, earlyLeave: 0, absence: 0, asked: true, own: false })
        expect(await Exceptions.acceptAll("c1", month, { kind: "COMPANY" }, "a1")).toEqual({ lateness: 1, earlyLeave: 0, absence: 0 })
        await db.query(`DELETE FROM "DayOffRequest"`)
        // Nor a day a missing punch is asked for, by the day it's asked about.
        await db.query(`UPDATE "MissingPunchRequest" SET date = '2026-10-13', "claimedAt" = '2026-10-13 09:00:00' WHERE id = 'm1'`)
        expect(await Exceptions.deductible("c1", month, { kind: "COMPANY" }, "a1")).toEqual({ lateness: 0, earlyLeave: 0, absence: 0, asked: true, own: false })
        await db.query(`UPDATE "MissingPunchRequest" SET date = '2026-10-07', "claimedAt" = '2026-10-07 17:05:00' WHERE id = 'm1'`)
        // Somebody else's team leader reaches none of them.
        expect(await Exceptions.acceptAll("c1", month, { kind: "TEAM", leaderId: "a1" }, "a1")).toEqual({ lateness: 0, earlyLeave: 0, absence: 0 })
        expect(await Exceptions.acceptAll("c1", month, { kind: "COMPANY" }, "a1")).toEqual({ lateness: 0, earlyLeave: 0, absence: 1 })
        expect(await waiting()).toEqual({ requests: undecided, unreviewed: [], expenses: 0 })
        // Each is a decision of its own, in the audit log, and can be undone alone.
        const { rows } = await db.query(`SELECT d.id, d.subject, d.outcome, (SELECT count(*)::int FROM "AuditLog" a WHERE a."entityId" = d.id AND a.action = 'DECIDE_ATTENDANCE_DAY') AS logged FROM "AttendanceDayDecision" d WHERE d.date IN ('2026-10-12', '2026-10-13') ORDER BY d.date`)
        expect(rows.map(r => [r.subject, r.outcome, r.logged])).toEqual([["LATENESS", "ACCEPTED", 1], ["ABSENCE", "ACCEPTED", 1]])
        await Exceptions.withdraw(rows[1].id, "a1")
        expect((await waiting()).unreviewed).toEqual([{ year: 2026, month: 10, lateEarly: 0, absent: 1 }])
        await Exceptions.acceptAll("c1", month, { kind: "COMPANY" }, "a1")
    })

    it("approves once everything of it is decided", async () => {
        await Requests.decidePermission("p1", { approve: false }, "a1")
        await Requests.decideMissingPunch("m1", { approve: false }, "a1")
        await Requests.decideOvertime("c1", { userId: "e1", date: "2026-10-08", status: "REJECTED" }, "a1")
        const out = await Payroll.approve("c1", 2026, 10, SESSION)
        expect(out).toEqual({ runId: expect.any(String) })
        expect(await status()).toBe("APPROVED")
        expect((await day("2026-10-08")).overtimeStatus).toBe("REJECTED")
        // Approved, nothing waits on its register.
        expect((await Payroll.view("c1", 2026, 10)).toSettle).toBeNull()
    })

    it("waits for nothing of attendance in a month it doesn't reach, where it charges nobody", async () => {
        expect((await day("2026-09-30")).status).toBe("INCOMPLETE")
        expect((await Payroll.view("c1", 2026, 9)).toSettle).toMatchObject({ count: 0, days: [], unreviewed: [], unmatched: 0 })
        expect(await Payroll.approve("c1", 2026, 9, SESSION)).toEqual({ runId: expect.any(String) })
    })

    it("names who left since last month, and who owes, in Arabic too, or none (LATER_CHANGES_PLAN.md §3.1, 8m)", async () => {
        // Gamal was paid in October and has gone since; Ehab owes.
        await db.query(`INSERT INTO "User"(id, email, password, "firstName", "lastName", "firstNameAr", "lastNameAr", role, "roleId", "lastDayOffResetYear", username, "companyId", status) SELECT 'g1', 'g1@x', 'p', 'Gamal', 'Gone', 'جمال', 'راحل', 'EMPLOYEE', id, 2026, 'g1', 'c1', 'DELETED' FROM "Role" WHERE "companyId" = 'c1' AND "builtIn" = 'EMPLOYEE'`)
        await db.query(`INSERT INTO "Payslip"(id, "payrollRunId", "userId", "netAmount", "daysPaid", "updatedAt") SELECT 'gone-slip', id, 'g1', 500, 31, now() FROM "PayrollRun" WHERE "companyId" = 'c1' AND year = 2026 AND month = 10`)
        await db.query(`INSERT INTO "Debt"(id, "userId", "companyId", amount, source, "dueDate", "updatedAt") VALUES ('owed', 'e1', 'c1', 100, 'PAYSLIP_CARRY', '2026-11-25', now())`)
        await db.query(`UPDATE "User" SET "firstNameAr" = 'إيهاب', "lastNameAr" = 'واحد' WHERE id = 'e1'`)
        try {
            const view = await Payroll.view("c1", 2026, 11)
            expect(view.variance?.people.find(p => p.userId === "g1")).toMatchObject({ kind: "GONE", name: "Gamal Gone", nameAr: "جمال راحل" })
            expect(view.debts).toEqual([expect.objectContaining({ userId: "e1", name: "Ehab One", nameAr: "إيهاب واحد" })])
        } finally {
            await db.query(`DELETE FROM "Debt" WHERE id = 'owed'`)
            await db.query(`DELETE FROM "Payslip" WHERE id = 'gone-slip'`)
            await db.query(`DELETE FROM "User" WHERE id = 'g1'`)
            await db.query(`UPDATE "User" SET "firstNameAr" = NULL, "lastNameAr" = NULL WHERE id = 'e1'`)
        }
    })
})

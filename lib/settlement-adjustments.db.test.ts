import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"

/**
 * A final settlement takes the month's bonuses and deductions as its payslip
 * would (LATER_CHANGES_PLAN.md §7.47), against a real Postgres built from the
 * migrations, with made-up people.
 *
 * Everyone is hired in January at 9,300 a month and leaves on 20 October,
 * before its payday: 20 days of 31, 6,000.00, and a day is 300.00.
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

vi.mock("@/lib/storage", () => ({ supabase: { storage: { from: () => ({ exists: async () => ({ data: true }), remove: async () => ({ data: [], error: null }) }) } }, uploadToCloud: async () => { throw new Error("no uploads here") } }))

const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1'),
 ('e2', 'e2@x', 'p', 'Eman', 'One', 'EMPLOYEE', 2026, 'e2', 'c1'),
 ('e3', 'e3@x', 'p', 'Essam', 'One', 'EMPLOYEE', 2026, 'e3', 'c1'),
 ('e4', 'e4@x', 'p', 'Enas', 'One', 'EMPLOYEE', 2026, 'e4', 'c1'),
 ('e5', 'e5@x', 'p', 'Ezz', 'One', 'EMPLOYEE', 2026, 'e5', 'c1');
`
const SALARIES = ["e1", "e2", "e3", "e4", "e5"].map((id, i) => `
INSERT INTO "EmploymentEvent"(id, "userId", type, "effectiveFrom") VALUES ('h${i}', '${id}', 'HIRED', '2026-01-01T00:00:00Z');
INSERT INTO "SalaryChange"(id, "userId", "monthlyAmount", "effectiveFrom") VALUES ('s${i}', '${id}', 9300, '2026-01-01T00:00:00Z');`).join("\n")
const LAST_DAY = "2026-10-20"

describe.skipIf(!ADMIN_URL)("a final settlement's bonuses and deductions, in Postgres", () => {
    const dbName = `settlement_adjustments_test_${Date.now()}`
    let db: Client
    let Settlements: typeof import("@/lib/services/settlement.service").SettlementService

    const end = (userId: string, adjustmentsShown: number) => Settlements.settleAndEnd({ userId, lastWorkingDay: LAST_DAY, createdById: "a1", actorRole: "ADMIN", actorName: "Amal One", adjustmentsShown })
    const refusal = async (p: Promise<unknown>) => {
        try {
            await p
        } catch (e) {
            return (e as Error).message
        }
        throw new Error("Not refused")
    }
    const adjustment = (id: string, userId: string, type: string, amount: number, unit: string, more = "") =>
        db.query(`INSERT INTO "SalaryAdjustment"(id, "userId", type, amount, unit, reason, status, month, year, "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, ${more || "'ACTIVE', 10, 2026"}, now())`,
            [id, userId, type, amount, unit, type === "BONUS" ? "Year-end" : null])

    beforeAll(async () => {
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`CREATE DATABASE ${dbName}`)
        await a.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const m of MIGRATIONS) {
            await db.query(sql(m))
            if (m === "20260920000000_team_leader") await db.query(PEOPLE)
        }
        await db.query(SALARIES)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        Settlements = (await import("@/lib/services/settlement.service")).SettlementService
    }, 180_000)

    afterAll(async () => {
        await (await import("@/lib/prisma")).prisma.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    it("pays the month's bonuses and takes its deductions, and keeps each with the settlement", async () => {
        await adjustment("b1", "e1", "BONUS", 2, "DAYS")
        await adjustment("d1", "e1", "DEDUCTION", 150, "EGP")
        // Neither one cancelled nor one for another month counts.
        await adjustment("x1", "e1", "BONUS", 5, "DAYS", "'CANCELLED', 10, 2026")
        await adjustment("x2", "e1", "BONUS", 5, "DAYS", "'ACTIVE', 9, 2026")
        const preview = await Settlements.preview("e1", LAST_DAY)
        if (!preview.settles) throw new Error("no settlement worked out")
        expect(preview.earnedMinor).toBe(600_000)
        expect(preview.adjustmentsMinor).toBe(45_000)
        expect(preview.netMinor).toBe(645_000)
        await end("e1", preview.adjustmentsMinor)
        const kept = (await db.query(`SELECT "netAmount"::float AS net, adjustments FROM "FinalSettlement" WHERE "userId" = 'e1'`)).rows
        expect(kept).toEqual([{ net: 6450, adjustments: [
            { type: "BONUS", reason: "Year-end", days: 2, amount: 600 },
            { type: "DEDUCTION", reason: null, days: null, amount: 150 },
        ] }])
    })

    it("refuses an ending whose bonuses and deductions aren't as End contract showed them, and writes nothing", async () => {
        await adjustment("b2", "e2", "BONUS", 1, "DAYS")
        const shown = await Settlements.preview("e2", LAST_DAY)
        if (!shown.settles) throw new Error("no settlement worked out")
        expect(shown.adjustmentsMinor).toBe(30_000)
        // A deduction added since End contract showed it.
        await adjustment("d2", "e2", "DEDUCTION", 100, "EGP")
        expect(await refusal(end("e2", shown.adjustmentsMinor))).toBe("SETTLEMENT_ADJUSTMENTS_CHANGED")
        // Nor with none shown.
        expect(await refusal(Settlements.settleAndEnd({ userId: "e2", lastWorkingDay: LAST_DAY, createdById: "a1", actorRole: "ADMIN", actorName: "Amal One" }))).toBe("SETTLEMENT_ADJUSTMENTS_CHANGED")
        expect((await db.query(`SELECT 1 FROM "FinalSettlement" WHERE "userId" = 'e2'`)).rowCount).toBe(0)
        expect((await db.query(`SELECT 1 FROM "EmploymentEvent" WHERE "userId" = 'e2' AND type = 'CONTRACT_ENDED'`)).rowCount).toBe(0)
        // Worked out again, it ends with both: 300.00 less 100.00.
        const again = await Settlements.preview("e2", LAST_DAY)
        if (!again.settles) throw new Error("no settlement worked out")
        await end("e2", again.adjustmentsMinor)
        expect((await db.query(`SELECT "netAmount"::float AS net FROM "FinalSettlement" WHERE "userId" = 'e2'`)).rows).toEqual([{ net: 6200 }])
    })

    it("ends an owner's month with none of its adjustments, as worked out", async () => {
        // Recorded before e3 was an owner, and left there.
        await adjustment("b3", "e3", "BONUS", 2, "DAYS")
        await db.query(`INSERT INTO "OwnerPeriod"(id, "userId", "startsAt") VALUES ('own3', 'e3', '2026-09-30T21:00:00Z')`)
        const preview = await Settlements.preview("e3", LAST_DAY)
        if (!preview.settles) throw new Error("no settlement worked out")
        expect(preview.adjustments).toEqual([])
        await end("e3", preview.adjustmentsMinor)
        expect((await db.query(`SELECT adjustments FROM "FinalSettlement" WHERE "userId" = 'e3'`)).rows).toEqual([{ adjustments: [] }])
    })

    it("gives back what the month's paid payslip carried as a debt, so it isn't owed twice", async () => {
        // October paid in full: 9,300.00 less a 12,000.00 deduction is nothing, and 2,700.00 carried as a debt.
        await adjustment("d4", "e4", "DEDUCTION", 12000, "EGP")
        await db.query(`INSERT INTO "PayrollRun"(id, "companyId", month, year, status, "payrollDay", "updatedAt") VALUES ('oct', 'c1', 10, 2026, 'PAID', 28, now())
            ON CONFLICT ("companyId", month, year) DO UPDATE SET status = 'PAID'`)
        const run = (await db.query(`SELECT id FROM "PayrollRun" WHERE "companyId" = 'c1' AND month = 10 AND year = 2026`)).rows[0].id
        await db.query(`INSERT INTO "Payslip"(id, "payrollRunId", "userId", "netAmount", "carriedAmount", "daysPaid", "updatedAt") VALUES ('ps4', $1, 'e4', 0, 2700, 31, now())`, [run])
        const shown = await Settlements.preview("e4", "2026-10-31")
        if (!shown.settles) throw new Error("no settlement worked out")
        expect(shown.carriedMinor).toBe(270_000)
        expect(shown.netMinor).toBe(0)
        await Settlements.settleAndEnd({ userId: "e4", lastWorkingDay: "2026-10-31", createdById: "a1", actorRole: "ADMIN", actorName: "Amal One", adjustmentsShown: shown.adjustmentsMinor })
        expect((await db.query(`SELECT "netAmount"::float AS net, "carriedAmount"::float AS carried FROM "FinalSettlement" WHERE "userId" = 'e4'`)).rows).toEqual([{ net: 0, carried: 2700 }])
        // No second debt for the same 2,700.00.
        expect((await db.query(`SELECT 1 FROM "Debt" WHERE "userId" = 'e4' AND source = 'SETTLEMENT'`)).rowCount).toBe(0)
    })

    it("has an adjustment written by anything wait for the month's lock a settlement holds", async () => {
        const { SalaryService } = await import("@/lib/services/salary.service")
        await db.query("BEGIN")
        let writing: Promise<unknown> | null = null
        let waited = false
        try {
            await db.query(`SELECT pg_advisory_xact_lock(hashtext('attendance-month:c1:2026-10'))`)
            writing = SalaryService.applyAdjustment({ userId: "e5", type: "DEDUCTION", amount: 1, source: "TASK_PENALTY", month: 10, year: 2026, baseSalary: 9300 })
            for (const until = Date.now() + 8000; Date.now() < until && !waited;) {
                const { rows } = await db.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)
                waited = rows[0].n > 0
                if (!waited) await new Promise(resolve => setTimeout(resolve, 100))
            }
            expect((await db.query(`SELECT 1 FROM "SalaryAdjustment" WHERE "userId" = 'e5'`)).rowCount).toBe(0)
        } finally {
            await db.query("COMMIT")
        }
        await writing
        expect(waited).toBe(true)
        expect((await db.query(`SELECT 1 FROM "SalaryAdjustment" WHERE "userId" = 'e5'`)).rowCount).toBe(1)
    }, 30_000)

    it("holds the column's check: a list", async () => {
        const broken = async () => {
            try {
                await db.query(`UPDATE "FinalSettlement" SET adjustments = '{}' WHERE "userId" = 'e1'`)
            } catch (e) {
                return (e as Error).message
            }
            return "kept"
        }
        expect(await broken()).toMatch(/FinalSettlement_adjustments_list/)
    })
})

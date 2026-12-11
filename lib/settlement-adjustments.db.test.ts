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
 ('e2', 'e2@x', 'p', 'Eman', 'One', 'EMPLOYEE', 2026, 'e2', 'c1');
`
const SALARIES = ["e1", "e2"].map((id, i) => `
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

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"

/**
 * A final settlement takes the payroll deductions a payslip would, by the
 * days worked (LATER_CHANGES_PLAN.md §7.12, step 9c), against a real Postgres
 * built from the migrations, with made-up people.
 *
 * Everyone is hired in January at 9,300 a month and leaves on 20 October,
 * before its payday: 20 days of 31, 6,000.00. The company takes income tax
 * at 10%, social insurance at 11%, and a union fee of 310.00 a month.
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
const DEDUCTIONS = `
INSERT INTO "PayrollDeduction"(id, "companyId", kind, name, basis, value, "sortOrder", "updatedAt") VALUES
 ('tax', 'c1', 'INCOME_TAX', NULL, 'PERCENT', 10, 0, now()),
 ('social', 'c1', 'SOCIAL_INSURANCE', NULL, 'PERCENT', 11, 0, now()),
 ('union', 'c1', 'OTHER', 'Union fee', 'AMOUNT', 310, 0, now());
`
const LAST_DAY = "2026-10-20"

describe.skipIf(!ADMIN_URL)("a final settlement's payroll deductions, in Postgres", () => {
    const dbName = `settlement_deductions_test_${Date.now()}`
    let db: Client
    let Settlements: typeof import("@/lib/services/settlement.service").SettlementService
    let prisma: typeof import("@/lib/prisma").prisma

    /** Ended as End contract would, with what it showed their payroll deductions came to. */
    const end = (userId: string, payrollDeductionsShown: number) => Settlements.settleAndEnd({ userId, lastWorkingDay: LAST_DAY, createdById: "a1", actorRole: "ADMIN", actorName: "Amal One", payrollDeductionsShown })
    const refusal = async (p: Promise<unknown>) => {
        try {
            await p
        } catch (e) {
            return (e as Error).message
        }
        throw new Error("Not refused")
    }
    const settlementOf = async (userId: string) => (await db.query(
        `SELECT "earnedAmount"::float AS earned, "netAmount"::float AS net, "debtRecoveredAmount"::float AS debts, "payrollDeductions" AS deductions FROM "FinalSettlement" WHERE "userId" = $1`, [userId])).rows
    const lines = (p: { settles: boolean } & Record<string, any>) => (p.payrollDeductions as { label: string; amountMinor: number }[]).map(l => `${l.label} ${(l.amountMinor / 100).toFixed(2)}`)
    /** Waits until another connection waits on a lock here, as long as `ms`; whether one did. */
    const someoneWaits = async (ms = 8000) => {
        for (const until = Date.now() + ms; Date.now() < until;) {
            const { rows } = await db.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)
            if (rows[0].n > 0) return true
            await new Promise(resolve => setTimeout(resolve, 100))
        }
        return false
    }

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
        await db.query(DEDUCTIONS)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        Settlements = (await import("@/lib/services/settlement.service")).SettlementService
        prisma = (await import("@/lib/prisma")).prisma
    }, 180_000)

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    it("takes them as a payslip would for the days worked, and keeps each with the settlement", async () => {
        const preview = await Settlements.preview("e1", LAST_DAY)
        if (!preview.settles) throw new Error("no settlement worked out")
        expect(lines(preview)).toEqual(["Income tax 600.00", "Social insurance 660.00", "Union fee 200.00"])
        expect(preview.netMinor).toBe(454_000)
        await end("e1", preview.payrollDeductionsMinor)
        expect(await settlementOf("e1")).toEqual([{
            earned: 6000, net: 4540, debts: 0,
            deductions: [
                { source: "INCOME_TAX", sourceId: "tax", label: "Income tax", amount: 600 },
                { source: "SOCIAL_INSURANCE", sourceId: "social", label: "Social insurance", amount: 660 },
                { source: "PAYROLL_DEDUCTION", sourceId: "union", label: "Union fee", amount: 200 },
            ],
        }])
    })

    it("takes each person's own figure, and none not applied to them", async () => {
        await db.query(`INSERT INTO "PersonDeduction"(id, "userId", "deductionId", mode, value, "updatedAt") VALUES ('p1', 'e2', 'tax', 'OWN', 5, now()), ('p2', 'e2', 'union', 'NONE', NULL, now())`)
        const preview = await Settlements.preview("e2", LAST_DAY)
        if (!preview.settles) throw new Error("no settlement worked out")
        expect(lines(preview)).toEqual(["Income tax 300.00", "Social insurance 660.00"])
        expect(preview.netMinor).toBe(504_000)
    })

    it("takes them as the month was approved with, where it was, set against what its payslip paid", async () => {
        // October approved and paid with income tax at 8%, before it was raised to 10%: 9,300.00 less
        // 744.00, 1,023.00 and 310.00 is 7,223.00. Ending e1's contract made October's run, holding when
        // its period ends; it's put back as it was after.
        await db.query(`INSERT INTO "PayrollRun"(id, "companyId", month, year, status, "payrollDay", "payrollDeductions", "personDeductions", "updatedAt") VALUES
            ('oct', 'c1', 10, 2026, 'PAID', 28, $1, '{}', now())
            ON CONFLICT ("companyId", month, year) DO UPDATE SET status = 'PAID', "payrollDeductions" = EXCLUDED."payrollDeductions", "personDeductions" = EXCLUDED."personDeductions"`, [JSON.stringify([
            { id: "tax", kind: "INCOME_TAX", name: null, basis: "PERCENT", value: 8, sortOrder: 0 },
            { id: "social", kind: "SOCIAL_INSURANCE", name: null, basis: "PERCENT", value: 11, sortOrder: 0 },
            { id: "union", kind: "OTHER", name: "Union fee", basis: "AMOUNT", value: 310, sortOrder: 0 },
        ])])
        const run = (await db.query(`SELECT id FROM "PayrollRun" WHERE "companyId" = 'c1' AND month = 10 AND year = 2026`)).rows[0].id
        await db.query(`INSERT INTO "Payslip"(id, "payrollRunId", "userId", "netAmount", "daysPaid", "updatedAt") VALUES ('ps3', $1, 'e3', 7223, 31, now())`, [run])
        try {
            const preview = await Settlements.preview("e3", LAST_DAY)
            if (!preview.settles) throw new Error("no settlement worked out")
            expect(preview.paidSource).toBe("PAYSLIP")
            expect(lines(preview)).toEqual(["Income tax 480.00", "Social insurance 660.00", "Union fee 200.00"])
            // 6,000.00 less 1,340.00 is 4,660.00, and 7,223.00 was paid: 2,563.00 is owed back.
            expect(preview.netMinor).toBe(-256_300)
        } finally {
            await db.query(`DELETE FROM "Payslip" WHERE id = 'ps3'`)
            await db.query(`UPDATE "PayrollRun" SET status = 'DRAFT', "payrollDeductions" = NULL, "personDeductions" = NULL WHERE id = $1`, [run])
        }
    })

    it("takes a month taken as paid as paid after its deductions", async () => {
        // Payday on the 15th, before the last working day, and no run for October: taken as paid in full.
        await db.query(`UPDATE "Company" SET "payrollDay" = 15, "paydayNextMonth" = false WHERE id = 'c1'`)
        try {
            const preview = await Settlements.preview("e4", LAST_DAY)
            if (!preview.settles) throw new Error("no settlement worked out")
            expect(preview.paidSource).toBe("NO_RUN")
            // 9,300.00 less its 930.00, 1,023.00 and 310.00 is 7,037.00 paid; 6,000.00 less 1,460.00 is 4,540.00.
            expect(preview.paidMinor).toBe(703_700)
            expect(preview.netMinor).toBe(454_000 - 703_700)
        } finally {
            await db.query(`UPDATE "Company" SET "payrollDay" = DEFAULT, "paydayNextMonth" = DEFAULT WHERE id = 'c1'`)
        }
    })

    it("takes their debts from what's left after them", async () => {
        await db.query(`INSERT INTO "Debt"(id, "userId", "companyId", amount, source, "dueDate", "updatedAt") VALUES ('d5', 'e5', 'c1', 5000, 'PAYSLIP_CARRY', '2026-09-25', now())`)
        const preview = await Settlements.preview("e5", LAST_DAY)
        if (!preview.settles) throw new Error("no settlement worked out")
        expect(preview.debtRecoveredMinor).toBe(454_000)
        expect(preview.payableMinor).toBe(0)
    })

    it("refuses an ending whose deductions changed while it was worked out, and writes nothing", async () => {
        let ending: Promise<string> | null = null
        let waited = false
        await db.query("BEGIN")
        try {
            // Payroll deductions saved meanwhile, holding the company.
            await db.query(`SELECT 1 FROM "Company" WHERE id = 'c1' FOR UPDATE`)
            await db.query(`UPDATE "PayrollDeduction" SET value = 20 WHERE id = 'tax'`)
            ending = refusal(end("e4", 146_000))
            waited = await someoneWaits()
        } finally {
            await db.query("COMMIT")
        }
        expect(waited).toBe(true)
        expect(await ending).toBe("PAYROLL_DEDUCTIONS_CHANGED")
        expect(await settlementOf("e4")).toEqual([])
        expect((await db.query(`SELECT 1 FROM "EmploymentEvent" WHERE "userId" = 'e4' AND type = 'CONTRACT_ENDED'`)).rowCount).toBe(0)
        // Worked out again, it's taken at 20%: 1,200.00, 660.00 and 200.00.
        await end("e4", 206_000)
        expect((await settlementOf("e4"))[0].deductions[0]).toEqual({ source: "INCOME_TAX", sourceId: "tax", label: "Income tax", amount: 1200 })
    }, 30_000)

    it("refuses an ending whose deductions aren't as End contract showed them, and writes nothing", async () => {
        const shown = await Settlements.preview("e5", LAST_DAY)
        if (!shown.settles) throw new Error("no settlement worked out")
        // Saved since End contract showed them, at 20% then: 2,060.00.
        expect(shown.payrollDeductionsMinor).toBe(206_000)
        await db.query(`UPDATE "PayrollDeduction" SET value = 12 WHERE id = 'tax'`)
        try {
            expect(await refusal(end("e5", shown.payrollDeductionsMinor))).toBe("PAYROLL_DEDUCTIONS_CHANGED")
            // Nor with none shown.
            expect(await refusal(Settlements.settleAndEnd({ userId: "e5", lastWorkingDay: LAST_DAY, createdById: "a1", actorRole: "ADMIN", actorName: "Amal One" }))).toBe("PAYROLL_DEDUCTIONS_CHANGED")
            expect(await settlementOf("e5")).toEqual([])
            expect((await db.query(`SELECT 1 FROM "EmploymentEvent" WHERE "userId" = 'e5' AND type = 'CONTRACT_ENDED'`)).rowCount).toBe(0)
        } finally {
            await db.query(`UPDATE "PayrollDeduction" SET value = 20 WHERE id = 'tax'`)
        }
    })

    it("holds the column's check: a list", async () => {
        const broken = async () => {
            try {
                await db.query(`UPDATE "FinalSettlement" SET "payrollDeductions" = '{}' WHERE "userId" = 'e1'`)
            } catch (e) {
                return (e as Error).message
            }
            return "kept"
        }
        expect(await broken()).toMatch(/FinalSettlement_payroll_deductions/)
    })

    it("requires expense decisions and reserves unpaid reimbursements until the settlement is paid", async () => {
        await db.query(`INSERT INTO "Expense"(id, "companyId", "userId", amount, "spentOn", purpose, status, "decidedAt", "payWay", "payslipYear", "payslipMonth", "updatedAt") VALUES
            ('waiting', 'c1', 'e5', 25, '2026-10-01', 'Train', 'WAITING', NULL, NULL, NULL, NULL, now()),
            ('scheduled', 'c1', 'e5', 90, '2026-10-02', 'Taxi', 'APPROVED', now(), 'PAYSLIP', 2026, 11, now()),
            ('elsewhere', 'c1', 'e2', 50, '2026-10-02', 'Supplies', 'APPROVED', now(), NULL, NULL, NULL, now())`)
        const start = await Settlements.preview("e5", LAST_DAY)
        expect(start).toMatchObject({ waitingExpenses: 1 })
        expect(await refusal(end("e5", 206_000))).toBe("SETTLEMENT_EXPENSES_WAITING")
        await db.query(`UPDATE "Expense" SET status = 'APPROVED', "decidedAt" = now() WHERE id = 'waiting'`)
        await db.query(`INSERT INTO "Expense"(id, "companyId", "userId", amount, "spentOn", purpose, status, "decidedAt", "updatedAt")
            VALUES ('cash', 'c1', 'e5', 10, '2026-10-03', 'Parking', 'APPROVED', now(), now())`)
        const beforeCash = await Settlements.preview("e5", LAST_DAY)
        if (!beforeCash.settles) throw new Error("no settlement worked out")
        await db.query("BEGIN")
        let ending: Promise<string> | null = null
        try {
            await db.query(`SELECT pg_advisory_xact_lock(hashtext('expense-payslip:c1'))`)
            await db.query(`UPDATE "Expense" SET status = 'PAID', "payWay" = 'CASH', "paidAt" = now() WHERE id = 'cash'`)
            ending = refusal(Settlements.settleAndEnd({
                userId: "e5", lastWorkingDay: LAST_DAY, payrollDeductionsShown: beforeCash.payrollDeductionsMinor,
                expenseSnapshot: beforeCash.expenseSnapshot,
            }))
            expect(await someoneWaits()).toBe(true)
        } finally {
            await db.query("COMMIT")
        }
        expect(await ending).toBe("SETTLEMENT_EXPENSES_CHANGED")
        expect(await settlementOf("e5")).toEqual([])
        const shown = await Settlements.preview("e5", LAST_DAY)
        if (!shown.settles) throw new Error("no settlement worked out")
        expect(shown).toMatchObject({ waitingExpenses: 0, expenseReimbursementMinor: 11_500, payableMinor: 11_500 })
        expect(await refusal(end("e5", shown.payrollDeductionsMinor))).toBe("SETTLEMENT_EXPENSES_CHANGED")
        const result = await Settlements.settleAndEnd({
            userId: "e5", lastWorkingDay: LAST_DAY, createdById: "a1", actorRole: "ADMIN",
            payrollDeductionsShown: shown.payrollDeductionsMinor, expenseSnapshot: shown.expenseSnapshot,
        })
        expect(Number(result.settlement?.expenseReimbursementAmount)).toBe(115)
        expect((await db.query(`SELECT id, status, "payWay", "payslipMonth", "paidAt" FROM "Expense" WHERE "finalSettlementId" = $1 ORDER BY id`, [result.settlement?.id])).rows)
            .toEqual(["scheduled", "waiting"].map(id => ({ id, status: "APPROVED", payWay: "SETTLEMENT", payslipMonth: null, paidAt: null })))
        const { ExpensePayslipService } = await import("@/lib/services/expense-payslip.service")
        expect(await ExpensePayslipService.dueIn("c1", 2026, 11)).toEqual(new Map())

        const { PayrollDeliveryService } = await import("@/lib/services/payroll-delivery.service")
        await db.query(`INSERT INTO "PayrollRun"(id, "companyId", year, month, status, "payrollDay", "updatedAt")
            VALUES ('pay-ending', 'c1', 2026, 11, 'APPROVED', 28, now())`)
        await db.query(`UPDATE "FinalSettlement" SET status = 'APPROVED', "payrollRunId" = 'pay-ending' WHERE id = $1`, [result.settlement?.id])
        await PayrollDeliveryService.markPaid("c1", 2026, 11, { user: { id: "a1", role: "ADMIN" } }, new Date("2026-12-01T10:00:00Z"))
        expect((await db.query(`SELECT id, status, "paidAt" IS NOT NULL AS paid FROM "Expense" ORDER BY id`)).rows)
            .toEqual([{ id: "cash", status: "PAID", paid: true }, { id: "elsewhere", status: "APPROVED", paid: false }, { id: "scheduled", status: "PAID", paid: true }, { id: "waiting", status: "PAID", paid: true }])
    })
})

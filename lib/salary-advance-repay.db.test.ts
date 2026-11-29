import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"

/**
 * Paying back a salary advance (LATER_CHANGES_PLAN.md §7.5, step 4; DESIGN.md
 * §5.5, Paying back a salary advance), against a real Postgres built from the
 * migrations, with made-up people. Company One has Payroll and the policy's
 * defaults. Payroll months are approved once their period is over, so the
 * clock moves on with them: 15 November approves October, and so on.
 *
 * - Ehab: an employee of One, 10,000.00 a month from January.
 * - Hana: an employee of One, 8,000.00 a month.
 * - Amir: an Admin of One. Tarek: an employee of Two.
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now()), ('c2', 'Two', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('ehab', 'ehab@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'ehab', 'c1'),
 ('hana', 'hana@x', 'p', 'Hana', 'One', 'EMPLOYEE', 2026, 'hana', 'c1'),
 ('amir', 'amir@x', 'p', 'Amir', 'One', 'ADMIN', 2026, 'amir', 'c1'),
 ('tarek', 'tarek@x', 'p', 'Tarek', 'Two', 'EMPLOYEE', 2026, 'tarek', 'c2');
`

/** Each month's payroll is approved from the 15th of the month after. */
const DAY_AFTER = { 10: "2026-11-15T10:00:00Z", 11: "2026-12-15T10:00:00Z", 12: "2027-01-15T10:00:00Z" } as const
const admin = { user: { id: "amir", role: "ADMIN", companyId: "c1" } }

describe.skipIf(!ADMIN_URL)("paying back a salary advance, in Postgres", () => {
    const dbName = `salary_advance_repay_test_${Date.now()}`
    let db: Client
    let Payroll: typeof import("@/lib/services/payroll-run.service")
    let Advances: typeof import("@/lib/services/salary-advance.service")
    const compute = async (userId: string, year: number, month: number) => {
        const { register } = await Payroll.PayrollRunService.compute(userId === "tarek" ? "c2" : "c1", year, month)
        return register.entries.find(e => e.userId === userId)!
    }
    const installments = async (userId: string, year: number, month: number) =>
        (await compute(userId, year, month)).lines.filter(l => l.source === "SALARY_ADVANCE").map(l => [l.label, l.amountMinor / 100, l.sourceId])
    const approve = async (month: 10 | 11 | 12) => {
        vi.setSystemTime(new Date(DAY_AFTER[month]))
        const out = await Payroll.PayrollRunService.approve("c1", 2026, month, admin)
        expect(out).toEqual({ runId: expect.any(String) })
        return out as { runId: string }
    }
    /** An approved one, as approving keeps it, unless said otherwise. */
    const advance = (id: string, userId: string, amount: number, months: number, first: [number, number], over: Record<string, string | number | null> = {}) => {
        const row: Record<string, string | number | null> = {
            id, companyId: userId === "tarek" ? "c2" : "c1", userId, amount, months, firstYear: first[0], firstMonth: first[1], status: "APPROVED",
            salary: 10000, netPay: 10000, otherDebts: 0, consentText: "Agreed", consentLocale: "en", consentedAt: "2026-10-01T08:00:00Z",
            updatedAt: "2026-10-01T08:00:00Z", payMethod: "CASH", decidedAt: "2026-10-02T08:00:00Z", decidedById: "amir", ...over,
        }
        const cols = Object.keys(row)
        return db.query(
            `INSERT INTO "SalaryAdvance"(${cols.map(c => `"${c}"`).join(", ")}) VALUES (${cols.map((c, i) => c === "status" ? `$${i + 1}::"SalaryAdvanceStatus"` : c === "payMethod" ? `$${i + 1}::"SalaryAdvancePayMethod"` : `$${i + 1}`).join(", ")})`,
            cols.map(c => row[c]),
        )
    }
    const row = async (id: string) => (await db.query(`SELECT "installmentsPaid", "repaidAt" FROM "SalaryAdvance" WHERE id = $1`, [id])).rows[0]
    const stored = async (userId: string) => (await db.query(
        `SELECT r.month, l.label, l.amount::float AS amount, l."sourceId" FROM "PayslipLine" l JOIN "Payslip" p ON p.id = l."payslipId" JOIN "PayrollRun" r ON r.id = p."payrollRunId"
         WHERE p."userId" = $1 AND l.source = 'SALARY_ADVANCE' ORDER BY r.year, r.month, l."sortOrder"`, [userId])).rows

    beforeAll(async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date(DAY_AFTER[10]) })
        const root = new Client({ connectionString: ADMIN_URL })
        await root.connect()
        await root.query(`CREATE DATABASE ${dbName}`)
        await root.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const m of MIGRATIONS) {
            await db.query(sql(m))
            if (m === "20260920000000_team_leader") await db.query(PEOPLE)
        }
        await db.query(`INSERT INTO "EmploymentEvent"(id, "userId", type, "effectiveFrom") VALUES
            ('h1', 'ehab', 'HIRED', '2025-12-31 22:00'), ('h2', 'hana', 'HIRED', '2025-12-31 22:00'), ('h3', 'tarek', 'HIRED', '2025-12-31 22:00')`)
        await db.query(`INSERT INTO "SalaryChange"(id, "userId", "monthlyAmount", "effectiveFrom") VALUES
            ('s1', 'ehab', 10000, '2025-12-31 22:00'), ('s2', 'hana', 8000, '2025-12-31 22:00'), ('s3', 'tarek', 9000, '2025-12-31 22:00')`)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        Payroll = await import("@/lib/services/payroll-run.service")
        Advances = await import("@/lib/services/salary-advance.service")
    }, 180_000)

    afterEach(async () => {
        vi.setSystemTime(new Date(DAY_AFTER[10]))
        await db.query(`DELETE FROM "PayrollRun"`)
        await db.query(`DELETE FROM "Debt"`)
        await db.query(`DELETE FROM "SalaryAdvance"`)
        await db.query(`DELETE FROM "AuditLog"`)
    })

    afterAll(async () => {
        vi.useRealTimers()
        await (await import("@/lib/prisma")).prisma.$disconnect()
        await db?.end()
        const root = new Client({ connectionString: ADMIN_URL })
        await root.connect()
        await root.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await root.end()
    })

    describe("on a month's payroll", () => {
        it("is a line from its first month once approved, and none for one waiting, or another's", async () => {
            await advance("sa1", "ehab", 1000.01, 3, [2026, 10])
            await advance("waits", "hana", 600, 3, [2026, 10], { status: "PENDING", payMethod: null, decidedAt: null, decidedById: null })
            expect(await installments("ehab", 2026, 9)).toEqual([])
            expect(await installments("ehab", 2026, 10)).toEqual([["Salary advance, installment 1 of 3", 333.33, "sa1"]])
            expect(await installments("hana", 2026, 10)).toEqual([])
        })

        it("is counted when the month is approved, and the next month takes the next", async () => {
            await advance("sa1", "ehab", 1000.01, 3, [2026, 10])
            await approve(10)
            expect(await row("sa1")).toEqual({ installmentsPaid: 1, repaidAt: null })
            expect(await stored("ehab")).toEqual([{ month: 10, label: "Salary advance, installment 1 of 3", amount: 333.33, sourceId: "sa1" }])
            expect(await installments("ehab", 2026, 11)).toEqual([["Salary advance, installment 2 of 3", 333.33, "sa1"]])
        })

        it("is repaid with the last, which takes the rounding, and a month after takes none", async () => {
            await advance("sa1", "ehab", 1000.01, 3, [2026, 10])
            await approve(10)
            await approve(11)
            await approve(12)
            const after = await row("sa1")
            expect(after.installmentsPaid).toBe(3)
            expect(after.repaidAt).toEqual(new Date(DAY_AFTER[12]))
            expect((await stored("ehab")).map(l => [l.month, l.label, l.amount])).toEqual([
                [10, "Salary advance, installment 1 of 3", 333.33],
                [11, "Salary advance, installment 2 of 3", 333.33],
                [12, "Salary advance, installment 3 of 3", 333.35],
            ])
            expect(await installments("ehab", 2027, 1)).toEqual([])
        })

        it("moves on a month approved without it: the next month takes the first", async () => {
            await approve(10)
            await advance("sa1", "ehab", 1000.01, 3, [2026, 10])
            expect(await installments("ehab", 2026, 11)).toEqual([["Salary advance, installment 1 of 3", 333.33, "sa1"]])
            await approve(11)
            expect(await row("sa1")).toEqual({ installmentsPaid: 1, repaidAt: null })
        })

        it("is a line each, the one approved first first", async () => {
            await advance("late", "ehab", 200, 2, [2026, 10], { decidedAt: "2026-10-05T08:00:00Z" })
            await advance("early", "ehab", 300, 3, [2026, 10], { decidedAt: "2026-10-03T08:00:00Z" })
            expect((await installments("ehab", 2026, 10)).map(l => l[2])).toEqual(["early", "late"])
        })

        it("is taken in full from a month whose pay is less: the payslip pays 0, and the rest is a debt", async () => {
            await advance("big", "hana", 20000, 2, [2026, 10])
            await approve(10)
            expect(await row("big")).toEqual({ installmentsPaid: 1, repaidAt: null })
            const { rows: [slip] } = await db.query(`SELECT "netAmount"::float AS net, "carriedAmount"::float AS carried FROM "Payslip" WHERE "userId" = 'hana'`)
            expect(slip).toEqual({ net: 0, carried: 2000 })
            const { rows: debts } = await db.query(`SELECT amount::float AS amount, source FROM "Debt" WHERE "userId" = 'hana'`)
            expect(debts).toEqual([{ amount: 2000, source: "PAYSLIP_CARRY" }])
        })

        it("shows an approved month with the installments it was approved with", async () => {
            await advance("sa1", "ehab", 1000.01, 3, [2026, 10])
            await approve(10)
            await approve(11)
            const lines = async (month: number) => (await Payroll.PayrollRunService.view("c1", 2026, month)).register.entries
                .find(e => e.userId === "ehab")!.lines.filter(l => l.source === "SALARY_ADVANCE").map(l => [l.label, l.amountMinor / 100, l.sourceId])
            expect(await lines(10)).toEqual([["Salary advance, installment 1 of 3", 333.33, "sa1"]])
            expect(await lines(11)).toEqual([["Salary advance, installment 2 of 3", 333.33, "sa1"]])
            expect(await lines(12)).toEqual([["Salary advance, installment 3 of 3", 333.35, "sa1"]])
        })

        it("waits for whoever holds a salary advance being paid back, then takes the next installment", async () => {
            await advance("sa1", "ehab", 1000.01, 3, [2026, 10])
            await db.query("BEGIN")
            let approving: Promise<unknown> | null = null
            try {
                await db.query(`SELECT 1 FROM "SalaryAdvance" WHERE id = 'sa1' FOR UPDATE`)
                // Another month's approval took the first meanwhile.
                await db.query(`UPDATE "SalaryAdvance" SET "installmentsPaid" = 1 WHERE id = 'sa1'`)
                approving = Payroll.PayrollRunService.approve("c1", 2026, 10, admin)
                await new Promise(resolve => setTimeout(resolve, 500))
            } finally {
                await db.query("COMMIT")
            }
            expect(await approving).toEqual({ runId: expect.any(String) })
            expect(await row("sa1")).toEqual({ installmentsPaid: 2, repaidAt: null })
            expect((await stored("ehab")).map(l => l.label)).toEqual(["Salary advance, installment 2 of 3"])
        })

        it("counts only the next one not taken, and nothing from a payslip of someone left out", async () => {
            const { SalaryAdvanceRepayService } = await import("@/lib/services/salary-advance-repay.service")
            const { prisma } = await import("@/lib/prisma")
            await advance("sa1", "ehab", 1000.01, 3, [2026, 10], { installmentsPaid: 1 })
            const line = (n: number) => ({ source: "SALARY_ADVANCE", sourceId: "sa1", label: `Salary advance, installment ${n} of 3` })
            // The first again, taken already: undone rather than taken twice.
            await expect(prisma.$transaction(tx => SalaryAdvanceRepayService.count(tx, [{ excluded: false, lines: [line(1)] }])))
                .rejects.toThrow("SALARY_ADVANCE_INSTALLMENT_CHANGED")
            expect(await prisma.$transaction(tx => SalaryAdvanceRepayService.count(tx, [{ excluded: true, lines: [line(2)] }])))
                .toEqual({ installments: 0, repaid: 0 })
            expect(await row("sa1")).toEqual({ installmentsPaid: 1, repaidAt: null })
            expect(await prisma.$transaction(tx => SalaryAdvanceRepayService.count(tx, [{ excluded: false, lines: [line(2)] }])))
                .toEqual({ installments: 1, repaid: 0 })
            expect(await row("sa1")).toEqual({ installmentsPaid: 2, repaidAt: null })
        })

        it("is in the approval's audit log: how many installments it took and how many it repaid", async () => {
            await advance("sa1", "ehab", 1000, 1, [2026, 10])
            await advance("sa2", "hana", 600, 3, [2026, 10])
            const { runId } = await approve(10)
            const { rows: [log] } = await db.query(`SELECT details FROM "AuditLog" WHERE action = 'APPROVE_PAYROLL' AND "entityId" = $1`, [runId])
            expect(log.details.salaryAdvances).toEqual({ installments: 2, repaid: 1 })
        })
    })

    describe("once repaid", () => {
        it("isn't open: another may be asked for, and its installments aren't among their other debts", async () => {
            await advance("open", "ehab", 1200, 3, [2026, 10])
            const before = await Advances.SalaryAdvanceService.offer("ehab")
            expect(before?.closed).toEqual({ reason: "OPEN", status: "APPROVED" })
            expect(before?.otherDebtsMinor).toBe(40000)
            await db.query(`UPDATE "SalaryAdvance" SET "installmentsPaid" = 3, "repaidAt" = now() WHERE id = 'open'`)
            const after = await Advances.SalaryAdvanceService.offer("ehab")
            expect(after?.closed).toBeNull()
            expect(after?.otherDebtsMinor).toBe(0)
        })
    })

    describe("the table", () => {
        const refused = async (q: string) => {
            await expect(db.query(q)).rejects.toThrow(/SalaryAdvance_repaying/)
        }

        it("takes no more than its months, only on an approved one, and is repaid exactly when all are taken", async () => {
            await advance("sa1", "ehab", 600, 3, [2026, 10])
            await advance("waits", "hana", 600, 3, [2026, 10], { status: "PENDING", payMethod: null, decidedAt: null, decidedById: null })
            await refused(`UPDATE "SalaryAdvance" SET "installmentsPaid" = 4, "repaidAt" = now() WHERE id = 'sa1'`)
            await refused(`UPDATE "SalaryAdvance" SET "installmentsPaid" = -1 WHERE id = 'sa1'`)
            await refused(`UPDATE "SalaryAdvance" SET "installmentsPaid" = 1 WHERE id = 'waits'`)
            await refused(`UPDATE "SalaryAdvance" SET "installmentsPaid" = 3 WHERE id = 'sa1'`)
            await refused(`UPDATE "SalaryAdvance" SET "installmentsPaid" = 2, "repaidAt" = now() WHERE id = 'sa1'`)
            await db.query(`UPDATE "SalaryAdvance" SET "installmentsPaid" = 3, "repaidAt" = now() WHERE id = 'sa1'`)
            expect((await row("sa1")).installmentsPaid).toBe(3)
        })
    })

    describe("the profile's card", () => {
        it("has each approved one, those being paid back first, with what's paid back, what's left and the next installment", async () => {
            // Approved just before midnight in UTC: the 20th already in Cairo, the company's calendar.
            await advance("old", "ehab", 500, 1, [2026, 3], { installmentsPaid: 1, repaidAt: "2026-04-15T08:00:00Z", decidedAt: "2026-02-19T23:00:00Z" })
            await advance("sa1", "ehab", 1000.01, 3, [2026, 10])
            await advance("waits", "ehab", 600, 3, [2026, 12], { status: "PENDING", payMethod: null, decidedAt: null, decidedById: null })
            await advance("theirs", "tarek", 600, 3, [2026, 10])
            await approve(10)
            expect(await Advances.SalaryAdvanceService.balance("ehab")).toEqual({ advances: [
                {
                    id: "sa1", amountMinor: 100001, months: 3, taken: 1, paidMinor: 33333, leftMinor: 66668, approvedOn: "2026-10-02", repaid: false,
                    next: { year: 2026, month: 11, number: 2, amountMinor: 33333 },
                    // Settling early and moving the next installment (§7.5, step 5a): lib/salary-advance-manage.db.test.ts.
                    settled: null, moveTo: expect.any(Array), atEnd: null, owed: false,
                },
                { id: "old", amountMinor: 50000, months: 1, taken: 1, paidMinor: 50000, leftMinor: 0, approvedOn: "2026-02-20", repaid: true, next: null, settled: null, moveTo: [], atEnd: null, owed: false },
            ] })
            expect(await Advances.SalaryAdvanceService.balance("hana")).toEqual({ advances: [] })
        })
    })
})

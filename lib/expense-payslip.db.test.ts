import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "./permissions/test-actors"

/**
 * An expense paid back on the next payslip (LATER_CHANGES_PLAN.md §7.25,
 * 25b-2; DESIGN.md §5.5, Expenses, Pay back), against a real Postgres built
 * from the migrations, with made-up people: which month Pay back offers, and
 * none where there's no payroll or they've left; added once, as it was seen;
 * the month's line, never taxed, its own month or a later one; approving the
 * month marks each paid and tells whose it is; and what's paid is what was
 * held.
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

vi.mock("@/lib/storage", () => ({
    supabase: { storage: { from: () => ({ exists: async () => ({ data: true }), remove: async () => ({ data: [], error: null }) }) } },
    uploadToCloud: async () => { throw new Error("no uploads here") },
}))

// Amal is One's Admin; Ehab and Hana work for One; Omar is Two's Admin and Fady works for Two, which has no payroll.
const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now()), ('c2', 'Two', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1'),
 ('e2', 'e2@x', 'p', 'Hana', 'One', 'EMPLOYEE', 2026, 'e2', 'c1'),
 ('o1', 'o1@x', 'p', 'Omar', 'Two', 'ADMIN', 2026, 'o1', 'c2'),
 ('f1', 'f1@x', 'p', 'Fady', 'Two', 'EMPLOYEE', 2026, 'f1', 'c2');
`

/** Paying back is high-risk: each with a code entered just now. */
const as = (id: string, role: string, companyId: string) => ({ user: { ...withGrants({ id, role, companyId, name: `${role} ${id}` }), mfaEnabled: true, stepUpAt: Date.now() } })
const AMAL = () => as("a1", "ADMIN", "c1")
const OMAR = () => as("o1", "ADMIN", "c2")
const approver = { user: { id: "a1", role: "ADMIN", companyId: "c1" } }

/** During November; and the day each month's payroll is approved, in the month after. */
const IN_NOVEMBER = "2026-11-20T10:00:00Z"
const APPROVING = { 10: "2026-11-15T10:00:00Z", 11: "2026-12-15T10:00:00Z", 12: "2027-01-15T10:00:00Z" } as const

describe.skipIf(!ADMIN_URL)("expenses paid back on the next payslip, in Postgres", () => {
    const dbName = `expense_payslip_test_${Date.now()}`
    let db: Client
    let Expenses: typeof import("@/lib/services/expense.service").ExpenseService
    let Payroll: typeof import("@/lib/services/payroll-run.service").PayrollRunService
    let Deductions: typeof import("@/lib/services/payroll-deduction.service").PayrollDeductionService
    let OnPayslip: typeof import("@/lib/services/expense-payslip.service").ExpensePayslipService
    let prisma: typeof import("@/lib/prisma").prisma

    const refusal = async (p: Promise<unknown>) => {
        try {
            await p
        } catch (e) {
            return (e as Error).message
        }
        throw new Error("Not refused")
    }
    /** One of theirs, approved, as deciding leaves it. */
    let n = 0
    const approved = async (userId: string, amount: string, companyId = "c1") => {
        const id = `x${++n}`
        await db.query(
            `INSERT INTO "Expense"(id, "companyId", "userId", "addedById", amount, "spentOn", purpose, status, "decidedAt", "decidedById", "createdAt", "updatedAt")
             VALUES ($1, $2, $3, $3, $4, '2026-11-10', 'Taxi', 'APPROVED', '2026-11-11T09:00:00Z', NULL, now(), now())`, [id, companyId, userId, amount])
        return id
    }
    const seenOf = async (id: string) => new Date((await db.query(`SELECT "updatedAt" FROM "Expense" WHERE id = $1`, [id])).rows[0].updatedAt).toISOString()
    const pay = async (id: string, way: string, actor = AMAL()) => Expenses.payBack(id, actor, { way, seenAt: await seenOf(id) })
    const stateOf = async (id: string) => (await db.query(
        `SELECT status::text, "payWay"::text AS way, "payslipYear" AS year, "payslipMonth" AS month, "paidById", "paidAt" IS NOT NULL AS paid FROM "Expense" WHERE id = $1`, [id])).rows[0]
    const lineOf = async (userId: string, year: number, month: number) => {
        const { register } = await Payroll.compute("c1", year, month)
        return register.entries.find(e => e.userId === userId)!.lines.filter(l => l.source === "EXPENSE").map(l => [l.kind, l.label, l.amountMinor / 100])
    }
    const approve = async (month: 10 | 11 | 12) => {
        vi.setSystemTime(new Date(APPROVING[month]))
        const out = await Payroll.approve("c1", 2026, month, approver)
        expect(out).toEqual({ runId: expect.any(String) })
        vi.setSystemTime(new Date(IN_NOVEMBER))
        return (out as { runId: string }).runId
    }
    const told = async (relatedId: string) => (await db.query(`SELECT "userId", "messageKey" FROM "Notification" WHERE "relatedId" = $1`, [relatedId])).rows.map(r => `${r.userId} ${r.messageKey}`)

    beforeAll(async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date(IN_NOVEMBER) })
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
        await db.query(`INSERT INTO "Package"(id, name, "hasHR", "updatedAt") VALUES ('pk', 'No payroll', false, now())`)
        await db.query(`UPDATE "Company" SET "packageId" = 'pk' WHERE id = 'c2'`)
        await db.query(`INSERT INTO "EmploymentEvent"(id, "userId", type, "effectiveFrom") VALUES
            ('h1', 'e1', 'HIRED', '2025-12-31 22:00'), ('h2', 'e2', 'HIRED', '2025-12-31 22:00'), ('h3', 'f1', 'HIRED', '2025-12-31 22:00')`)
        await db.query(`INSERT INTO "SalaryChange"(id, "userId", "monthlyAmount", "effectiveFrom") VALUES
            ('s1', 'e1', 10000, '2025-12-31 22:00'), ('s2', 'e2', 8000, '2025-12-31 22:00'), ('s3', 'f1', 9000, '2025-12-31 22:00')`)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        Expenses = (await import("@/lib/services/expense.service")).ExpenseService
        Payroll = (await import("@/lib/services/payroll-run.service")).PayrollRunService
        Deductions = (await import("@/lib/services/payroll-deduction.service")).PayrollDeductionService
        OnPayslip = (await import("@/lib/services/expense-payslip.service")).ExpensePayslipService
        prisma = (await import("@/lib/prisma")).prisma
    }, 180_000)

    afterEach(async () => {
        vi.setSystemTime(new Date(IN_NOVEMBER))
        await db.query(`DELETE FROM "PayrollRun"`)
        await db.query(`DELETE FROM "Debt"`)
        await db.query(`DELETE FROM "Expense"`)
        await db.query(`DELETE FROM "PayrollDeduction"`)
        await db.query(`DELETE FROM "Notification"`)
        await db.query(`DELETE FROM "AuditLog"`)
        await db.query(`UPDATE "User" SET status = 'ACTIVE' WHERE id = 'e2'`)
    })

    afterAll(async () => {
        vi.useRealTimers()
        await prisma?.$disconnect()
        await db?.end()
        const root = new Client({ connectionString: ADMIN_URL })
        await root.connect()
        await root.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await root.end()
    })

    describe("Pay back", () => {
        it("offers the payslip of the month it was spent in, or the next one's once that one is approved", async () => {
            const id = await approved("e1", "180.00")
            expect((await Expenses.payBackFor(id, AMAL())).payslip).toEqual({ year: 2026, month: 11 })
            await approve(11)
            expect((await Expenses.payBackFor(id, AMAL())).payslip).toEqual({ year: 2026, month: 12 })
        })

        it("goes by the day it was spent, not the day it's approved or paid back (LATER_CHANGES_PLAN.md §7.85)", async () => {
            const id = await approved("e1", "180.00")
            await db.query(`UPDATE "Expense" SET "spentOn" = '2026-10-29' WHERE id = $1`, [id])
            expect((await Expenses.payBackFor(id, AMAL())).payslip).toEqual({ year: 2026, month: 10 })
            await approve(10)
            expect((await Expenses.payBackFor(id, AMAL())).payslip).toEqual({ year: 2026, month: 11 })
            await pay(id, "PAYSLIP")
            expect(await stateOf(id)).toMatchObject({ way: "PAYSLIP", year: 2026, month: 11 })
        })

        it("offers no payslip where the company has no payroll, or whose it is has left, and refuses one", async () => {
            const fady = await approved("f1", "90.00", "c2")
            expect((await Expenses.payBackFor(fady, OMAR())).payslip).toBeNull()
            expect(await refusal(pay(fady, "PAYSLIP", OMAR()))).toBe("EXPENSE_PAYSLIP_UNAVAILABLE")
            const hana = await approved("e2", "50.00")
            for (const status of ["ARCHIVED", "DELETED"]) {
                await db.query(`UPDATE "User" SET status = $1::"UserStatus" WHERE id = 'e2'`, [status])
                expect((await Expenses.payBackFor(hana, AMAL())).payslip, status).toBeNull()
                expect(await refusal(pay(hana, "PAYSLIP")), status).toBe("EXPENSE_PAYSLIP_UNAVAILABLE")
            }
            expect(await stateOf(hana)).toMatchObject({ status: "APPROVED", way: null, year: null })
        })

        it("offers no payslip to an owner that month, as owners aren't on payroll, and refuses one (Codex on PR 465)", async () => {
            const id = await approved("e2", "70.00")
            await db.query(`INSERT INTO "OwnerPeriod"(id, "userId", "startsAt") VALUES ('own', 'e2', '2026-10-31T22:00:00Z')`)
            try {
                expect((await Expenses.payBackFor(id, AMAL())).payslip).toBeNull()
                expect(await refusal(pay(id, "PAYSLIP"))).toBe("EXPENSE_PAYSLIP_UNAVAILABLE")
                // Paid back another way instead.
                await pay(id, "CASH")
                expect(await stateOf(id)).toMatchObject({ status: "PAID", way: "CASH" })
            } finally {
                await db.query(`DELETE FROM "OwnerPeriod" WHERE id = 'own'`)
            }
        })

        it("adds it once, for the month it named; it stays approved, and can't be paid another way", async () => {
            const id = await approved("e1", "180.00")
            await pay(id, "PAYSLIP")
            expect(await stateOf(id)).toEqual({ status: "APPROVED", way: "PAYSLIP", year: 2026, month: 11, paidById: "a1", paid: false })
            expect(await refusal(pay(id, "PAYSLIP"))).toBe("EXPENSE_ALREADY_PAID")
            expect(await refusal(pay(id, "CASH"))).toBe("EXPENSE_ALREADY_PAID")
            const { rows: [log] } = await db.query(`SELECT details FROM "AuditLog" WHERE action = 'PAY_EXPENSE' AND "entityId" = $1`, [id])
            expect(log.details).toMatchObject({ way: "PAYSLIP", payslipYear: 2026, payslipMonth: 11, forUserId: "e1", amount: "180.00" })
            // On the list: no Pay back, and the month it waits for.
            const { rows } = await Expenses.list(AMAL(), {})
            expect(rows.find(r => r.id === id)).toMatchObject({ mayPay: false, payWay: "PAYSLIP", payslip: { year: 2026, month: 11 } })
        })

        it("one whose owner leaves payroll after it was added is offered Pay back again, and paid another way (Codex on PR 465)", async () => {
            for (const [how, leave, undo] of [
                ["removed", `UPDATE "User" SET status = 'DELETED' WHERE id = 'e2'`, `UPDATE "User" SET status = 'ACTIVE' WHERE id = 'e2'`],
                ["made an owner", `INSERT INTO "OwnerPeriod"(id, "userId", "startsAt") VALUES ('later', 'e2', '2026-10-31T22:00:00Z')`, `DELETE FROM "OwnerPeriod" WHERE id = 'later'`],
            ]) {
                const id = await approved("e2", "45.00")
                await pay(id, "PAYSLIP")
                const rowOf = async () => (await Expenses.list(AMAL(), {})).rows.find(r => r.id === id)
                expect((await rowOf())?.mayPay, how).toBe(false)
                await db.query(leave)
                try {
                    expect((await rowOf())?.mayPay, how).toBe(true)
                    await pay(id, "CASH")
                    expect(await stateOf(id), how).toMatchObject({ status: "PAID", way: "CASH", year: null, month: null, paid: true })
                } finally {
                    await db.query(undo)
                }
            }
        })

        it("refuses one changed since Pay back showed it", async () => {
            const id = await approved("e1", "180.00")
            const seen = await seenOf(id)
            await db.query(`UPDATE "Expense" SET "updatedAt" = now() + interval '1 minute' WHERE id = $1`, [id])
            expect(await refusal(Expenses.payBack(id, AMAL(), { way: "PAYSLIP", seenAt: seen }))).toBe("EXPENSE_CHANGED")
            expect(await stateOf(id)).toMatchObject({ way: null, year: null })
        })
    })

    describe("on the month's payroll", () => {
        it("is one line, Expenses paid back, for all of theirs, from its month on, and none before", async () => {
            await pay(await approved("e1", "180.00"), "PAYSLIP")
            await pay(await approved("e1", "20.50"), "PAYSLIP")
            await approved("e1", "999.00") // approved, not added to a payslip
            expect(await lineOf("e1", 2026, 11)).toEqual([["EARNING", "Expenses paid back", 200.5]])
            expect(await lineOf("e1", 2026, 10)).toEqual([])
            expect(await lineOf("e1", 2026, 12)).toEqual([["EARNING", "Expenses paid back", 200.5]])
            expect(await lineOf("e2", 2026, 11)).toEqual([])
        })

        it("isn't taxed", async () => {
            await Deductions.save("c1", { incomeTax: "10", socialInsurance: "0", more: [] }, approver)
            await pay(await approved("e1", "500.00"), "PAYSLIP")
            const { register } = await Payroll.compute("c1", 2026, 11)
            const lines = register.entries.find(e => e.userId === "e1")!.lines.map(l => [l.source, l.amountMinor / 100])
            expect(lines).toEqual([["SALARY", 10000], ["INCOME_TAX", 1000], ["EXPENSE", 500]])
        })

        it("approving the month marks each it paid, that day, tells whose it is, and the audit log counts them", async () => {
            const a = await approved("e1", "180.00")
            const b = await approved("e1", "20.50")
            await pay(a, "PAYSLIP")
            await pay(b, "PAYSLIP")
            const runId = await approve(11)
            for (const id of [a, b]) {
                expect(await stateOf(id)).toMatchObject({ status: "PAID", way: "PAYSLIP", year: 2026, month: 11, paid: true })
                expect(await told(id)).toEqual(["e1 notice_expense_paid"])
            }
            const { rows: [log] } = await db.query(`SELECT details FROM "AuditLog" WHERE action = 'APPROVE_PAYROLL' AND "entityId" = $1`, [runId])
            expect(log.details.expensesPaid).toBe(2)
            // The approved month shows the line as it was paid; the next takes none of them again.
            const view = await Payroll.view("c1", 2026, 11)
            expect(view.register.entries.find(e => e.userId === "e1")!.lines.filter(l => l.source === "EXPENSE").map(l => l.amountMinor / 100)).toEqual([200.5])
            expect(await lineOf("e1", 2026, 12)).toEqual([])
            const { rows: paidLine } = await db.query(`SELECT l.label, l.amount::float AS amount FROM "PayslipLine" l JOIN "Payslip" p ON p.id = l."payslipId" WHERE p."userId" = 'e1' AND l.source = 'EXPENSE'`)
            expect(paidLine).toEqual([{ label: "Expenses paid back", amount: 200.5 }])
        })

        it("one a month before passed on is taken by the next, and keeps the month that paid it", async () => {
            const id = await approved("e1", "75.00")
            await pay(id, "PAYSLIP")
            // Kept for October, as one whose month was approved without it would be.
            await db.query(`UPDATE "Expense" SET "payslipMonth" = 10 WHERE id = $1`, [id])
            await approve(11)
            expect(await stateOf(id)).toMatchObject({ status: "PAID", year: 2026, month: 11 })
        })

        it("adding one waits for an approval under way, then names the month after (Codex on PR 465)", async () => {
            const id = await approved("e1", "60.00")
            const seen = await seenOf(id)
            // An approval under way: it holds the company's lock until November is approved.
            const other = new Client({ connectionString: process.env.POSTGRES_PRISMA_URL })
            await other.connect()
            try {
                await other.query("BEGIN")
                await other.query(`SELECT pg_advisory_xact_lock(hashtext('expense-payslip:c1'))`)
                const adding = Expenses.payBack(id, AMAL(), { way: "PAYSLIP", seenAt: seen })
                await new Promise(r => setTimeout(r, 300))
                expect(await stateOf(id)).toMatchObject({ way: null })
                await other.query(`INSERT INTO "PayrollRun"(id, "companyId", month, year, status, "payrollDay", "updatedAt") VALUES ('nov', 'c1', 11, 2026, 'APPROVED', 1, now())`)
                await other.query("COMMIT")
                await adding
            } finally {
                await other.end()
            }
            expect(await stateOf(id)).toMatchObject({ way: "PAYSLIP", year: 2026, month: 12 })
        })

        it("marks paid only what the payslips paid: one changed meanwhile undoes the approval", async () => {
            const id = await approved("e1", "40.00")
            await pay(id, "PAYSLIP")
            const due = await OnPayslip.dueIn("c1", 2026, 11)
            await db.query(`UPDATE "Expense" SET status = 'PAID', "paidAt" = now() WHERE id = $1`, [id])
            expect(await refusal(prisma.$transaction(tx => OnPayslip.markPaid(tx, due, [{ userId: "e1", excluded: false, lines: [{ source: "EXPENSE" }] }], new Date(), { year: 2026, month: 11 }, approver.user)))).toBe("EXPENSE_PAYSLIP_CHANGED")
            // Someone left out of the month, or with no line, has none marked.
            await db.query(`UPDATE "Expense" SET status = 'APPROVED', "paidAt" = NULL WHERE id = $1`, [id])
            expect(await prisma.$transaction(tx => OnPayslip.markPaid(tx, due, [{ userId: "e1", excluded: true, lines: [{ source: "EXPENSE" }] }], new Date(), { year: 2026, month: 11 }, approver.user))).toBe(0)
            expect(await prisma.$transaction(tx => OnPayslip.markPaid(tx, due, [{ userId: "e1", excluded: false, lines: [] }], new Date(), { year: 2026, month: 11 }, approver.user))).toBe(0)
            expect(await stateOf(id)).toMatchObject({ status: "APPROVED", paid: false })
        })
    })

    describe("the database", () => {
        it("keeps a month exactly with the payslip way, a real one, and no other way while approved", async () => {
            const id = await approved("e1", "10.00")
            const bad = async (set: string) => refusal(db.query(`UPDATE "Expense" SET ${set} WHERE id = '${id}'`))
            expect(await bad(`"payWay" = 'PAYSLIP'`)).toMatch(/Expense_payslip/)
            expect(await bad(`"payslipYear" = 2026, "payslipMonth" = 11`)).toMatch(/Expense_payslip/)
            expect(await bad(`"payWay" = 'PAYSLIP', "payslipYear" = 2026, "payslipMonth" = 13`)).toMatch(/Expense_payslip/)
            expect(await bad(`"payWay" = 'CASH'`)).toMatch(/Expense_payslip/)
            await db.query(`UPDATE "Expense" SET "payWay" = 'PAYSLIP', "payslipYear" = 2026, "payslipMonth" = 11 WHERE id = $1`, [id])
        })
    })
})

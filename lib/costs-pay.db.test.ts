import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { pendingCostsWhere } from "@/lib/services/costs-query"
import { TaskService } from "@/lib/services/task.service"
import { stepUpConfirmed, withGrants } from "@/lib/permissions/test-actors"

/**
 * One employee's costs on the Costs page, and Mark all as paid for them
 * (CLIENTS_PLAN.md §1), against a real Postgres built from the migrations:
 * which tasks list for them, and that paying them pays their shares only.
 * The shares are JSON, so what is checked is how Postgres reads them: a share
 * with no status is still to pay, though to Postgres the key isn't there.
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")
const BEFORE_ROLES = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'),
 ('e1', 'e1@x', 'p', 'Ali', 'Hassan', 'EMPLOYEE', 2026, 'e1', 'c1'),
 ('e2', 'e2@x', 'p', 'Mona', 'Adel', 'EMPLOYEE', 2026, 'e2', 'c1');
`
const admin = withGrants({ id: "a1", role: "ADMIN", companyId: "c1" })
const session = { user: admin }

describe.skipIf(!ADMIN_URL)("one employee's costs, in Postgres", () => {
    const dbName = `costs_pay_test_${Date.now()}`
    let db: Client

    /** A reviewed task waiting to be paid, shared by Ali and Mona; its total is its shares' unless given. */
    const task = async (id: string, shares: Record<string, number> | null, statuses: object | null, total = shares ? Object.values(shares).reduce((a, b) => a + b, 0) : 300) => {
        await db.query(`INSERT INTO "Task"(id, title, description, status, deadline, "totalCost", "memberCosts", "memberPaymentStatus", "companyId", "updatedAt")
            VALUES ($1, $1, '', 'APPROVED', now(), $4, $2, $3, 'c1', now())`, [id, shares, statuses, total])
        await db.query(`INSERT INTO "_MultipleAssignees"("A", "B") VALUES ($1, 'e1'), ($1, 'e2')`, [id])
    }
    const listed = async (employeeId?: string) => {
        const { prisma } = await import("@/lib/prisma")
        const where = await pendingCostsWhere(admin, { employeeId })
        return (await prisma.task.findMany({ where: where!, select: { id: true }, orderBy: { id: "asc" } })).map(t => t.id)
    }
    const row = async (id: string) => (await db.query(`SELECT "memberPaymentStatus" AS paid, "paymentStatus" AS task, status FROM "Task" WHERE id = $1`, [id])).rows[0]

    beforeAll(async () => {
        const server = new Client({ connectionString: ADMIN_URL })
        await server.connect()
        await server.query(`CREATE DATABASE ${dbName}`)
        await server.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const m of MIGRATIONS) {
            await db.query(sql(m))
            if (m === "20260920000000_team_leader") await db.query(BEFORE_ROLES)
        }
        process.env.POSTGRES_PRISMA_URL = url.toString()
    }, 180_000)

    afterAll(async () => {
        await (await import("@/lib/prisma")).prisma.$disconnect()
        await db?.end()
        const server = new Client({ connectionString: ADMIN_URL })
        await server.connect()
        await server.query(`DROP DATABASE IF EXISTS ${dbName}`)
        await server.end()
    })

    it("lists the tasks where their share is still to pay, a share with no status among them", async () => {
        await task("t1-both", { e1: 100, e2: 200 }, { e1: "PENDING_PAYMENT", e2: "PENDING_PAYMENT" })
        await task("t2-ali-paid", { e1: 100, e2: 200 }, { e1: "PAID", e2: "PENDING_PAYMENT" })
        await task("t3-mona-unmarked", { e1: 100, e2: 200 }, { e1: "PENDING_PAYMENT" })
        await task("t4-no-statuses", { e1: 100, e2: 200 }, null)
        await task("t5-mona-nothing", { e1: 100, e2: 0 }, {})
        await task("t6-mona-paid", { e1: 100, e2: 200 }, { e2: "PAID" })
        await task("t7-not-split", null, null)
        expect(await listed("e2")).toEqual(["t1-both", "t2-ali-paid", "t3-mona-unmarked", "t4-no-statuses"])
        expect(await listed("e1")).toEqual(["t1-both", "t3-mona-unmarked", "t4-no-statuses", "t5-mona-nothing", "t6-mona-paid"])
        // With no one picked, every task still waiting, as before.
        expect(await listed()).toHaveLength(7)
    })

    it("pays the picked employee's share only, and the task once no share is left", async () => {
        const ids = await listed("e2")
        expect(await TaskService.bulkUpdatePayment(ids, session, "e2")).toEqual({ count: 4 })
        expect(await row("t1-both")).toEqual({ paid: { e1: "PENDING_PAYMENT", e2: "PAID" }, task: "PENDING_PAYMENT", status: "APPROVED" })
        expect(await row("t2-ali-paid")).toEqual({ paid: { e1: "PAID", e2: "PAID" }, task: "PAID", status: "COMPLETED" })
        expect(await row("t3-mona-unmarked")).toEqual({ paid: { e1: "PENDING_PAYMENT", e2: "PAID" }, task: "PENDING_PAYMENT", status: "APPROVED" })
        expect(await row("t4-no-statuses")).toEqual({ paid: { e2: "PAID" }, task: "PENDING_PAYMENT", status: "APPROVED" })
        // Nothing of Mona's is left to list, and Ali's shares are where they were.
        expect(await listed("e2")).toEqual([])
        expect(await listed("e1")).toEqual(["t1-both", "t3-mona-unmarked", "t4-no-statuses", "t5-mona-nothing", "t6-mona-paid"])
    })

    it("pays both shares when both employees are paid at once", async () => {
        await task("t8-race", { e1: 100, e2: 200 }, { e1: "PENDING_PAYMENT", e2: "PENDING_PAYMENT" })
        // Each write waits half a second, so the two payments overlap: each
        // read the task before the other wrote it.
        await db.query(`CREATE FUNCTION slow_task() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.5); RETURN NEW; END $$;
            CREATE TRIGGER slow_task BEFORE UPDATE ON "Task" FOR EACH ROW EXECUTE FUNCTION slow_task()`)
        try {
            await Promise.all([TaskService.bulkUpdatePayment(["t8-race"], session, "e1"), TaskService.bulkUpdatePayment(["t8-race"], session, "e2")])
        } finally {
            await db.query(`DROP TRIGGER slow_task ON "Task"; DROP FUNCTION slow_task()`)
        }
        expect(await row("t8-race")).toEqual({ paid: { e1: "PAID", e2: "PAID" }, task: "PAID", status: "COMPLETED" })
    })

    it("pays a task from its own page once no share is left, whoever else has a status", async () => {
        // Mona has a status but no share; Ali's share removed down to nothing.
        await task("t9-no-share", { e1: 100 }, { e1: "PENDING_PAYMENT", e2: "PENDING_PAYMENT" })
        await task("t10-zero-share", { e1: 0, e2: 200 }, { e1: "PENDING_PAYMENT", e2: "PENDING_PAYMENT" })
        await TaskService.updatePayment("t9-no-share", session, { paymentStatus: "PAID", targetUserId: "e1" })
        await TaskService.updatePayment("t10-zero-share", session, { paymentStatus: "PAID", targetUserId: "e2" })
        // Paid, as the Costs page counts it: it lists neither once nothing is left to pay.
        expect(await row("t9-no-share")).toMatchObject({ task: "PAID", status: "COMPLETED" })
        expect(await row("t10-zero-share")).toMatchObject({ task: "PAID", status: "COMPLETED" })
        // And one with a share left stays waiting for it.
        await task("t11-ali-owes", { e1: 100, e2: 200 }, { e1: "PENDING_PAYMENT", e2: "PENDING_PAYMENT" })
        await TaskService.updatePayment("t11-ali-owes", session, { paymentStatus: "PAID", targetUserId: "e2" })
        expect(await row("t11-ali-owes")).toMatchObject({ task: "PENDING_PAYMENT", status: "APPROVED" })
    })

    it("keeps a task waiting while some of its cost is no one's share, until the task is paid whole", async () => {
        // 100 EGP from before shares, then Ali's 50: his share is all that's split.
        await task("t12-old-cost", { e1: 50 }, { e1: "PENDING_PAYMENT" }, 150)
        await task("t13-old-cost", { e1: 50 }, { e1: "PENDING_PAYMENT" }, 150)
        await TaskService.updatePayment("t12-old-cost", session, { paymentStatus: "PAID", targetUserId: "e1" })
        await TaskService.bulkUpdatePayment(["t13-old-cost"], session, "e1")
        expect(await row("t12-old-cost")).toEqual({ paid: { e1: "PAID" }, task: "PENDING_PAYMENT", status: "APPROVED" })
        expect(await row("t13-old-cost")).toEqual({ paid: { e1: "PAID" }, task: "PENDING_PAYMENT", status: "APPROVED" })
        // Still listed with no one picked, where its own 100 EGP is, and paid with it.
        expect(await listed()).toContain("t12-old-cost")
        await TaskService.bulkUpdatePayment(["t12-old-cost"], session)
        expect(await row("t12-old-cost")).toMatchObject({ task: "PAID", status: "COMPLETED" })
    })

    it("pays every share of each task with no one picked, as before", async () => {
        await TaskService.bulkUpdatePayment(["t1-both", "t7-not-split"], session)
        expect(await row("t1-both")).toEqual({ paid: { e1: "PAID", e2: "PAID" }, task: "PAID", status: "COMPLETED" })
        expect(await row("t7-not-split")).toMatchObject({ task: "PAID", status: "COMPLETED" })
    })

    it("quotes exact task costs and keeps a linked payslip out of the Expenses page", async () => {
        const { taskCostPaymentQuote } = await import("@/lib/services/task-cost-payment-query")
        const { ExpenseService } = await import("@/lib/services/expense.service")
        const { ExpensePayslipService } = await import("@/lib/services/expense-payslip.service")
        await task("item-payments", { e1: 50 }, {})
        await db.query(`INSERT INTO "TaskCost" (id, "taskId", "authorId", description, amount, "fromAdvance") VALUES
            ('item1', 'item-payments', 'e1', 'Travel', 35, 5),
            ('item2', 'item-payments', 'e1', 'Parking', 20, 0)`)
        const quote = await taskCostPaymentQuote(admin, { search: "item-payments" }, { all: true })
        expect(quote).toMatchObject({ total: 50, unresolvedCount: 0 })
        expect(quote.rows.map(r => r.costId).sort()).toEqual(["item1", "item2"])
        expect(await taskCostPaymentQuote(admin, {}, { costId: "item1" })).toMatchObject({
            total: 30, rows: [{ costId: "item1", amount: 30, userId: "e1" }],
        })
        expect(await taskCostPaymentQuote(admin, { employeeId: "e2" }, { costId: "item1" })).toMatchObject({ rows: [] })

        await db.query(`INSERT INTO "Expense"
            (id, "companyId", "userId", "taskCostId", amount, "spentOn", purpose, status, "decidedAt", "updatedAt", "payWay", "payslipYear", "payslipMonth")
            VALUES ('linked-payroll', 'c1', 'e1', 'item1', 30, now(), 'Travel', 'APPROVED', now(), now(), 'PAYSLIP', 2026, 12)`)
        const updated = await taskCostPaymentQuote(admin, { search: "item-payments" }, { all: true })
        expect(updated).toMatchObject({ total: 20, rows: [{ costId: "item2" }] })
        expect(updated.digest).not.toBe(quote.digest)
        expect(await ExpenseService.list(session, {})).toMatchObject({ total: 0 })
        await expect(ExpenseService.payBackFor("linked-payroll", session)).rejects.toThrow("EXPENSE_NOT_FOUND")
        expect((await ExpensePayslipService.dueIn("c1", 2026, 12)).get("e1")).toEqual({ amountMinor: 3000, ids: ["linked-payroll"] })
    })


    it("records a cash payment once and closes only a fully reimbursed share", async () => {
        const { taskCostPaymentQuote } = await import("@/lib/services/task-cost-payment-query")
        const { recordTaskCostsPayment } = await import("@/lib/services/task-cost-payment.service")
        const payer = { user: stepUpConfirmed(admin) }
        await db.query(`CREATE TABLE live_seen (topic text, event text);
            CREATE OR REPLACE FUNCTION live_signal(topic text, event text) RETURNS void LANGUAGE plpgsql AS $$
            BEGIN
                INSERT INTO live_seen VALUES (topic, event);
            END
            $$`)
        await task("cash-items", { e1: 40 }, {})
        await db.query(`INSERT INTO "TaskCost" (id, "taskId", "authorId", description, amount) VALUES
            ('cash1', 'cash-items', 'e1', 'Travel', 15), ('cash2', 'cash-items', 'e1', 'Taxi', 25)`)
        await db.query("TRUNCATE live_seen")
        const first = { costId: "cash1" }
        const { digest } = await taskCostPaymentQuote(admin, {}, first)
        const results = await Promise.allSettled([
            recordTaskCostsPayment(payer, {}, first, digest!, { way: "CASH" }),
            recordTaskCostsPayment(payer, {}, first, digest!, { way: "CASH" }),
        ])
        expect(results.filter(result => result.status === "fulfilled")).toEqual([{ status: "fulfilled", value: { count: 1, amount: 15 } }])
        expect(results.filter(result => result.status === "rejected")).toEqual([{ status: "rejected", reason: new Error("PAYMENT_LIST_CHANGED") }])
        expect(await row("cash-items")).toMatchObject({ task: "PENDING_PAYMENT" })
        expect((await db.query("SELECT topic, event FROM live_seen WHERE event = 'costs'")).rows)
            .toContainEqual({ topic: "tasks:c1", event: "costs" })
        await expect(TaskService.bulkUpdatePayment(["cash-items"], session)).rejects.toThrow("TASK_COST_PAYMENT_RECORDED")
        await expect(TaskService.updatePayment("cash-items", session, { targetUserId: "e1", paymentStatus: "PAID" })).rejects.toThrow("TASK_COST_PAYMENT_RECORDED")

        const second = { costId: "cash2" }
        const remaining = await taskCostPaymentQuote(admin, {}, second)
        await expect(recordTaskCostsPayment(payer, {}, second, remaining.digest!, { way: "CASH" })).resolves.toEqual({ count: 1, amount: 25 })
        expect(await row("cash-items")).toEqual({ paid: { e1: "PAID" }, task: "PAID", status: "COMPLETED" })
        const ledger = await db.query(`SELECT "taskCostId", amount, "payWay" FROM "Expense" WHERE "taskCostId" LIKE 'cash%' ORDER BY "taskCostId"`)
        expect(ledger.rows).toEqual([
            { taskCostId: "cash1", amount: "15.00", payWay: "CASH" },
            { taskCostId: "cash2", amount: "25.00", payWay: "CASH" },
        ])
    })


    it("completes work whose rating is optional, unrated, as its last cost is paid back on its own (Codex on PR 524)", async () => {
        const { taskCostPaymentQuote } = await import("@/lib/services/task-cost-payment-query")
        const { recordTaskCostsPayment } = await import("@/lib/services/task-cost-payment.service")
        await task("optional-items", { e1: 20 }, {})
        await db.query(`UPDATE "Task" SET "ratingDue" = true, "ratingOptional" = true WHERE id = 'optional-items'`)
        await db.query(`INSERT INTO "TaskCost" (id, "taskId", "authorId", description, amount) VALUES ('optional1', 'optional-items', 'e1', 'Travel', 20)`)
        const only = { costId: "optional1" }
        const { digest } = await taskCostPaymentQuote(admin, {}, only)
        await recordTaskCostsPayment({ user: stepUpConfirmed(admin) }, {}, only, digest!, { way: "CASH" })
        const { rows } = await db.query(`SELECT status, "paymentStatus", "completedUnratedAt" IS NOT NULL AS unrated FROM "Task" WHERE id = 'optional-items'`)
        expect(rows).toEqual([{ status: "COMPLETED", paymentStatus: "PAID", unrated: true }])
        const told = await db.query(`SELECT "userId" FROM "Notification" WHERE type = 'TASK_COMPLETED_UNRATED' AND "relatedId" = 'optional-items' ORDER BY "userId"`)
        expect(told.rows).toEqual([{ userId: "e1" }, { userId: "e2" }])
    })

    it("deducts a task cost into negative running custody after confirming the balance", async () => {
        const { taskCostPaymentQuote } = await import("@/lib/services/task-cost-payment-query")
        const { recordTaskCostsPayment } = await import("@/lib/services/task-cost-payment.service")
        const payer = { user: stepUpConfirmed(admin) }
        await task("custody-items", { e1: 60 }, {})
        await db.query(`INSERT INTO "TaskCost" (id, "taskId", "authorId", description, amount) VALUES
            ('custody1', 'custody-items', 'e1', 'Transport', 60)`)
        await db.query(`UPDATE "Company" SET "cashAdvancesAllowed" = true, "cashAdvancesOn" = true WHERE id = 'c1'`)
        const scope = { costId: "custody1" }
        const { digest } = await taskCostPaymentQuote(admin, {}, scope)
        await expect(recordTaskCostsPayment(payer, {}, scope, digest!, {
            way: "CUSTODY", seenByRecipient: { e1: 1 },
        })).rejects.toThrow("CUSTODY_BALANCE_CHANGED")
        await expect(recordTaskCostsPayment(payer, {}, scope, digest!, {
            way: "CUSTODY", seenByRecipient: { e1: 0 }, fromCustody: 50,
        })).resolves.toEqual({ count: 1, amount: 60 })
        expect(await row("custody-items")).toMatchObject({ task: "PAID" })
        const ledger = await db.query(`SELECT c.amount, c."forTaskId", c."forClientId", e."fromCustody"
            FROM "CashAdvanceEntry" c JOIN "Expense" e ON c."expenseId" = e.id WHERE e."taskCostId" = 'custody1'`)
        expect(ledger.rows).toEqual([{ amount: "-50.00", forTaskId: null, forClientId: null, fromCustody: "50.00" }])
    })


    it("queues a task cost and marks its share paid when payroll takes it", async () => {
        const { prisma } = await import("@/lib/prisma")
        const { taskCostPaymentQuote } = await import("@/lib/services/task-cost-payment-query")
        const { recordTaskCostsPayment } = await import("@/lib/services/task-cost-payment.service")
        const { ExpensePayslipService } = await import("@/lib/services/expense-payslip.service")
        const { ExpenseService } = await import("@/lib/services/expense.service")
        const payer = { user: stepUpConfirmed(admin) }
        await task("payslip-items", { e1: 45 }, {})
        await db.query(`INSERT INTO "TaskCost" (id, "taskId", "authorId", description, amount) VALUES
            ('payroll1', 'payslip-items', 'e1', 'Transport', 45)`)
        // That of the day it was added to its task (LATER_CHANGES_PLAN.md §7.85).
        const { rows: [{ day }] } = await db.query(`SELECT to_char("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') AS day FROM "TaskCost" WHERE id = 'payroll1'`)
        const month = await ExpenseService.payslipMonthOf(prisma, "c1", { status: "ACTIVE", ownerPeriods: [] }, day)
        expect(month).toBeTruthy()
        const scope = { costId: "payroll1" }
        const { digest } = await taskCostPaymentQuote(admin, {}, scope)
        await expect(recordTaskCostsPayment(payer, {}, scope, digest!, {
            way: "PAYSLIP", seenByCost: { payroll1: { ...month!, year: month!.year - 1 } },
        })).rejects.toThrow("PAYMENT_LIST_CHANGED")
        await expect(recordTaskCostsPayment(payer, {}, scope, digest!, {
            way: "PAYSLIP", seenByCost: { payroll1: month! },
        })).resolves.toEqual({ count: 1, amount: 45 })
        expect(await row("payslip-items")).toMatchObject({ task: "PENDING_PAYMENT" })
        expect(await taskCostPaymentQuote(admin, {}, scope)).toMatchObject({ rows: [] })
        const linked = await prisma.expense.findUniqueOrThrow({ where: { taskCostId: "payroll1" }, select: { id: true } })
        await prisma.$transaction(async tx => {
            await ExpensePayslipService.hold(tx, "c1")
            await ExpensePayslipService.markPaid(
                tx,
                new Map([["e1", { amountMinor: 4500, ids: [linked.id] }]]),
                [{ userId: "e1", excluded: false, lines: [{ source: "EXPENSE" }] }],
                new Date(), month!, admin,
            )
        })
        expect(await row("payslip-items")).toMatchObject({ task: "PAID", paid: { e1: "PAID" }, status: "COMPLETED" })
    })


    it("shows only what is left of a share in the person's cost history once some of it is paid back (Codex on PR 524)", async () => {
        const { taskCostPaymentQuote } = await import("@/lib/services/task-cost-payment-query")
        const { recordTaskCostsPayment } = await import("@/lib/services/task-cost-payment.service")
        const { UserService } = await import("@/lib/services/user.service")
        await task("history-items", { e1: 50 }, {})
        await db.query(`UPDATE "Task" SET "paymentStatus" = 'PENDING_PAYMENT' WHERE id = 'history-items'`)
        await db.query(`INSERT INTO "TaskCost" (id, "taskId", "authorId", description, amount) VALUES
            ('history1', 'history-items', 'e1', 'Travel', 15), ('history2', 'history-items', 'e1', 'Taxi', 35)`)
        const scope = { costId: "history1" }
        const { digest } = await taskCostPaymentQuote(admin, {}, scope)
        await recordTaskCostsPayment({ user: stepUpConfirmed(admin) }, {}, scope, digest!, { way: "CASH" })
        const shown = (await UserService.getCostsHistory("e1")).find(c => c.id === "history-items")
        expect(shown).toMatchObject({ amount: 35, status: "PENDING_PAYMENT" })
    })

    it("closes a share when the final settlement that took its cost is paid (Codex on PR 524)", async () => {
        const { prisma } = await import("@/lib/prisma")
        const { ExpenseSettlementService } = await import("@/lib/services/expense-settlement.service")
        await task("settled-items", { e1: 30 }, {})
        await db.query(`INSERT INTO "TaskCost" (id, "taskId", "authorId", description, amount) VALUES ('settled1', 'settled-items', 'e1', 'Fuel', 30)`)
        await db.query(`INSERT INTO "PayrollRun" (id, "companyId", month, year, status, "payrollDay", "updatedAt") VALUES ('run-settled', 'c1', 1, 2030, 'APPROVED', 1, now())`)
        await db.query(`INSERT INTO "FinalSettlement" (id, "userId", "companyId", "lastWorkingDay", "earnedAmount", "netAmount", "dueDate", status, "payrollRunId", "updatedAt")
            VALUES ('fs-settled', 'e1', 'c1', now(), 0, 30, now(), 'PAID', 'run-settled', now())`)
        await db.query(`INSERT INTO "Expense" (id, "companyId", "userId", "taskCostId", amount, status, "payWay", "finalSettlementId", "spentOn", purpose, "decidedAt", "updatedAt")
            SELECT 'exp-settled', 'c1', 'e1', 'settled1', 30, 'APPROVED', 'SETTLEMENT', 'fs-settled', now(), 'Fuel', now(), now()`)
        await prisma.$transaction(tx => ExpenseSettlementService.markPaid(tx, "c1", "run-settled", new Date(), "a1", admin))
        expect(await row("settled-items")).toMatchObject({ task: "PAID", paid: { e1: "PAID" }, status: "COMPLETED" })
    })

    it("can settle an unallocated balance after an individual reimbursement", async () => {
        const { taskCostPaymentQuote } = await import("@/lib/services/task-cost-payment-query")
        const { recordTaskCostsPayment } = await import("@/lib/services/task-cost-payment.service")
        const payer = { user: stepUpConfirmed(admin) }
        await task("mixed-legacy", { e1: 50 }, {}, 150)
        await db.query(`INSERT INTO "TaskCost" (id, "taskId", "authorId", description, amount) VALUES
            ('mixed1', 'mixed-legacy', 'e1', 'Travel', 50)`)
        const scope = { costId: "mixed1" }
        const { digest } = await taskCostPaymentQuote(admin, {}, scope)
        await recordTaskCostsPayment(payer, {}, scope, digest!, { way: "CASH" })
        expect(await row("mixed-legacy")).toMatchObject({ task: "PENDING_PAYMENT", paid: { e1: "PAID" } })
        expect(await taskCostPaymentQuote(admin, { search: "mixed-legacy" }, { all: true })).toMatchObject({
            total: 0, unresolvedCount: 1, legacy: [{ amount: 100, userId: null }],
        })
        await TaskService.updatePayment("mixed-legacy", session, { paymentStatus: "PAID" })
        expect(await row("mixed-legacy")).toMatchObject({ task: "PAID" })
        await expect(TaskService.updatePayment("mixed-legacy", session, { paymentStatus: "PENDING_PAYMENT" }))
            .rejects.toThrow("TASK_COST_PAYMENT_RECORDED")
    })

    it("pays an existing queued receipt once when its recipient becomes an owner", async () => {
        const { taskCostPaymentQuote } = await import("@/lib/services/task-cost-payment-query")
        const { previewTaskCostsPayment, recordTaskCostsPayment } = await import("@/lib/services/task-cost-payment.service")
        const payer = { user: stepUpConfirmed(admin) }
        await task("former-payroll", { e1: 35 }, {})
        await db.query(`INSERT INTO "TaskCost" (id, "taskId", "authorId", description, amount)
            VALUES ('owner-cost', 'former-payroll', 'e1', 'Travel', 35);
            INSERT INTO "Expense" (id, "companyId", "userId", "taskCostId", amount, "spentOn", purpose,
                status, "decidedAt", "updatedAt", "payWay", "payslipYear", "payslipMonth")
            VALUES ('owner-receipt', 'c1', 'e1', 'owner-cost', 35, now(), 'Travel', 'APPROVED',
                now(), now(), 'PAYSLIP', 2026, 12)`)
        const scope = { costId: "owner-cost" }
        expect((await taskCostPaymentQuote(admin, {}, scope)).rows).toEqual([])
        await db.query(`INSERT INTO "OwnerPeriod" (id, "userId", "startsAt") VALUES ('became-owner', 'e1', '2026-11-30T22:00:00Z')`)
        try {
            const preview = await previewTaskCostsPayment(admin, {}, scope, "en")
            expect(preview).toMatchObject({ total: 35, offers: [{ userId: "e1", methods: expect.not.arrayContaining(["PAYSLIP"]) }] })
            const results = await Promise.allSettled([
                recordTaskCostsPayment(payer, {}, scope, preview.digest!, { way: "CASH" }),
                recordTaskCostsPayment(payer, {}, scope, preview.digest!, { way: "CASH" }),
            ])
            expect(results.map(result => result.status).sort()).toEqual(["fulfilled", "rejected"])
            const ledger = await db.query(`SELECT id, "payWay", "payslipMonth", status FROM "Expense" WHERE "taskCostId" = 'owner-cost'`)
            expect(ledger.rows).toEqual([{ id: "owner-receipt", payWay: "CASH", payslipMonth: null, status: "PAID" }])
            expect(await row("former-payroll")).toMatchObject({ task: "PAID" })
        } finally {
            await db.query(`DELETE FROM "OwnerPeriod" WHERE id = 'became-owner'`)
        }
    })

    it("applies automatic custody to task costs becoming payable for the first time", async () => {
        await task("automatic-task", { e1: 30 }, {})
        await db.query(`UPDATE "Task" SET status = 'PENDING_CONFIRMATION' WHERE id = 'automatic-task';
            INSERT INTO "TaskCost" (id, "taskId", "authorId", description, amount, "payableAt") VALUES
                ('auto1', 'automatic-task', 'e1', 'New item', 10, NULL),
                ('old1', 'automatic-task', 'e1', 'Existing item', 20, now());
            UPDATE "Company" SET "cashAdvancesAllowed" = true, "cashAdvancesOn" = true,
                "reimbursementMethods" = ARRAY['CUSTODY']::"ExpensePayWay"[] WHERE id = 'c1'`)
        await TaskService.review("automatic-task", session, { status: "APPROVED" })
        const ledger = () => db.query(`SELECT "taskCostId", amount FROM "Expense" WHERE "taskCostId" IN ('auto1','old1')`)
        expect((await ledger()).rows).toEqual([{ taskCostId: "auto1", amount: "10.00" }])
        expect(await row("automatic-task")).toMatchObject({ task: "PENDING_PAYMENT" })
        await TaskService.review("automatic-task", session, { status: "APPROVED" })
        expect((await ledger()).rows).toEqual([{ taskCostId: "auto1", amount: "10.00" }])
    })


    it("automatically queues a newly payable task cost when payslip is the only method", async () => {
        await task("automatic-payslip", { e1: 22 }, {})
        await db.query(`UPDATE "Task" SET status = 'PENDING_CONFIRMATION' WHERE id = 'automatic-payslip';
            INSERT INTO "TaskCost" (id, "taskId", "authorId", description, amount)
            VALUES ('auto-payroll', 'automatic-payslip', 'e1', 'Transport', 22);
            UPDATE "Company" SET "reimbursementMethods" = ARRAY['PAYSLIP']::"ExpensePayWay"[] WHERE id = 'c1'`)
        await TaskService.review("automatic-payslip", session, { status: "APPROVED" })
        expect(await row("automatic-payslip")).toMatchObject({ task: "PENDING_PAYMENT" })
        expect((await db.query(`SELECT "payWay", status, "payslipYear", "payslipMonth" FROM "Expense" WHERE "taskCostId" = 'auto-payroll'`)).rows)
            .toMatchObject([{ payWay: "PAYSLIP", status: "APPROVED", payslipYear: expect.any(Number), payslipMonth: expect.any(Number) }])
    })


    it("blocks legacy cash marking when the company permits only the next payslip", async () => {
        await task("blocked-cash", { e1: 20 }, {})
        await expect(TaskService.updatePayment("blocked-cash", session, { paymentStatus: "PAID", targetUserId: "e1" }))
            .rejects.toThrow("REIMBURSEMENT_METHOD_DISABLED")
        await expect(TaskService.updatePayment("blocked-cash", session, { paymentStatus: "PAID" }))
            .rejects.toThrow("REIMBURSEMENT_METHOD_DISABLED")
        await expect(TaskService.bulkUpdatePayment(["blocked-cash"], session))
            .rejects.toThrow("REIMBURSEMENT_METHOD_DISABLED")
        expect(await row("blocked-cash")).toMatchObject({ task: "PENDING_PAYMENT" })

        await db.query(`UPDATE "Company" SET "reimbursementMethods" = ARRAY['CASH']::"ExpensePayWay"[] WHERE id = 'c1'`)
        await expect(TaskService.bulkUpdatePayment(["blocked-cash"], session)).resolves.toEqual({ count: 1 })
    })


    it("allows correcting a legacy paid status after cash is switched off", async () => {
        await task("undo-legacy", { e1: 20 }, {})
        await TaskService.updatePayment("undo-legacy", session, { paymentStatus: "PAID" })
        await db.query(`UPDATE "Company" SET "reimbursementMethods" = ARRAY['PAYSLIP']::"ExpensePayWay"[] WHERE id = 'c1'`)
        try {
            await TaskService.updatePayment("undo-legacy", session, { paymentStatus: "PENDING_PAYMENT", targetUserId: "e1" })
            expect(await row("undo-legacy")).toMatchObject({ task: "PENDING_PAYMENT" })
        } finally {
            await db.query(`UPDATE "Company" SET "reimbursementMethods" = ARRAY['CASH']::"ExpensePayWay"[] WHERE id = 'c1'`)
        }
    })

})

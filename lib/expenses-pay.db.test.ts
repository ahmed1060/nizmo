import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { randomUUID } from "node:crypto"
import { withGrants } from "./permissions/test-actors"
import { EXPENSE_PAGE } from "./expenses"
import { EVERYONE_ON_CLIENTS } from "@/lib/permissions/on-clients.harness"

/**
 * Paying an expense back (LATER_CHANGES_PLAN.md §7.25, 25b-1; DESIGN.md §5.5,
 * Expenses, Pay back), against a real Postgres built from the migrations, with
 * made-up people: from custody, part or all, the rest in cash, or all in cash;
 * once, only while approved, as it was seen, by whoever holds Pay expenses;
 * custody from the running balance only, never more than held, two at once
 * included; who's told, the audit log, and Paid back this month.
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://abc.supabase.co"
const uploaded = (path: string) => `https://abc.supabase.co/storage/v1/object/public/app-assets/${path}`

// What's taken out of storage, as the receipts an expense no longer has go.
const removed = vi.hoisted(() => [] as string[])
vi.mock("@/lib/storage", () => ({
    supabase: { storage: { from: () => ({ exists: async () => ({ data: true }), remove: async (paths: string[]) => { removed.push(...paths); return { data: [], error: null } } }) } },
    uploadToCloud: async () => { throw new Error("no uploads here") },
}))

// Amal is the company's Admin, Tarek leads Ehab and Eman, Tamer leads nobody, Essam has no leader.
const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now()), ('c2', 'Two', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'),
 ('t1', 't1@x', 'p', 'Tarek', 'One', 'TEAM_LEADER', 2026, 't1', 'c1'),
 ('t2', 't2@x', 'p', 'Tamer', 'One', 'TEAM_LEADER', 2026, 't2', 'c1'),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1'),
 ('e2', 'e2@x', 'p', 'Eman', 'One', 'EMPLOYEE', 2026, 'e2', 'c1'),
 ('e3', 'e3@x', 'p', 'Essam', 'One', 'EMPLOYEE', 2026, 'e3', 'c1'),
 ('o1', 'o1@x', 'p', 'Omar', 'Two', 'ADMIN', 2026, 'o1', 'c2');
UPDATE "User" SET "teamLeaderId" = 't1' WHERE id IN ('e1', 'e2');
INSERT INTO "SuperAdmin"(id, email, password, "firstName", "lastName", username, "updatedAt") VALUES ('sa', 'sa@x', 'p', 'Sam', 'Admin', 'sa', now());
`

// Each with a code entered just now: paying back is high-risk (Codex on PR 462).
const as = (id: string, role: string, companyId: string | null = "c1") => ({ user: { ...withGrants({ id, role, companyId, name: `${role} ${id}` }), mfaEnabled: true, stepUpAt: Date.now() } })
const ADMIN = as("a1", "ADMIN")
const LEADER = as("t1", "TEAM_LEADER")
const EHAB = as("e1", "EMPLOYEE")
const EMAN = as("e2", "EMPLOYEE")
const ESSAM = as("e3", "EMPLOYEE")
const OTHER_ADMIN = as("o1", "ADMIN", "c2")
const SUPER = as("sa", "SUPER_ADMIN", null)
const SUPER_IN_ONE = as("sa", "SUPER_ADMIN", "c1")
const NOBODY = { user: { id: "e3", role: "EMPLOYEE", companyId: "c1", grants: "" } }

const taxi = { amount: "180.00", spentOn: "2026-11-26", purpose: "Taxi to the tax office and back" }

describe.skipIf(!ADMIN_URL)("paying expenses back, in Postgres", () => {
    const dbName = `expenses_pay_test_${Date.now()}`
    let db: Client
    let dbUrl = ""
    let receiptLockKey: (url: string) => string
    let Expenses: typeof import("@/lib/services/expense.service").ExpenseService
    let prisma: typeof import("@/lib/prisma").prisma

    const refusal = async (p: Promise<unknown>) => {
        try {
            await p
        } catch (e) {
            return (e as Error).message
        }
        throw new Error("Not refused")
    }
    const expenseOf = async (id: string) => (await db.query(`SELECT "userId", "addedById", amount::text, "spentOn"::text AS "spentOn", purpose, "receiptUrl", status::text, "decidedById", "rejectionReason" FROM "Expense" WHERE id = $1`, [id])).rows[0]
    const told = async (relatedId: string) => (await db.query(`SELECT "userId", type, "messageKey" FROM "Notification" WHERE "relatedId" = $1 ORDER BY "userId", type`, [relatedId])).rows.map(r => `${r.userId} ${r.type} ${r.messageKey}`)
    const logged = async (entityId: string) => (await db.query(`SELECT action, coalesce("userId", "superAdminId") AS "userId" FROM "AuditLog" WHERE "entityId" = $1 ORDER BY "createdAt", action`, [entityId])).rows.map(r => `${r.action} ${r.userId}`)
    // A list's rows, on its first page.
    const rowsOf = async (actor: Parameters<typeof Expenses.list>[0], options: Parameters<typeof Expenses.list>[1]) => (await Expenses.list(actor, options)).rows
    const asks = async (receiptsAsked: boolean, receiptFrom: number) => db.query(`UPDATE "Company" SET "receiptsAsked" = $1, "receiptFrom" = $2 WHERE id = 'c1'`, [receiptsAsked, receiptFrom])

    beforeAll(async () => {
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`CREATE DATABASE ${dbName}`)
        await a.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        dbUrl = url.toString()
        db = new Client({ connectionString: dbUrl })
        await db.connect()
        for (const m of MIGRATIONS) {
            // One marked paid before paying back was kept, for the migration to give its day and way (Codex on PR 462).
            if (m === "20270211000000_expense_paying_back") await db.query(`INSERT INTO "Expense"(id, "companyId", "userId", "addedById", amount, "spentOn", purpose, status, "decidedAt", "createdAt", "updatedAt") VALUES ('paid-before', 'c1', 'e3', 'e3', 30, '2026-10-01', 'Paid before', 'PAID', '2026-10-05T09:00:00Z', now(), now())`)
            await db.query(sql(m))
            if (m === "20260920000000_team_leader") await db.query(PEOPLE)
        }
        // Today, by the company's day, is after the made-up days below.
        await db.query(EVERYONE_ON_CLIENTS)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        Expenses = (await import("@/lib/services/expense.service")).ExpenseService
        receiptLockKey = (await import("@/lib/services/cost-receipts")).receiptLockKey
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

    // Ehab's custody: what he holds for nothing in particular, and for a client.
    const give = async (amount: number, forClientId: string | null = null) => db.query(
        `INSERT INTO "CashAdvanceEntry"(id, "companyId", "userId", kind, amount, date, "recordedById", "forClientId") VALUES (gen_random_uuid()::text, 'c1', 'e1', 'GIVEN', $1, '2026-11-01', 'a1', $2)`, [amount, forClientId])
    const held = async (forClient: boolean = false) => Number((await db.query(`SELECT coalesce(sum(amount), 0)::text AS s FROM "CashAdvanceEntry" WHERE "userId" = 'e1' AND "forTaskId" IS NULL AND "forClientId" ${forClient ? "IS NOT NULL" : "IS NULL"}`)).rows[0].s)
    const emptyCustody = () => db.query(`DELETE FROM "CashAdvanceEntry" WHERE "userId" = 'e1'`)
    const custodyUsed = (on: boolean) => db.query(`UPDATE "Company" SET "cashAdvancesAllowed" = $1, "cashAdvancesOn" = true, "cashAdvancesForPurposes" = true WHERE id = 'c1'`, [on])
    const approved = async (amount = "180.00") => {
        const { id } = await Expenses.add(EHAB, { ...taxi, amount })
        await Expenses.approve(id, ADMIN)
        return id
    }
    // Paid back as Pay back showed it: with its last change, as the screen sends it.
    const seenOf = async (id: string) => new Date((await db.query(`SELECT "updatedAt" FROM "Expense" WHERE id = $1`, [id])).rows[0]?.updatedAt ?? 0).toISOString()
    const pay = async (id: string, actor: Parameters<typeof Expenses.payBack>[1], how: { way: unknown; fromCustody?: unknown; seenAt?: string | null; seenRunning?: number }) =>
        Expenses.payBack(id, actor, { ...how, seenAt: "seenAt" in how ? how.seenAt ?? null : await seenOf(id) })
    const paidOf = async (id: string) => (await db.query(`SELECT status::text, "payWay"::text AS way, "fromCustody"::text AS "fromCustody", "paidById", "paidAt" IS NOT NULL AS paid FROM "Expense" WHERE id = $1`, [id])).rows[0]
    const spentOn = async (id: string) => (await db.query(`SELECT kind::text, amount::text, "forTaskId", "forClientId", "costId", "taskId" FROM "CashAdvanceEntry" WHERE "expenseId" = $1`, [id])).rows

    describe("the migration", () => {
        it("gives one marked paid before it the day it was decided, in cash (Codex on PR 462)", async () => {
            const { rows: [r] } = await db.query(`SELECT "payWay"::text AS way, "paidAt" = "decidedAt" AS "onDecided", "fromCustody" FROM "Expense" WHERE id = 'paid-before'`)
            expect(r).toEqual({ way: "CASH", onDecided: true, fromCustody: null })
        })
    })

    describe("in cash", () => {
        it("is paid once, by whoever pays expenses; whose it is is told, and the audit log says how", async () => {
            const id = await approved()
            await pay(id, ADMIN, { way: "CASH" })
            expect(await paidOf(id)).toEqual({ status: "PAID", way: "CASH", fromCustody: null, paidById: "a1", paid: true })
            expect(await spentOn(id)).toEqual([])
            expect(await told(id)).toContain("e1 EXPENSE_RESULT notice_expense_paid")
            expect(await logged(id)).toContain("PAY_EXPENSE a1")
            const [log] = (await db.query(`SELECT details FROM "AuditLog" WHERE "entityId" = $1 AND action = 'PAY_EXPENSE'`, [id])).rows
            expect(log.details).toMatchObject({ forUserId: "e1", amount: "180.00", way: "CASH", fromCustody: "0.00", inCash: "180.00" })
            expect(await refusal(pay(id, ADMIN, { way: "CASH" }))).toBe("EXPENSE_ALREADY_PAID")
        })

        it("isn't told to whoever paid it, when it's their own", async () => {
            const { id } = await Expenses.add(ADMIN, { ...taxi })
            await Expenses.approve(id, ADMIN)
            await pay(id, ADMIN, { way: "CASH" })
            expect((await told(id)).filter(t => t.includes("notice_expense_paid"))).toEqual([])
        })
    })

    describe("from custody", () => {
        it("all of it: taken from what they hold for nothing in particular, an entry naming the expense", async () => {
            await custodyUsed(true)
            await emptyCustody()
            await give(500)
            try {
                const id = await approved()
                await pay(id, ADMIN, { way: "CUSTODY", fromCustody: "180.00" })
                expect(await paidOf(id)).toEqual({ status: "PAID", way: "CUSTODY", fromCustody: "180.00", paidById: "a1", paid: true })
                expect(await spentOn(id)).toEqual([{ kind: "SPENT", amount: "-180.00", forTaskId: null, forClientId: null, costId: null, taskId: null }])
                expect(await held()).toBe(320)
            } finally {
                await emptyCustody()
                await custodyUsed(false)
            }
        })

        it("part of it, the rest in cash, said in the audit log", async () => {
            await custodyUsed(true)
            await emptyCustody()
            await give(100)
            try {
                const id = await approved()
                await pay(id, ADMIN, { way: "CUSTODY", fromCustody: "100" })
                expect(await paidOf(id)).toMatchObject({ way: "CUSTODY", fromCustody: "100.00" })
                expect(await held()).toBe(0)
                const [log] = (await db.query(`SELECT details FROM "AuditLog" WHERE "entityId" = $1 AND action = 'PAY_EXPENSE'`, [id])).rows
                expect(log.details).toMatchObject({ way: "CUSTODY", fromCustody: "100.00", inCash: "80.00" })
            } finally {
                await emptyCustody()
                await custodyUsed(false)
            }
        })

        it("never more than they hold, nor than the expense, nor nothing, nor finer than a piastre; refused, nothing changes", async () => {
            await custodyUsed(true)
            await emptyCustody()
            await give(150)
            try {
                const id = await approved()
                expect(await refusal(pay(id, ADMIN, { way: "CUSTODY", fromCustody: "150.01" }))).toBe("EXPENSE_CUSTODY_NOT_HELD")
                expect(await refusal(pay(id, ADMIN, { way: "CUSTODY", fromCustody: "180.01" }))).toBe("EXPENSE_CUSTODY_INVALID")
                expect(await refusal(pay(id, ADMIN, { way: "CUSTODY", fromCustody: "0" }))).toBe("EXPENSE_CUSTODY_INVALID")
                expect(await refusal(pay(id, ADMIN, { way: "CUSTODY", fromCustody: "12.505" }))).toBe("EXPENSE_CUSTODY_INVALID")
                expect(await refusal(pay(id, ADMIN, { way: "CUSTODY", fromCustody: "abc" }))).toBe("EXPENSE_CUSTODY_INVALID")
                expect(await refusal(pay(id, ADMIN, { way: "CUSTODY" }))).toBe("EXPENSE_CUSTODY_INVALID")
                expect(await refusal(pay(id, ADMIN, { way: "LATER" }))).toBe("EXPENSE_PAY_WAY_INVALID")
                expect((await paidOf(id)).status).toBe("APPROVED")
                expect(await held()).toBe(150)
            } finally {
                await emptyCustody()
                await custodyUsed(false)
            }
        })

        it("doesn't touch what they hold for a client: that money is for that client", async () => {
            await custodyUsed(true)
            await emptyCustody()
            await db.query(`INSERT INTO "Client"(id, "companyId", name, "ownerName", "mobileNumber", "locationName", "updatedAt") VALUES ('cl1', 'c1', 'Nile Traders', 'Owner', '01000000000', 'Cairo', now()) ON CONFLICT DO NOTHING`)
            await give(500, "cl1")
            await give(50)
            try {
                const id = await approved()
                expect(await refusal(pay(id, ADMIN, { way: "CUSTODY", fromCustody: "100" }))).toBe("EXPENSE_CUSTODY_NOT_HELD")
                expect(await Expenses.payBackFor(id, ADMIN)).toMatchObject({ custody: true, held: 50 })
                await pay(id, ADMIN, { way: "CUSTODY", fromCustody: "50" })
                expect(await held(true)).toBe(500)
                expect(await held()).toBe(0)
            } finally {
                await emptyCustody()
                await custodyUsed(false)
            }
        })

        it("is offered from zero only where the company uses custody", async () => {
            await emptyCustody()
            await give(500)
            try {
                const id = await approved()
                await custodyUsed(false)
                expect(await Expenses.payBackFor(id, ADMIN)).toMatchObject({ custody: false, held: 0 })
                expect(await refusal(pay(id, ADMIN, { way: "CUSTODY", fromCustody: "10" }))).toBe("EXPENSE_CUSTODY_OFF")
                await custodyUsed(true)
                await emptyCustody()
                expect(await Expenses.payBackFor(id, ADMIN)).toMatchObject({ custody: true, held: 0 })
            } finally {
                await emptyCustody()
                await custodyUsed(false)
            }
        })

        it("deducts an expense into negative running custody and settles it separately in cash", async () => {
            const { CashAdvanceService: Custody } = await import("@/lib/services/cash-advance.service")
            await custodyUsed(true)
            await emptyCustody()
            await db.query(`INSERT INTO "Client"(id, "companyId", name, "ownerName", "mobileNumber", "locationName", "updatedAt") VALUES ('cl1', 'c1', 'Nile Traders', 'Owner', '01000000000', 'Cairo', now()) ON CONFLICT DO NOTHING`)
            await give(500, "cl1")
            await give(50)
            try {
                const id = await approved()
                expect(await refusal(pay(id, ADMIN, { way: "CUSTODY", fromCustody: "180", seenRunning: 60 }))).toBe("CUSTODY_BALANCE_CHANGED")
                await pay(id, ADMIN, { way: "CUSTODY", fromCustody: "180", seenRunning: 50 })
                expect(await held()).toBe(-130)
                expect(await held(true)).toBe(500)
                expect(await Custody.heldIn("c1")).toBe(500)
                const custodyActor = ({ user }: typeof ADMIN) => ({
                    expires: "",
                    user: { ...user, firstName: user.name, lastName: "", username: user.id, language: "en" },
                })
                const admin = custodyActor(ADMIN)
                const first = { kind: "SETTLED", amount: 30, date: taxi.spentOn, seenBalance: -130, settlementId: randomUUID() }
                await expect(Custody.record(custodyActor(OTHER_ADMIN), "e1", first)).rejects.toThrow("CASH_ADVANCE_NOT_FOUND")
                await expect(Custody.record(admin, "e1", { ...first, amount: 130.01 })).rejects.toThrow("CASH_ADVANCE_SETTLEMENT_INVALID")
                await Custody.record(admin, "e1", first)
                await Custody.record(admin, "e1", first)
                expect(await held()).toBe(-100)
                await expect(Custody.record(admin, "e1", { ...first, settlementId: randomUUID() })).rejects.toThrow("CUSTODY_BALANCE_CHANGED")
                await Custody.record(admin, "e1", { ...first, amount: 100, seenBalance: -100, settlementId: randomUUID() })
                expect(await held()).toBe(0)
                expect(await held(true)).toBe(500)
                const { rows } = await db.query(`SELECT amount::text FROM "CashAdvanceEntry" WHERE kind = 'SETTLED' AND "userId" = 'e1' ORDER BY "CashAdvanceEntry".amount`)
                expect(rows).toEqual([{ amount: "30.00" }, { amount: "100.00" }])
            } finally {
                await emptyCustody()
                await custodyUsed(false)
            }
        })

        it("two paid at once from the same custody never take more than it holds", async () => {
            await custodyUsed(true)
            await emptyCustody()
            await give(150)
            try {
                const one = await approved("100.00")
                const two = await approved("100.00")
                const results = await Promise.allSettled([
                    pay(one, ADMIN, { way: "CUSTODY", fromCustody: "100" }),
                    pay(two, ADMIN, { way: "CUSTODY", fromCustody: "100" }),
                ])
                expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1)
                expect(results.filter(r => r.status === "rejected").map(r => ((r as PromiseRejectedResult).reason as Error).message)).toEqual(["EXPENSE_CUSTODY_NOT_HELD"])
                expect(await held()).toBe(50)
            } finally {
                await emptyCustody()
                await custodyUsed(false)
            }
        })
    })

    describe("only while approved, and as seen", () => {
        it("isn't paid while it waits, or once rejected", async () => {
            const { id } = await Expenses.add(EHAB, { ...taxi })
            expect(await refusal(pay(id, ADMIN, { way: "CASH" }))).toBe("EXPENSE_NOT_APPROVED")
            await Expenses.reject(id, ADMIN, "No receipt")
            expect(await refusal(pay(id, ADMIN, { way: "CASH" }))).toBe("EXPENSE_NOT_APPROVED")
        })

        it("is refused without when Pay back showed it, or with what isn't a time (Codex on PR 462)", async () => {
            const id = await approved()
            expect(await refusal(pay(id, ADMIN, { way: "CASH", seenAt: null }))).toBe("EXPENSE_CHANGED")
            expect(await refusal(pay(id, ADMIN, { way: "CASH", seenAt: "yesterday" }))).toBe("EXPENSE_CHANGED")
            expect((await paidOf(id)).status).toBe("APPROVED")
        })

        it("asks for a recent code, as every payment does; refused, nothing changes (Codex on PR 462)", async () => {
            const id = await approved()
            const stale = { user: { ...ADMIN.user, stepUpAt: 0 } }
            expect(await refusal(pay(id, stale, { way: "CASH" }))).toBe("STEP_UP_REQUIRED")
            expect((await paidOf(id)).status).toBe("APPROVED")
        })

        it("is refused when it changed since the dialog showed it", async () => {
            const id = await approved()
            expect(await refusal(pay(id, ADMIN, { way: "CASH", seenAt: "2020-01-01T00:00:00.000Z" }))).toBe("EXPENSE_CHANGED")
            const [{ updatedAt }] = (await db.query(`SELECT "updatedAt" FROM "Expense" WHERE id = $1`, [id])).rows
            await pay(id, ADMIN, { way: "CASH", seenAt: new Date(updatedAt).toISOString() })
            expect((await paidOf(id)).status).toBe("PAID")
        })
    })

    describe("who may pay one back", () => {
        it("whoever holds Pay expenses for the company, and the Super Admin; anyone else is refused", async () => {
            const id = await approved()
            expect(await refusal(pay(id, LEADER, { way: "CASH" }))).toBe("FORBIDDEN")
            expect(await refusal(Expenses.payBackFor(id, LEADER))).toBe("FORBIDDEN")
            expect(await refusal(pay(id, EHAB, { way: "CASH" }))).toBe("EXPENSE_NOT_FOUND")
            expect(await refusal(pay(id, OTHER_ADMIN, { way: "CASH" }))).toBe("EXPENSE_NOT_FOUND")
            expect(await refusal(pay(id, NOBODY, { way: "CASH" }))).toBe("EXPENSE_NOT_FOUND")
            await pay(id, SUPER_IN_ONE, { way: "CASH" })
            expect(await paidOf(id)).toMatchObject({ status: "PAID", paidById: null })
            expect(await logged(id)).toContain("PAY_EXPENSE sa")
        })
    })

    describe("the lists", () => {
        it("count Paid back this month by the day it was paid, and say a row may be paid back", async () => {
            const before = (await Expenses.list(ADMIN, {})).totals.paidThisMonth
            // Waiting, it isn't paid back yet: Review first.
            const { id: waiting } = await Expenses.add(EHAB, { ...taxi, amount: "12.00" })
            expect((await Expenses.list(ADMIN, {})).rows.find(r => r.id === waiting)).toMatchObject({ mayPay: false, mayDecide: true })
            await Expenses.remove(waiting, EHAB)
            const id = await approved("40.00")
            const listed = (await Expenses.list(ADMIN, {})).rows.find(r => r.id === id)
            expect(listed).toMatchObject({ mayPay: true })
            expect((await Expenses.list(LEADER, {})).rows.find(r => r.id === id)).toMatchObject({ mayPay: false })
            await pay(id, ADMIN, { way: "CASH" })
            const after = (await Expenses.list(ADMIN, {})).totals.paidThisMonth
            expect(after.count).toBe(before.count + 1)
            expect(Number(after.amount)).toBeCloseTo(Number(before.amount) + 40)
            const row = (await Expenses.list(ADMIN, {})).rows.find(r => r.id === id)
            expect(row).toMatchObject({ mayPay: false, payWay: "CASH", fromCustody: null, paidByName: "Amal One" })
            expect(row?.paidAt).toBeTruthy()
        })
    })

    it("applies a sole custody setting only as an expense becomes payable", async () => {
        const { id: outstanding } = await Expenses.add(EHAB, { ...taxi, amount: "40.00" })
        await Expenses.approve(outstanding, ADMIN)
        await custodyUsed(true)
        await db.query(`UPDATE "Company" SET "reimbursementMethods" = ARRAY['CUSTODY']::"ExpensePayWay"[] WHERE id = 'c1'`)
        const { id } = await Expenses.add(EHAB, { ...taxi, amount: "25.00" })
        const before = await held()
        await Expenses.approve(id, ADMIN)
        expect(await held()).toBe(before - 25)
        expect(await expenseOf(id)).toMatchObject({ status: "PAID" })
        expect(await expenseOf(outstanding)).toMatchObject({ status: "APPROVED" })
        await expect(Expenses.approve(id, ADMIN)).rejects.toThrow("EXPENSE_ALREADY_DECIDED")
        expect(await held()).toBe(before - 25)
    })

    it("leaves an expense unpaid and explains why if the automatic method is unavailable", async () => {
        await custodyUsed(false)
        const { id } = await Expenses.add(EHAB, { ...taxi, amount: "25.00" })
        await Expenses.approve(id, ADMIN)
        expect(await expenseOf(id)).toMatchObject({ status: "APPROVED" })
        expect((await prisma.expense.findUniqueOrThrow({ where: { id }, select: { automaticPaymentFailure: true } })).automaticPaymentFailure)
            .toBe("CASH_ADVANCES_OFF")
    })


    it("refuses a changed amount while automatic approval waits for the payroll lock", async () => {
        await custodyUsed(true)
        await db.query(`UPDATE "Company" SET "reimbursementMethods" = ARRAY['CUSTODY']::"ExpensePayWay"[] WHERE id = 'c1'`)
        const { id } = await Expenses.add(EHAB, { ...taxi, amount: "10.00" })
        const before = await held()
        const blocker = new Client({ connectionString: dbUrl })
        await blocker.connect()
        try {
            await blocker.query("BEGIN")
            await blocker.query(`SELECT pg_advisory_xact_lock(hashtext('expense-payslip:c1'))`)
            const approving = refusal(Expenses.approve(id, ADMIN))
            await expect.poll(async () => {
                const { rows } = await db.query(`SELECT 1 FROM pg_stat_activity
                    WHERE datname = current_database() AND wait_event = 'advisory' AND query LIKE '%pg_advisory_xact_lock%'`)
                return rows.length
            }, { timeout: 5000 }).toBe(1)
            await db.query(`UPDATE "Expense" SET amount = 100, "updatedAt" = clock_timestamp() WHERE id = $1`, [id])
            await blocker.query("COMMIT")
            expect(await approving).toBe("EXPENSE_CHANGED")
            expect(await expenseOf(id)).toMatchObject({ status: "WAITING", amount: "100.00" })
            expect(await held()).toBe(before)
            await Expenses.approve(id, ADMIN)
            expect(await held()).toBe(before - 100)
        } finally {
            await blocker.end()
        }
    })

})

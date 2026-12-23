import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "./permissions/test-actors"
import { encodeGrants } from "./permissions/grants"
import { EXPENSE_PAGE } from "./expenses"
import { startOfMonthIn } from "./time"

/**
 * A cost with no task (LATER_CHANGES_PLAN.md §7.25, step 25a; DESIGN.md §5.5,
 * Expenses), against a real Postgres built from the migrations, with made-up
 * people: adding one's own, or one for someone else with Pay expenses; the
 * receipt the company asks for; changing and deleting while it waits;
 * approving and rejecting, once, as far as the approver's scope reaches; who's
 * told; and whose each list shows.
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

const as = (id: string, role: string, companyId: string | null = "c1") => ({ user: withGrants({ id, role, companyId, name: `${role} ${id}` }) })
const ADMIN = as("a1", "ADMIN")
const LEADER = as("t1", "TEAM_LEADER")
const EHAB = as("e1", "EMPLOYEE")
const EMAN = as("e2", "EMPLOYEE")
const ESSAM = as("e3", "EMPLOYEE")
const OTHER_ADMIN = as("o1", "ADMIN", "c2")
const SUPER = as("sa", "SUPER_ADMIN", null)
const SUPER_IN_ONE = as("sa", "SUPER_ADMIN", "c1")
// Essam, holding only Delete expenses and fees before approval (LATER_CHANGES_PLAN.md §7.66).
const DELETER = { user: { id: "e3", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants({ "costs.delete_waiting": "COMPANY" }) } }
const NOBODY = { user: { id: "e3", role: "EMPLOYEE", companyId: "c1", grants: "" } }

const taxi = { amount: "180.00", spentOn: "2026-11-26", purpose: "Taxi to the tax office and back" }

describe.skipIf(!ADMIN_URL)("expenses, in Postgres", () => {
    const dbName = `expenses_test_${Date.now()}`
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
            await db.query(sql(m))
            if (m === "20260920000000_team_leader") await db.query(PEOPLE)
        }
        // Today, by the company's day, is after the made-up days below.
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

    describe("adding one", () => {
        it("of one's own waits for approval, and whoever may approve it is told", async () => {
            const { id } = await Expenses.add(EHAB, taxi)
            expect(await expenseOf(id)).toMatchObject({ userId: "e1", addedById: "e1", amount: "180.00", spentOn: "2026-11-26", purpose: taxi.purpose, status: "WAITING", decidedById: null })
            // The Admin for the company, and Ehab's Team Leader for their team; not Ehab.
            expect(await told(id)).toEqual(["a1 EXPENSE_SENT notice_expense_sent", "t1 EXPENSE_SENT notice_expense_sent"])
            expect(await logged(id)).toEqual(["ADD_EXPENSE e1"])
        })

        it("tells no Team Leader of someone not on their team, and not whoever sent it", async () => {
            const { id } = await Expenses.add(ESSAM, { ...taxi, purpose: "Courier to Cedar Bakery" })
            expect(await told(id)).toEqual(["a1 EXPENSE_SENT notice_expense_sent"])
            const own = await Expenses.add(ADMIN, { ...taxi, purpose: "Printer paper" })
            expect(await told(own.id)).toEqual([])
        })

        it("checks what the screen checks: the amount, the day and what it was for", async () => {
            expect(await refusal(Expenses.add(EHAB, { ...taxi, amount: "0" }))).toBe("EXPENSE_AMOUNT_NOT_POSITIVE")
            expect(await refusal(Expenses.add(EHAB, { ...taxi, amount: "12.505" }))).toBe("EXPENSE_AMOUNT_PIASTRE")
            expect(await refusal(Expenses.add(EHAB, { ...taxi, amount: "twelve" }))).toBe("EXPENSE_AMOUNT_NOT_NUMBER")
            expect(await refusal(Expenses.add(EHAB, { ...taxi, spentOn: "2999-01-01" }))).toBe("EXPENSE_DATE_INVALID")
            expect(await refusal(Expenses.add(EHAB, { ...taxi, spentOn: "2026-02-30" }))).toBe("EXPENSE_DATE_INVALID")
            expect(await refusal(Expenses.add(EHAB, { ...taxi, purpose: "   " }))).toBe("EXPENSE_PURPOSE_INVALID")
            expect(await refusal(Expenses.add(EHAB, { ...taxi, purpose: "x".repeat(201) }))).toBe("EXPENSE_PURPOSE_INVALID")
        })

        it("takes a day up to the company's today, not the server's", async () => {
            // 23:30 on the 20th by the clock is the 21st in Cairo, where the company is.
            vi.useFakeTimers({ toFake: ["Date"] })
            vi.setSystemTime(new Date("2026-11-20T23:30:00Z"))
            try {
                const { id } = await Expenses.add(EHAB, { ...taxi, spentOn: "2026-11-21", purpose: "Late taxi home" })
                expect((await expenseOf(id)).spentOn).toBe("2026-11-21")
                expect(await refusal(Expenses.add(EHAB, { ...taxi, spentOn: "2026-11-22" }))).toBe("EXPENSE_DATE_INVALID")
            } finally {
                vi.useRealTimers()
            }
        })

        it("is refused to whoever may add none", async () => {
            expect(await refusal(Expenses.add(NOBODY, taxi))).toBe("FORBIDDEN")
            // The Super Admin spent nothing of their own for a company, with one picked or not.
            expect(await refusal(Expenses.add(SUPER, taxi))).toBe("FORBIDDEN")
            expect(await refusal(Expenses.add(SUPER_IN_ONE, taxi))).toBe("FORBIDDEN")
        })

        it("for someone else needs Pay expenses, and tells them", async () => {
            const { id } = await Expenses.add(ADMIN, { ...taxi, purpose: "Train to the Alexandria branch", forUserId: "e2" })
            expect(await expenseOf(id)).toMatchObject({ userId: "e2", addedById: "a1", status: "WAITING" })
            // Eman, that it was added for them; Tarek, who approves for their team; not Amal, who added it.
            expect(await told(id)).toEqual(["e2 EXPENSE_ADDED notice_expense_added", "t1 EXPENSE_SENT notice_expense_sent"])
            expect(await refusal(Expenses.add(LEADER, { ...taxi, forUserId: "e1" }))).toBe("FORBIDDEN")
            expect(await refusal(Expenses.add(EHAB, { ...taxi, forUserId: "e2" }))).toBe("FORBIDDEN")
        })

        it("for someone else is only for the company's own people", async () => {
            expect(await refusal(Expenses.add(ADMIN, { ...taxi, forUserId: "o1" }))).toBe("EXPENSE_PERSON_NOT_FOUND")
            expect(await refusal(Expenses.add(ADMIN, { ...taxi, forUserId: "nobody" }))).toBe("EXPENSE_PERSON_NOT_FOUND")
        })

        it("by the Super Admin, for someone, with nobody as who added it", async () => {
            const { id } = await Expenses.add(SUPER, { ...taxi, purpose: "Stamps", forUserId: "e3" })
            expect(await expenseOf(id)).toMatchObject({ userId: "e3", addedById: null })
            expect(await logged(id)).toEqual(["ADD_EXPENSE sa"])
        })
    })

    describe("a receipt", () => {
        it("is kept with it, when it's one uploaded to the company's receipts", async () => {
            const photo = uploaded("c1/receipts/10-taxi.jpg")
            const { id } = await Expenses.add(EHAB, { ...taxi, receiptUrl: photo })
            expect((await expenseOf(id)).receiptUrl).toBe(photo)
        })

        it("isn't taken from anywhere else, or from another company", async () => {
            expect(await refusal(Expenses.add(EHAB, { ...taxi, receiptUrl: uploaded("c2/receipts/11-theirs.jpg") }))).toBe("COST_RECEIPT_INVALID")
            expect(await refusal(Expenses.add(EHAB, { ...taxi, receiptUrl: "https://elsewhere.example/12.jpg" }))).toBe("COST_RECEIPT_INVALID")
        })

        it("is on one expense or one task cost only", async () => {
            const photo = uploaded("c1/receipts/13-once.jpg")
            await Expenses.add(EHAB, { ...taxi, receiptUrl: photo })
            expect(await refusal(Expenses.add(EMAN, { ...taxi, receiptUrl: photo }))).toBe("COST_RECEIPT_INVALID")
            const onCost = uploaded("c1/receipts/14-on-a-cost.jpg")
            await db.query(`INSERT INTO "Task"(id, title, description, status, deadline, "companyId", "updatedAt") VALUES ('k1', 'k1', 'Made up', 'IN_PROGRESS', now() + interval '3 days', 'c1', now())`)
            await db.query(`INSERT INTO "TaskCost"(id, "taskId", "authorId", amount, "receiptUrl") VALUES ('tc1', 'k1', 'e1', 50, $1)`, [onCost])
            expect(await refusal(Expenses.add(EHAB, { ...taxi, receiptUrl: onCost }))).toBe("COST_RECEIPT_INVALID")
        })

        it("sent at the same moment as a task cost with it, waits for the cost and is refused (Codex on PR 460)", async () => {
            const photo = uploaded("c1/receipts/30-race.jpg")
            await db.query(`INSERT INTO "Task"(id, title, description, status, deadline, "companyId", "updatedAt") VALUES ('k-race', 'k-race', 'Made up', 'IN_PROGRESS', now() + interval '3 days', 'c1', now())`)
            // The task cost's side holds the receipt's lock, as its submission does, while it's saved.
            const other = new Client({ connectionString: dbUrl })
            await other.connect()
            try {
                await other.query("BEGIN")
                await other.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [receiptLockKey(photo)])
                const adding = Expenses.add(EHAB, { ...taxi, receiptUrl: photo }).then(() => "added", (e: Error) => e.message)
                await new Promise(resolve => setTimeout(resolve, 500))
                await other.query(`INSERT INTO "TaskCost"(id, "taskId", "authorId", amount, "receiptUrl") VALUES ('tc-race', 'k-race', 'e1', 10, $1)`, [photo])
                await other.query("COMMIT")
                expect(await adding).toBe("COST_RECEIPT_INVALID")
            } finally {
                await other.end()
            }
        })

        it("is needed at or over the company's amount, where it asks for receipts", async () => {
            await asks(true, 500)
            try {
                expect(await refusal(Expenses.add(EHAB, { ...taxi, amount: "650" }))).toBe("EXPENSE_RECEIPT_NEEDED")
                expect(await refusal(Expenses.add(EHAB, { ...taxi, amount: "500.00" }))).toBe("EXPENSE_RECEIPT_NEEDED")
                const under = await Expenses.add(EHAB, { ...taxi, amount: "499.99" })
                expect((await expenseOf(under.id)).status).toBe("WAITING")
                const withOne = await Expenses.add(EHAB, { ...taxi, amount: "650", receiptUrl: uploaded("c1/receipts/15-hotel.pdf") })
                expect((await expenseOf(withOne.id)).amount).toBe("650.00")
            } finally {
                await asks(false, 0)
            }
        })
    })

    describe("changing and deleting", () => {
        it("by whoever added it, while it waits", async () => {
            const { id } = await Expenses.add(EHAB, taxi)
            await Expenses.change(id, EHAB, { ...taxi, amount: "190", purpose: "Taxi there and back, with the toll" })
            expect(await expenseOf(id)).toMatchObject({ amount: "190.00", purpose: "Taxi there and back, with the toll", status: "WAITING" })
            expect(await logged(id)).toEqual(["ADD_EXPENSE e1", "UPDATE_EXPENSE e1"])
        })

        it("checked as adding is", async () => {
            const { id } = await Expenses.add(EHAB, taxi)
            expect(await refusal(Expenses.change(id, EHAB, { ...taxi, amount: "-1" }))).toBe("EXPENSE_AMOUNT_NOT_POSITIVE")
            await asks(true, 100)
            try {
                expect(await refusal(Expenses.change(id, EHAB, taxi))).toBe("EXPENSE_RECEIPT_NEEDED")
            } finally {
                await asks(false, 0)
            }
        })

        it("may keep its own receipt, which stays in storage", async () => {
            const photo = uploaded("c1/receipts/16-keep.jpg")
            const { id } = await Expenses.add(EHAB, { ...taxi, receiptUrl: photo })
            removed.length = 0
            await Expenses.change(id, EHAB, { ...taxi, amount: "200", receiptUrl: photo })
            expect(await expenseOf(id)).toMatchObject({ amount: "200.00", receiptUrl: photo })
            expect(removed).toEqual([])
        })

        it("with another receipt, the one it had goes from storage", async () => {
            const { id } = await Expenses.add(EHAB, { ...taxi, receiptUrl: uploaded("c1/receipts/17-first.jpg") })
            removed.length = 0
            await Expenses.change(id, EHAB, { ...taxi, receiptUrl: uploaded("c1/receipts/18-second.jpg") })
            expect((await expenseOf(id)).receiptUrl).toBe(uploaded("c1/receipts/18-second.jpg"))
            expect(removed).toEqual(["c1/receipts/17-first.jpg"])
        })

        it("isn't given a receipt that's on a task cost", async () => {
            const onCost = uploaded("c1/receipts/19-on-a-cost.jpg")
            await db.query(`INSERT INTO "Task"(id, title, description, status, deadline, "companyId", "updatedAt") VALUES ('k2', 'k2', 'Made up', 'IN_PROGRESS', now() + interval '3 days', 'c1', now())`)
            await db.query(`INSERT INTO "TaskCost"(id, "taskId", "authorId", amount, "receiptUrl") VALUES ('tc2', 'k2', 'e1', 40, $1)`, [onCost])
            const { id } = await Expenses.add(EHAB, taxi)
            expect(await refusal(Expenses.change(id, EHAB, { ...taxi, receiptUrl: onCost }))).toBe("COST_RECEIPT_INVALID")
            expect((await expenseOf(id)).receiptUrl).toBeNull()
        })

        it("not by someone else, even whose it is or who may approve it", async () => {
            const { id } = await Expenses.add(ADMIN, { ...taxi, forUserId: "e1" })
            expect(await refusal(Expenses.change(id, EHAB, taxi))).toBe("EXPENSE_NOT_FOUND")
            expect(await refusal(Expenses.remove(id, EHAB))).toBe("EXPENSE_NOT_FOUND")
            expect(await refusal(Expenses.remove(id, LEADER))).toBe("EXPENSE_NOT_FOUND")
        })

        it("deleted, it's gone with its receipt, and the audit log keeps it", async () => {
            const { id } = await Expenses.add(EHAB, { ...taxi, receiptUrl: uploaded("c1/receipts/20-gone.jpg") })
            removed.length = 0
            await Expenses.remove(id, EHAB)
            expect(await expenseOf(id)).toBeUndefined()
            expect(removed).toEqual(["c1/receipts/20-gone.jpg"])
            expect(await logged(id)).toEqual(["ADD_EXPENSE e1", "DELETE_EXPENSE e1"])
        })

        it("changed in another window meanwhile, it's refused and keeps the other change's receipt (Codex on PR 460)", async () => {
            const first = uploaded("c1/receipts/40-first.jpg")
            const second = uploaded("c1/receipts/41-second.jpg")
            const { id } = await Expenses.add(EHAB, { ...taxi, receiptUrl: first })
            // The other window's change, held open: it gives it another receipt.
            const other = new Client({ connectionString: dbUrl })
            await other.connect()
            try {
                await other.query("BEGIN")
                await other.query(`UPDATE "Expense" SET "receiptUrl" = $1, "updatedAt" = now() + interval '1 second' WHERE id = $2`, [second, id])
                removed.length = 0
                const changing = Expenses.change(id, EHAB, { ...taxi, amount: "200", receiptUrl: first }).then(() => "changed", (e: Error) => e.message)
                await new Promise(resolve => setTimeout(resolve, 500))
                await other.query("COMMIT")
                expect(await changing).toBe("EXPENSE_CHANGED")
            } finally {
                await other.end()
            }
            expect(await expenseOf(id)).toMatchObject({ amount: "180.00", receiptUrl: second })
            expect(removed).toEqual([])
        })

        it("as Change showed it: one changed since is refused (Codex on PR 460)", async () => {
            const { id } = await Expenses.add(EHAB, taxi)
            const seen = (await rowsOf(EHAB, { mine: true })).find(r => r.id === id)!.updatedAt
            await Expenses.change(id, EHAB, { ...taxi, amount: "190" }, seen)
            expect(await refusal(Expenses.change(id, EHAB, { ...taxi, amount: "210" }, seen))).toBe("EXPENSE_CHANGED")
            expect((await expenseOf(id)).amount).toBe("190.00")
        })

        it("deleted while changed in another window, it's refused and nothing leaves storage (Codex on PR 460)", async () => {
            const { id } = await Expenses.add(EHAB, { ...taxi, receiptUrl: uploaded("c1/receipts/42-kept.jpg") })
            const other = new Client({ connectionString: dbUrl })
            await other.connect()
            try {
                await other.query("BEGIN")
                await other.query(`UPDATE "Expense" SET amount = 250, "updatedAt" = now() + interval '1 second' WHERE id = $1`, [id])
                removed.length = 0
                const deleting = Expenses.remove(id, EHAB).then(() => "deleted", (e: Error) => e.message)
                await new Promise(resolve => setTimeout(resolve, 500))
                await other.query("COMMIT")
                expect(await deleting).toBe("EXPENSE_CHANGED")
            } finally {
                await other.end()
            }
            expect((await expenseOf(id)).amount).toBe("250.00")
            expect(removed).toEqual([])
        })

        it("someone else's, with the permission to, or by the Super Admin, while it waits (LATER_CHANGES_PLAN.md §7.66)", async () => {
            const theirs = await Expenses.add(EHAB, taxi)
            const listed = (await rowsOf(DELETER, {})).find(r => r.id === theirs.id)
            expect(listed).toMatchObject({ mayDelete: true, mayChange: false, mayDecide: false })
            await Expenses.remove(theirs.id, DELETER, listed!.updatedAt)
            expect(await expenseOf(theirs.id)).toBeUndefined()
            expect(await logged(theirs.id)).toEqual(["ADD_EXPENSE e1", "DELETE_EXPENSE e3"])
            // The one a Super Admin adds for someone has nobody as who added it: theirs to delete all the same.
            const added = await Expenses.add(SUPER, { ...taxi, forUserId: "e1" })
            expect(await refusal(Expenses.remove(added.id, EHAB))).toBe("EXPENSE_NOT_FOUND")
            await Expenses.remove(added.id, SUPER)
            expect(await expenseOf(added.id)).toBeUndefined()
        })

        it("not once it's decided", async () => {
            const { id } = await Expenses.add(EHAB, taxi)
            await Expenses.approve(id, ADMIN)
            // Nor does whoever only deletes see it, once it is.
            expect((await rowsOf(DELETER, {})).some(r => r.id === id)).toBe(false)
            expect(await refusal(Expenses.remove(id, DELETER))).toBe("EXPENSE_ALREADY_DECIDED")
            expect(await refusal(Expenses.change(id, EHAB, taxi))).toBe("EXPENSE_ALREADY_DECIDED")
            expect(await refusal(Expenses.remove(id, EHAB))).toBe("EXPENSE_ALREADY_DECIDED")
        })
    })

    describe("a cost name (the owner's choice on PR 460)", () => {
        const name = async (id: string) => (await db.query(`SELECT purpose, "nameEntryId", details FROM "Expense" WHERE id = $1`, [id])).rows[0]
        const listOnly = (on: boolean) => db.query(`UPDATE "Company" SET "costNamesFromListOnly" = $1 WHERE id = 'c1'`, [on])
        beforeAll(async () => {
            await db.query(`INSERT INTO "ListEntry"(id, "companyId", kind, name, "archivedAt", "updatedAt") VALUES
                ('ln-taxi', 'c1', 'COST_NAME', 'Taxi', NULL, now()),
                ('ln-old', 'c1', 'COST_NAME', 'Old name', now(), now()),
                ('ln-title', 'c1', 'TASK_TITLE', 'Taxi run', NULL, now()),
                ('ln-other', 'c2', 'COST_NAME', 'Taxi', NULL, now())`)
        })
        afterAll(async () => { await listOnly(false) })

        it("picked from the saved list, keeps it, with the details trimmed", async () => {
            const { id } = await Expenses.add(EHAB, { ...taxi, purpose: "Taxi", nameEntryId: "ln-taxi", details: "  to the tax office and back  " })
            expect(await name(id)).toEqual({ purpose: "Taxi", nameEntryId: "ln-taxi", details: "to the tax office and back" })
        })

        it("typed as a saved name, capitals and spaces aside, is that name, though the list isn't asked for", async () => {
            const { id } = await Expenses.add(EHAB, { ...taxi, purpose: "  tAXI " })
            expect(await name(id)).toEqual({ purpose: "Taxi", nameEntryId: "ln-taxi", details: null })
        })

        it("typed and on no list, is kept as typed where the list isn't asked for", async () => {
            const { id } = await Expenses.add(EHAB, { ...taxi, purpose: "Uber to the bank" })
            expect(await name(id)).toEqual({ purpose: "Uber to the bank", nameEntryId: null, details: null })
        })

        it("where the company keeps cost names to its list, is one of it, picked or typed as it", async () => {
            await listOnly(true)
            try {
                expect(await refusal(Expenses.add(EHAB, { ...taxi, purpose: "Uber" }))).toBe("COST_NAME_NOT_ON_LIST")
                // Archived, it's off the list.
                expect(await refusal(Expenses.add(EHAB, { ...taxi, purpose: "Old name" }))).toBe("COST_NAME_NOT_ON_LIST")
                const { id } = await Expenses.add(EHAB, { ...taxi, purpose: "TAXI" })
                expect(await name(id)).toMatchObject({ purpose: "Taxi", nameEntryId: "ln-taxi" })
                expect(await refusal(Expenses.change(id, EHAB, { ...taxi, purpose: "Parking" }))).toBe("COST_NAME_NOT_ON_LIST")
            } finally {
                await listOnly(false)
            }
        })

        it("isn't another company's, an archived one or a task title's", async () => {
            expect(await refusal(Expenses.add(EHAB, { ...taxi, purpose: "Taxi", nameEntryId: "ln-other" }))).toBe("LIST_NAME_NOT_FOUND")
            expect(await refusal(Expenses.add(EHAB, { ...taxi, purpose: "Taxi run", nameEntryId: "ln-title" }))).toBe("LIST_NAME_NOT_FOUND")
            expect(await refusal(Expenses.add(EHAB, { ...taxi, purpose: "Old name", nameEntryId: "ln-old" }))).toBe("LIST_NAME_ARCHIVED")
        })

        it("changed, is named again; one archived since keeps its name", async () => {
            const { id } = await Expenses.add(EHAB, { ...taxi, purpose: "Taxi", nameEntryId: "ln-taxi" })
            await Expenses.change(id, EHAB, { ...taxi, purpose: "Parking" })
            expect(await name(id)).toMatchObject({ purpose: "Parking", nameEntryId: null })
            await db.query(`UPDATE "Expense" SET purpose = 'Old name', "nameEntryId" = 'ln-old' WHERE id = $1`, [id])
            await Expenses.change(id, EHAB, { ...taxi, amount: "120", purpose: "Old name", nameEntryId: "ln-old" })
            expect(await name(id)).toMatchObject({ purpose: "Old name", nameEntryId: "ln-old" })
        })

        it("has details of up to 200 characters, or none", async () => {
            expect(await refusal(Expenses.add(EHAB, { ...taxi, details: "x".repeat(201) }))).toBe("EXPENSE_DETAILS_INVALID")
            expect(await refusal(Expenses.add(EHAB, { ...taxi, details: 12 }))).toBe("EXPENSE_DETAILS_INVALID")
            const { id } = await Expenses.add(EHAB, { ...taxi, details: "   " })
            expect((await name(id)).details).toBeNull()
        })

        it("filters the list: picked as it, or typed as it; another company's keeps nothing", async () => {
            await db.query(`INSERT INTO "Expense"(id, "companyId", "userId", "addedById", amount, "spentOn", purpose, details, "updatedAt") VALUES ('typed-taxi', 'c1', 'e2', 'e2', 70, '2026-11-20', 'taxi', 'from the airport', now())`)
            try {
                const taxis = await Expenses.list(ADMIN, { costName: "ln-taxi" })
                expect(taxis.rows.length).toBeGreaterThan(1)
                expect(taxis.rows.every(r => r.purpose.toLowerCase() === "taxi")).toBe(true)
                expect(taxis.rows.map(r => r.id)).toContain("typed-taxi")
                const { rows: [sum] } = await db.query(`SELECT count(*)::int AS count FROM "Expense" WHERE "companyId" = 'c1' AND status = 'WAITING' AND ("nameEntryId" = 'ln-taxi' OR lower(purpose) = 'taxi')`)
                expect(taxis.totals.waiting.count).toBe(sum.count)
                expect((await Expenses.list(ADMIN, { costName: "ln-other" })).total).toBe(0)
                // The Super Admin, with no company picked, sees one company's name keep only that company's, though another's is typed the same.
                await db.query(`INSERT INTO "Expense"(id, "companyId", "userId", "addedById", amount, "spentOn", purpose, "updatedAt") VALUES ('typed-taxi-c2', 'c2', 'o1', 'o1', 50, '2026-11-20', 'Taxi', now())`)
                const everywhere = await Expenses.list(SUPER, { costName: "ln-taxi" })
                expect(everywhere.rows.map(r => r.id)).toContain("typed-taxi")
                expect(everywhere.rows.map(r => r.id)).not.toContain("typed-taxi-c2")
                expect((await Expenses.list(SUPER, { costName: "ln-other" })).rows.map(r => r.id)).toEqual(["typed-taxi-c2"])
                // Search finds the details too.
                expect((await Expenses.list(ADMIN, { q: "airport" })).rows.map(r => r.id)).toEqual(["typed-taxi"])
                // A row brings its details and the name it's linked to.
                expect(taxis.rows.find(r => r.id === "typed-taxi")).toMatchObject({ details: "from the airport", nameEntryId: null })
            } finally {
                await db.query(`DELETE FROM "Expense" WHERE id IN ('typed-taxi', 'typed-taxi-c2')`)
            }
        })
    })

    describe("deciding", () => {
        it("approved, once, and whose it is is told", async () => {
            const { id } = await Expenses.add(EHAB, taxi)
            await Expenses.approve(id, ADMIN)
            expect(await expenseOf(id)).toMatchObject({ status: "APPROVED", decidedById: "a1", rejectionReason: null })
            expect(await told(id)).toContain("e1 EXPENSE_RESULT notice_expense_approved")
            expect(await logged(id)).toEqual(["ADD_EXPENSE e1", "APPROVE_EXPENSE a1"])
            expect(await refusal(Expenses.approve(id, ADMIN))).toBe("EXPENSE_ALREADY_DECIDED")
            expect(await refusal(Expenses.reject(id, ADMIN, "Too late"))).toBe("EXPENSE_ALREADY_DECIDED")
        })

        it("rejected with a reason, needed and up to 300 characters, which whose it is and whoever added it are told", async () => {
            const { id } = await Expenses.add(ADMIN, { ...taxi, purpose: "Lunch with the client", forUserId: "e1" })
            expect(await refusal(Expenses.reject(id, LEADER, "  "))).toBe("EXPENSE_REASON_NEEDED")
            expect(await refusal(Expenses.reject(id, LEADER, "x".repeat(301)))).toBe("EXPENSE_REASON_NEEDED")
            await Expenses.reject(id, LEADER, " Meals with clients go on the client's account. ")
            expect(await expenseOf(id)).toMatchObject({ status: "REJECTED", decidedById: "t1", rejectionReason: "Meals with clients go on the client's account." })
            expect(await told(id)).toEqual(expect.arrayContaining(["a1 EXPENSE_RESULT notice_expense_rejected", "e1 EXPENSE_RESULT notice_expense_rejected"]))
            expect(await logged(id)).toEqual(["ADD_EXPENSE a1", "REJECT_EXPENSE t1"])
        })

        it("by a Team Leader for their team only", async () => {
            const theirs = await Expenses.add(EMAN, taxi)
            const notTheirs = await Expenses.add(ESSAM, taxi)
            expect(await refusal(Expenses.approve(notTheirs.id, LEADER))).toBe("EXPENSE_NOT_FOUND")
            await Expenses.approve(theirs.id, LEADER)
            expect((await expenseOf(theirs.id)).status).toBe("APPROVED")
        })

        it("of one's own, by whoever may approve expenses, so it isn't left waiting; they aren't told what they did", async () => {
            const { id } = await Expenses.add(ADMIN, { ...taxi, purpose: "Printer ink" })
            await Expenses.approve(id, ADMIN)
            expect(await expenseOf(id)).toMatchObject({ status: "APPROVED", decidedById: "a1" })
            expect((await told(id)).filter(t => t.includes("EXPENSE_RESULT"))).toEqual([])
        })

        it("rejected by whoever added it, only whose it is is told", async () => {
            const { id } = await Expenses.add(ADMIN, { ...taxi, purpose: "Added by mistake", forUserId: "e3" })
            await Expenses.reject(id, ADMIN, "Added by mistake")
            expect((await told(id)).filter(t => t.includes("EXPENSE_RESULT"))).toEqual(["e3 EXPENSE_RESULT notice_expense_rejected"])
        })

        it("changed since Review showed it, it isn't decided unseen", async () => {
            const { id } = await Expenses.add(EHAB, taxi)
            const seen = (await rowsOf(ADMIN, {})).find(r => r.id === id)!.updatedAt
            await Expenses.change(id, EHAB, { ...taxi, amount: "900" })
            expect(await refusal(Expenses.approve(id, ADMIN, seen))).toBe("EXPENSE_CHANGED")
            expect(await refusal(Expenses.reject(id, ADMIN, "Too much", seen))).toBe("EXPENSE_CHANGED")
            expect((await expenseOf(id)).status).toBe("WAITING")
            const now = (await rowsOf(ADMIN, {})).find(r => r.id === id)!.updatedAt
            await Expenses.approve(id, ADMIN, now)
            expect((await expenseOf(id)).status).toBe("APPROVED")
        })

        it("not by whoever may approve none, nor another company's", async () => {
            const { id } = await Expenses.add(EHAB, taxi)
            expect(await refusal(Expenses.approve(id, EMAN))).toBe("EXPENSE_NOT_FOUND")
            expect(await refusal(Expenses.approve(id, OTHER_ADMIN))).toBe("EXPENSE_NOT_FOUND")
            expect(await refusal(Expenses.approve("nothing", ADMIN))).toBe("EXPENSE_NOT_FOUND")
        })

        it("by the Super Admin, with nobody as who decided it", async () => {
            const { id } = await Expenses.add(EHAB, taxi)
            await Expenses.approve(id, SUPER)
            expect(await expenseOf(id)).toMatchObject({ status: "APPROVED", decidedById: null })
            expect(await logged(id)).toEqual(["ADD_EXPENSE e1", "APPROVE_EXPENSE sa"])
        })

        it("deleted meanwhile, it's no longer there to decide", async () => {
            const { id } = await Expenses.add(EHAB, taxi)
            await Expenses.remove(id, EHAB)
            expect(await refusal(Expenses.approve(id, ADMIN))).toBe("EXPENSE_NOT_FOUND")
        })
    })

    describe("the expense statement", () => {
        it("uses the Expenses tab's scope and inclusive dates, listing every status, a rejected one in no total", async () => {
            await db.query(`INSERT INTO "Expense"(id, "companyId", "userId", "addedById", amount, "spentOn", purpose, status, "decidedAt", "rejectionReason", "payWay", "paidAt", "updatedAt") VALUES
                ('statement-first', 'c1', 'e1', 'e1', 15.10, '2025-11-01', 'Taxi', 'WAITING', NULL, NULL, NULL, NULL, now()),
                ('statement-last', 'c1', 'e2', 'e2', 3.25, '2025-11-30', 'taxi', 'REJECTED', now(), 'Duplicate', NULL, NULL, now()),
                ('statement-outside-team', 'c1', 'e3', 'e3', 8, '2025-11-20', 'Parking', 'APPROVED', now(), NULL, NULL, NULL, now()),
                ('statement-own', 'c1', 't1', 't1', 10, '2025-11-13', 'Taxi', 'PAID', now(), NULL, 'CASH', now(), now()),
                ('statement-outside-period', 'c1', 'e1', 'e1', 1, '2025-12-01', 'Out of period', 'WAITING', NULL, NULL, NULL, NULL, now()),
                ('statement-outside-company', 'c2', 'o1', 'o1', 1, '2025-11-10', 'Other company', 'WAITING', NULL, NULL, NULL, NULL, now())`)
            try {
                const period = { from: "2025-11-01", to: "2025-11-30", locale: "en" } as const
                const team = await Expenses.statement(LEADER, { ...period, companyId: "c2" })
                expect(team).toMatchObject({ company: { name: "One" }, scope: "team", count: 3, totalMinor: 2510 })
                expect(team.groups).toHaveLength(1)
                expect(team.groups[0].rows.map(r => [r.day, r.status])).toEqual([
                    ["2025-11-01", "WAITING"], ["2025-11-13", "PAID"], ["2025-11-30", "REJECTED"],
                ])
                const company = await Expenses.statement(ADMIN, { ...period, companyId: "c2" })
                expect(company).toMatchObject({ company: { name: "One" }, scope: "company", count: 4, totalMinor: 3310 })
                expect((await Expenses.statement(SUPER, { ...period, companyId: "c2" })).count).toBe(1)
                expect(await refusal(Expenses.statement(SUPER_IN_ONE, period))).toBe("EXPENSE_STATEMENT_COMPANY_REQUIRED")
                expect(await refusal(Expenses.statement(EHAB, period))).toBe("FORBIDDEN")
                const lastMonth = await Expenses.statement(ADMIN, { locale: "en" }, new Date("2025-12-12T12:00:00Z"))
                expect(lastMonth.period).toEqual({ from: period.from, to: period.to })
                expect(lastMonth.groups).toEqual(company.groups)
            } finally {
                await db.query(`DELETE FROM "Expense" WHERE id LIKE 'statement-%'`)
            }
        })
    })

    describe("the lists", () => {
        it("the Expenses tab: the whole company for its Admin, newest first, with who added it", async () => {
            const { id } = await Expenses.add(ADMIN, { ...taxi, purpose: "Newest of all", forUserId: "e3" })
            const rows = await rowsOf(ADMIN, {})
            expect(rows[0]).toMatchObject({ id, userId: "e3", personName: "Essam One", addedById: "a1", addedByName: "Amal One", status: "WAITING", amount: "180.00", purpose: "Newest of all", mayChange: true })
            expect(new Set(rows.map(r => r.userId))).toEqual(new Set(["a1", "e1", "e2", "e3"]))
        })

        it("a Team Leader's: their team's and their own", async () => {
            const own = await Expenses.add(LEADER, { ...taxi, purpose: "Their own" })
            const rows = await rowsOf(LEADER, {})
            expect(new Set(rows.map(r => r.userId))).toEqual(new Set(["e1", "e2", "t1"]))
            expect(rows.find(r => r.id === own.id)).toMatchObject({ mayChange: true })
            expect(rows.find(r => r.userId === "e1")).toMatchObject({ mayChange: false })
        })

        it("My costs: only theirs, whoever added it", async () => {
            const rows = await rowsOf(EMAN, { mine: true })
            expect(rows.length).toBeGreaterThan(0)
            expect(rows.every(r => r.userId === "e2")).toBe(true)
            // One added for them by someone else is theirs to see, not to change.
            expect(rows.find(r => r.addedById === "a1")).toMatchObject({ mayChange: false })
        })

        it("offers deciding only one waiting, to whoever may decide it", async () => {
            const rows = await rowsOf(ADMIN, {})
            expect(rows.filter(r => r.status === "WAITING").every(r => r.mayDecide)).toBe(true)
            expect(rows.filter(r => r.status !== "WAITING").some(r => r.mayDecide)).toBe(false)
            // Ehab's own, on My costs, waiting or not: Ehab may approve none.
            const mine = await rowsOf(EHAB, { mine: true })
            expect(mine.some(r => r.status === "WAITING")).toBe(true)
            expect(mine.some(r => r.mayDecide)).toBe(false)
        })

        it("by status, and only theirs for whoever approves none", async () => {
            expect((await rowsOf(ADMIN, { status: "APPROVED" })).every(r => r.status === "APPROVED")).toBe(true)
            expect(await refusal(Expenses.list(EHAB, {}))).toBe("FORBIDDEN")
            expect(await refusal(Expenses.list(NOBODY, { mine: true }))).toBe("FORBIDDEN")
        })

        it("comes a page at a time, filtered and summed by the server over all it reaches (Codex on PR 460)", async () => {
            // 60 of Essam's, made up, newer than the rest: the whole first page, the others past it.
            await db.query(`INSERT INTO "Expense"(id, "companyId", "userId", "addedById", amount, "spentOn", purpose, status, "decidedAt", "rejectionReason", "createdAt", "updatedAt")
                SELECT 'bulk-' || n, 'c1', 'e3', 'e3', 10, '2026-10-01', 'Courier ' || n,
                    CASE WHEN n % 2 = 0 THEN 'WAITING' ELSE 'REJECTED' END::"ExpenseStatus",
                    CASE WHEN n % 2 = 0 THEN NULL ELSE now() END, CASE WHEN n % 2 = 0 THEN NULL ELSE 'Made up' END,
                    now() + n * interval '1 minute', now()
                FROM generate_series(1, 60) n`)
            try {
                const all = 2 + Number((await db.query(`SELECT count(*) FROM "Expense" WHERE "companyId" = 'c1'`)).rows[0].count)
                const paidBefore = (await Expenses.list(ADMIN, {})).totals.paidThisMonth.count
                // Paid back: one paid this month, though decided 40 days ago, and one paid 40 days ago, which isn't this month's (25b-1).
                await db.query(`INSERT INTO "Expense"(id, "companyId", "userId", "addedById", amount, "spentOn", purpose, status, "decidedAt", "payWay", "paidAt", "createdAt", "updatedAt") VALUES
                    ('bulk-paid-now', 'c1', 'e3', 'e3', 25, '2026-10-01', 'Paid now', 'PAID', now() - interval '40 days', 'CASH', now(), now() - interval '500 days', now()),
                    ('bulk-paid-then', 'c1', 'e3', 'e3', 25, '2026-10-01', 'Paid then', 'PAID', now() - interval '40 days', 'CASH', now() - interval '40 days', now() - interval '500 days', now())`)
                const first = await Expenses.list(ADMIN, {})
                expect(first.totals.paidThisMonth.count).toBe(paidBefore + 1)
                expect(first.rows.every(r => r.id.startsWith("bulk-"))).toBe(true)
                expect(first.rows).toHaveLength(EXPENSE_PAGE)
                expect(first.total).toBe(all)
                expect(first.pages).toBe(Math.ceil(all / EXPENSE_PAGE))
                const last = await Expenses.list(ADMIN, { page: first.pages })
                expect(last.rows.length).toBe(all - EXPENSE_PAGE * (first.pages - 1))
                expect(last.rows.some(r => !r.id.startsWith("bulk-"))).toBe(true)
                // Past the last page, the last.
                expect((await Expenses.list(ADMIN, { page: 999 })).page).toBe(first.pages)
                // Filtered by the server: Essam's rejected ones, all 30 of the made-up ones among them.
                const theirs = await Expenses.list(ADMIN, { person: "e3", status: "REJECTED" })
                expect(theirs.rows.every(r => r.userId === "e3" && r.status === "REJECTED")).toBe(true)
                expect(theirs.total).toBeGreaterThanOrEqual(30)
                // Its totals keep to whose it is, whatever the status filter.
                const { rows: [essam] } = await db.query(`SELECT count(*)::int AS count FROM "Expense" WHERE "userId" = 'e3' AND status = 'WAITING'`)
                expect(theirs.totals.waiting.count).toBe(essam.count)
                // Searched by what it was for, and by name.
                const found = await Expenses.list(ADMIN, { q: "courier 5" })
                expect(found.rows.map(r => r.purpose).sort()).toEqual(["Courier 5", "Courier 50", "Courier 51", "Courier 52", "Courier 53", "Courier 54", "Courier 55", "Courier 56", "Courier 57", "Courier 58", "Courier 59"])
                const byName = await Expenses.list(ADMIN, { q: "essam" })
                expect(byName.total).toBeGreaterThanOrEqual(60)
                expect(byName.rows.every(r => r.userId === "e3")).toBe(true)
                // Summed over all of it, not a page.
                const { rows: [sum] } = await db.query(`SELECT coalesce(sum(amount), 0)::text AS amount, count(*)::int AS count FROM "Expense" WHERE "companyId" = 'c1' AND status = 'WAITING'`)
                expect(first.totals.waiting).toEqual({ amount: Number(sum.amount).toFixed(2), count: sum.count })
                // The tab's count of those waiting, whatever the filters, so it's right after each change (Codex on PR 460).
                expect((await Expenses.list(ADMIN, { status: "APPROVED", q: "nothing like it" })).waiting).toBe(await Expenses.waitingCount(ADMIN))
                expect(await Expenses.waitingCount(ADMIN)).toBeGreaterThan(0)
                // Whoever has one in reach, for the person filter, past the first page too.
                const { rows: owners } = await db.query(`SELECT DISTINCT "userId" FROM "Expense" WHERE "companyId" = 'c1' ORDER BY 1`)
                expect(owners.length).toBeGreaterThan(1)
                expect(first.persons.map(p => p.id).sort()).toEqual(owners.map(o => o.userId))
                // A Team Leader's totals are their team's and their own only.
                const team = await Expenses.list(LEADER, {})
                const { rows: [teamSum] } = await db.query(`SELECT count(*)::int AS count FROM "Expense" WHERE "userId" IN ('e1', 'e2', 't1') AND status = 'WAITING'`)
                expect(team.totals.waiting.count).toBe(teamSum.count)
                expect(team.persons.map(p => p.id)).not.toContain("e3")
            } finally {
                await db.query(`DELETE FROM "Expense" WHERE id LIKE 'bulk-%'`)
            }
        })

        it("totals My costs across pages, by employee, company, and the company's month", async () => {
            const monthStart = startOfMonthIn(new Date(), "Africa/Cairo")
            await db.query(`INSERT INTO "Task"(id, title, description, status, deadline, "companyId", "updatedAt", "memberPaymentStatus") VALUES
                ('k-custody', 'Courier run', 'Made up', 'COMPLETED', now(), 'c1', now(), NULL),
                ('k-paid', 'Paid run', 'Made up', 'COMPLETED', now(), 'c1', now(), '{"e2":"PAID"}'),
                ('k-other-company', 'Other company', 'Made up', 'COMPLETED', now(), 'c2', now(), '{}')`)
            try {
                await db.query(`INSERT INTO "TaskCost"(id, "taskId", "authorId", amount, "fromAdvance", "createdAt") VALUES
                    ('tc-all', 'k-custody', 'e2', 40, 40, $1),
                    ('tc-part', 'k-custody', 'e2', 50.12, 20, $1),
                    ('tc-paid', 'k-paid', 'e2', 15.08, 0, $1),
                    ('tc-other-person', 'k-custody', 'e1', 60, 0, $1),
                    ('tc-other-company', 'k-other-company', 'e2', 70, 0, $1),
                    ('tc-before-month', 'k-custody', 'e2', 1.05, 0, $1::timestamp - interval '1 millisecond')`, [monthStart.toISOString()])
                const { rows } = await Expenses.ownTaskCosts(EMAN, {})
                expect(rows.find(c => c.id === "tc-all")).toMatchObject({ paid: true })
                expect(rows.find(c => c.id === "tc-part")).toMatchObject({ paid: false })
                expect(rows.find(c => c.id === "tc-paid")).toMatchObject({ paid: true })
                // A page at a time: 55 more, older, past the first page.
                await db.query(`INSERT INTO "TaskCost"(id, "taskId", "authorId", amount, "createdAt") SELECT 'tc-bulk-' || n, 'k-custody', 'e2', 5, now() - interval '300 days' + n * interval '1 minute' FROM generate_series(1, 55) n`)
                const firstCosts = await Expenses.ownTaskCosts(EMAN, {})
                expect(firstCosts.rows).toHaveLength(EXPENSE_PAGE)
                expect(firstCosts.totals).toEqual({ outstanding: "306.17", recordedThisMonth: "105.20" })
                const lastCosts = await Expenses.ownTaskCosts(EMAN, { page: firstCosts.pages })
                expect(firstCosts.pages).toBeGreaterThan(1)
                expect(lastCosts.rows.length).toBe(firstCosts.total - EXPENSE_PAGE * (firstCosts.pages - 1))
                expect(lastCosts.totals).toEqual(firstCosts.totals)
                expect((await Expenses.ownTaskCosts(ESSAM)).totals).toEqual({ outstanding: "0.00", recordedThisMonth: "0.00" })
                expect((await Expenses.ownTaskCosts(SUPER)).totals).toEqual({ outstanding: "0.00", recordedThisMonth: "0.00" })
                // Paid back on its own (PR 500): out of what's still to be paid back, as its row says.
                // Only queued for a payslip, it's still owed.
                await db.query(`INSERT INTO "TaskCost"(id, "taskId", "authorId", amount, "fromAdvance", "createdAt") VALUES
                    ('tc-reimbursed', 'k-custody', 'e2', 25, 0, $1), ('tc-queued', 'k-custody', 'e2', 10, 0, $1)`, [monthStart.toISOString()])
                await db.query(`INSERT INTO "Expense"(id, "companyId", "userId", "taskCostId", amount, "spentOn", purpose, status, "decidedAt", "updatedAt", "payWay", "paidAt") VALUES
                    ('own-reimbursed', 'c1', 'e2', 'tc-reimbursed', 25, now(), 'Travel', 'PAID', now(), now(), 'CASH', now())`)
                await db.query(`INSERT INTO "Expense"(id, "companyId", "userId", "taskCostId", amount, "spentOn", purpose, status, "decidedAt", "updatedAt", "payWay", "payslipYear", "payslipMonth") VALUES
                    ('own-queued', 'c1', 'e2', 'tc-queued', 10, now(), 'Travel', 'APPROVED', now(), now(), 'PAYSLIP', 2026, 12)`)
                const after = await Expenses.ownTaskCosts(EMAN, {})
                expect(after.rows.find(c => c.id === "tc-reimbursed")).toMatchObject({ paid: true })
                expect(after.rows.find(c => c.id === "tc-queued")).toMatchObject({ paid: false })
                expect(after.totals).toEqual({ outstanding: "316.17", recordedThisMonth: "140.20" })
            } finally {
                await db.query(`DELETE FROM "Expense" WHERE id IN ('own-reimbursed', 'own-queued')`)
                await db.query(`DELETE FROM "Task" WHERE id IN ('k-custody', 'k-paid', 'k-other-company')`)
            }
        })

        it("never another company's", async () => {
            expect(await rowsOf(OTHER_ADMIN, {})).toEqual([])
            expect((await rowsOf(SUPER, { companyId: "c2" }))).toEqual([])
            expect((await rowsOf(SUPER, { companyId: "c1" })).length).toBeGreaterThan(0)
        })
    })
})

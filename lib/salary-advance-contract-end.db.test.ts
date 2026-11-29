import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "@/lib/permissions/test-actors"
import { payrollMonthKey } from "@/lib/salary-advance"

/**
 * A salary advance at a contract's end (LATER_CHANGES_PLAN.md §7.5, step 5b;
 * DESIGN.md §5.5, A salary advance at a contract's end), against a real
 * Postgres built from the migrations, with made-up people. Whoever ends the
 * contract says, once for all of them, whether the final settlement takes
 * what's left of the person's salary advances being paid back, after their
 * debts, or the installments are kept going. What isn't taken stays owed on
 * the salary advance, marked received with Settle early.
 *
 * Everyone is hired in January at 9,300 a month, Eman at 310: leaving on 20
 * October, before its payday, the settlement is 6,000.00, or 200.00 for Eman.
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
 ('e5', 'e5@x', 'p', 'Ezz', 'One', 'EMPLOYEE', 2026, 'e5', 'c1'),
 ('e6', 'e6@x', 'p', 'Eid', 'One', 'EMPLOYEE', 2026, 'e6', 'c1'),
 ('e7', 'e7@x', 'p', 'Emad', 'One', 'EMPLOYEE', 2026, 'e7', 'c1'),
 ('e8', 'e8@x', 'p', 'Eyad', 'One', 'EMPLOYEE', 2026, 'e8', 'c1'),
 ('e9', 'e9@x', 'p', 'Eslam', 'One', 'EMPLOYEE', 2026, 'e9', 'c1'),
 ('e10', 'e10@x', 'p', 'Ebtsam', 'One', 'EMPLOYEE', 2026, 'e10', 'c1'),
 ('e11', 'e11@x', 'p', 'Elham', 'One', 'EMPLOYEE', 2026, 'e11', 'c1'),
 ('e12', 'e12@x', 'p', 'Ezzat', 'One', 'EMPLOYEE', 2026, 'e12', 'c1'),
 ('e13', 'e13@x', 'p', 'Ekram', 'One', 'EMPLOYEE', 2026, 'e13', 'c1'),
 ('e14', 'e14@x', 'p', 'Emtethal', 'One', 'EMPLOYEE', 2026, 'e14', 'c1');
`
const SALARIES = ["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8", "e9", "e10", "e11", "e12", "e13", "e14"].map((id, i) => `
INSERT INTO "EmploymentEvent"(id, "userId", type, "effectiveFrom") VALUES ('h${i}', '${id}', 'HIRED', '2026-01-01T00:00:00Z');
INSERT INTO "SalaryChange"(id, "userId", "monthlyAmount", "effectiveFrom") VALUES ('s${i}', '${id}', ${id === "e2" ? 310 : 9300}, '2026-01-01T00:00:00Z');`).join("\n")
// Before the payday, so nothing of October was paid yet.
const LAST_DAY = "2026-10-20"

const as = (user: Record<string, unknown>) => ({ user: { ...withGrants(user as any), mfaEnabled: true, stepUpAt: Date.now() } }) as any
const admin = as({ id: "a1", role: "ADMIN", companyId: "c1", name: "Amal One" })

describe.skipIf(!ADMIN_URL)("a salary advance at a contract's end, in Postgres", () => {
    const dbName = `salary_advance_end_test_${Date.now()}`
    let db: Client
    let Settlements: typeof import("@/lib/services/settlement.service").SettlementService
    let Advances: typeof import("@/lib/services/salary-advance.service").SalaryAdvanceService
    let Manage: typeof import("@/lib/services/salary-advance-manage.service").SalaryAdvanceManageService
    let Repay: typeof import("@/lib/services/salary-advance-repay.service").SalaryAdvanceRepayService
    let prisma: typeof import("@/lib/prisma").prisma

    /**
     * Ended as End contract ends it: the settlement worked out for the answer,
     * then sent with what's left of their salary advances as it showed it, or
     * as `shownLeft` says (Codex review on PR 455).
     */
    const end = async (userId: string, salaryAdvances?: string, shownLeft?: number) => {
        const shown = await Settlements.preview(userId, LAST_DAY, salaryAdvances === "TAKE" || salaryAdvances === "KEEP" ? salaryAdvances : null)
        const salaryAdvancesLeft = shownLeft ?? (shown.settles ? shown.salaryAdvances.leftMinor : 0)
        return Settlements.settleAndEnd({ userId, lastWorkingDay: LAST_DAY, createdById: "a1", actorRole: "ADMIN", actorName: "Amal One", salaryAdvances, salaryAdvancesLeft })
    }
    /** Waits until another connection waits on a lock here, as long as `ms`; whether one did. */
    const someoneWaits = async (ms = 8000) => {
        for (const until = Date.now() + ms; Date.now() < until;) {
            const { rows } = await db.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)
            if (rows[0].n > 0) return true
            await new Promise(resolve => setTimeout(resolve, 100))
        }
        return false
    }
    const refusal = async (p: Promise<unknown>) => {
        try {
            await p
        } catch (e) {
            return (e as Error).message
        }
        throw new Error("Not refused")
    }
    /** An approved one, being paid back, as approving keeps it; approved on `decided`. */
    const advance = (id: string, userId: string, amount: number, months: number, taken: number, decided = "2026-03-02T08:00:00Z") => db.query(
        `INSERT INTO "SalaryAdvance"(id, "companyId", "userId", amount, months, "firstYear", "firstMonth", status, salary, "netPay", "otherDebts", "consentText", "consentLocale", "consentedAt", "updatedAt", "payMethod", "decidedAt", "decidedById", "installmentsPaid")
         VALUES ($1, 'c1', $2, $3, $4, 2026, 4, 'APPROVED', 9300, 9300, 0, 'Agreed', 'en', '2026-03-01T08:00:00Z', now(), 'CASH', $5, 'a1', $6)`,
        [id, userId, amount, months, decided, taken])
    const row = async (id: string) => (await db.query(
        `SELECT "installmentsPaid", "repaidAt", "atEnd"::text AS "atEnd", "atEndTaken"::float AS "atEndTaken", "atEndSettlementId", "atEndFrom" FROM "SalaryAdvance" WHERE id = $1`, [id])).rows[0]
    const settlementOf = async (userId: string) => (await db.query(
        `SELECT id, "netAmount"::float AS net, "debtRecoveredAmount"::float AS debts, "salaryAdvanceTakenAmount"::float AS taken, "salaryAdvanceOwedAmount"::float AS owed FROM "FinalSettlement" WHERE "userId" = $1`, [userId])).rows
    const card = async (userId: string) => (await Advances.balance(userId)).advances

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
        Advances = (await import("@/lib/services/salary-advance.service")).SalaryAdvanceService
        Manage = (await import("@/lib/services/salary-advance-manage.service")).SalaryAdvanceManageService
        Repay = (await import("@/lib/services/salary-advance-repay.service")).SalaryAdvanceRepayService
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

    it("says what's left before anything's picked, takes none of it until it is, and works it out for each answer", async () => {
        await advance("sa1", "e1", 3000, 3, 1)
        const none = await Settlements.preview("e1", LAST_DAY)
        if (!none.settles) throw new Error("no settlement worked out")
        expect(none.netMinor).toBe(600_000)
        expect(none.salaryAdvances).toEqual({ way: null, leftMinor: 200_000, takenMinor: 0, owedMinor: 200_000, items: [{ id: "sa1", leftMinor: 200_000, takenMinor: 0 }] })
        expect(none.payableMinor).toBe(600_000)
        const taken = await Settlements.preview("e1", LAST_DAY, "TAKE")
        if (!taken.settles) throw new Error("no settlement worked out")
        expect(taken.salaryAdvances).toMatchObject({ way: "TAKE", takenMinor: 200_000, owedMinor: 0 })
        expect(taken.payableMinor).toBe(400_000)
        const kept = await Settlements.preview("e1", LAST_DAY, "KEEP")
        if (!kept.settles) throw new Error("no settlement worked out")
        expect(kept.salaryAdvances).toMatchObject({ way: "KEEP", takenMinor: 0, owedMinor: 200_000 })
        expect(kept.payableMinor).toBe(600_000)
    })

    it("won't end the contract without an answer, and writes nothing", async () => {
        expect(await refusal(end("e1"))).toBe("SALARY_ADVANCES_UNANSWERED")
        expect(await refusal(end("e1", "SOMETIMES"))).toBe("SALARY_ADVANCES_UNANSWERED")
        expect(await settlementOf("e1")).toEqual([])
        expect((await db.query(`SELECT 1 FROM "EmploymentEvent" WHERE "userId" = 'e1' AND type = 'CONTRACT_ENDED'`)).rowCount).toBe(0)
        expect(await row("sa1")).toMatchObject({ atEnd: null, installmentsPaid: 1, repaidAt: null })
    })

    it("taken in full, it's repaid, the settlement keeps what it took, and the card says so", async () => {
        const { settlement } = await end("e1", "TAKE")
        expect(await settlementOf("e1")).toEqual([{ id: settlement!.id, net: 6000, debts: 0, taken: 2000, owed: 0 }])
        const after = await row("sa1")
        // The installment it took from kept, so Paid back counts what payslips took before it (Codex review on PR 455).
        expect(after).toMatchObject({ installmentsPaid: 3, atEnd: "TAKEN", atEndTaken: 2000, atEndSettlementId: settlement!.id, atEndFrom: 2 })
        expect(after.repaidAt).not.toBeNull()
        expect(await card("e1")).toEqual([expect.objectContaining({
            id: "sa1", repaid: true, owed: false, leftMinor: 0, next: null, moveTo: [], taken: 1, paidMinor: 100_000,
            atEnd: { way: "TAKEN", takenMinor: 200_000, on: LAST_DAY, from: 2 },
        })])
        const { rows } = await db.query(`SELECT action, "userId", details FROM "AuditLog" WHERE "entityId" = 'sa1'`)
        expect(rows).toEqual([{
            action: "SALARY_ADVANCE_AT_CONTRACT_END", userId: "a1",
            details: { companyId: "c1", amount: "3000.00", months: 3, left: "2000.00", takenBySettlement: "2000.00", owed: "0.00", atContractEnd: "TAKE", settlementId: settlement!.id },
        }])
    })

    it("taken in part, what the settlement can't take stays owed: no payroll takes it, and it's marked received", async () => {
        // Eman's settlement is 200.00, less than the 600.00 left.
        await advance("sa2", "e2", 600, 3, 0)
        await end("e2", "TAKE")
        expect(await settlementOf("e2")).toEqual([expect.objectContaining({ net: 200, taken: 200, owed: 400 })])
        expect(await row("sa2")).toMatchObject({ installmentsPaid: 0, repaidAt: null, atEnd: "TAKEN", atEndTaken: 200, atEndFrom: 1 })
        const [shown] = await card("e2")
        expect(shown).toMatchObject({ repaid: false, owed: true, leftMinor: 40_000, next: null, moveTo: [], settled: null, atEnd: { way: "TAKEN", takenMinor: 20_000 } })
        // No payroll takes it, even were they reinstated.
        expect((await Repay.dueIn("c1", 2026, 11)).get("e2")).toBeUndefined()
        await db.query(`UPDATE "User" SET status = 'ACTIVE' WHERE id = 'e2'`)
        expect((await Repay.dueIn("c1", 2026, 11)).get("e2")).toBeUndefined()
        expect((await card("e2"))[0]).toMatchObject({ owed: true, next: null })
        // Nor does asking for another count it among the debts a month takes.
        expect((await Advances.offer("e2"))?.otherDebtsMinor).toBe(0)
        await db.query(`UPDATE "User" SET status = 'ARCHIVED' WHERE id = 'e2'`)
        // Received, not by a payroll; and not moved.
        const shownState = { taken: 0, settled: null, due: "", left: 40_000 }
        // A later final settlement took more meanwhile: less is left than shown (Codex review on PR 455).
        await db.query(`UPDATE "SalaryAdvance" SET "atEndTaken" = 300 WHERE id = 'sa2'`)
        expect(await refusal(Manage.settle("sa2", admin, { by: "CASH", ...shownState }))).toBe("SALARY_ADVANCE_CHANGED")
        expect(await refusal(Manage.move("sa2", admin, { to: "2027-01", ...shownState, left: 30_000 }))).toBe("SALARY_ADVANCE_CHANGED")
        expect(await row("sa2")).toMatchObject({ installmentsPaid: 0, repaidAt: null, atEndTaken: 300 })
        await db.query(`UPDATE "SalaryAdvance" SET "atEndTaken" = 200 WHERE id = 'sa2'`)
        expect(await refusal(Manage.settle("sa2", admin, { by: "PAYROLL", ...shownState }))).toBe("SALARY_ADVANCE_SETTLE_INVALID")
        expect(await refusal(Manage.move("sa2", admin, { to: "2027-01", ...shownState }))).toBe("SALARY_ADVANCE_CHANGED")
        await Manage.settle("sa2", admin, { by: "CASH", ...shownState })
        expect(await row("sa2")).toMatchObject({ installmentsPaid: 3, atEnd: "TAKEN" })
        expect((await card("e2"))[0]).toMatchObject({ repaid: true, owed: false, settled: { by: "CASH", amountMinor: 40_000 } })
        const { rows } = await db.query(`SELECT details->>'left' AS left FROM "AuditLog" WHERE "entityId" = 'sa2' AND action = 'SETTLE_SALARY_ADVANCE'`)
        expect(rows).toEqual([{ left: "400.00" }])
    })

    it("takes the debts they already owe first, then their salary advances, the one approved first first", async () => {
        await db.query(`INSERT INTO "Debt"(id, "userId", "companyId", amount, source, "dueDate", "updatedAt") VALUES ('d3', 'e3', 'c1', 3000, 'PAYSLIP_CARRY', '2026-09-25', now())`)
        await advance("later", "e3", 2000, 2, 0, "2026-05-02T08:00:00Z")
        await advance("first", "e3", 2000, 2, 0, "2026-03-02T08:00:00Z")
        await end("e3", "TAKE")
        // 6,000.00: the debt's 3,000.00, then 2,000.00 of the first, and 1,000.00 of the later.
        expect(await settlementOf("e3")).toEqual([expect.objectContaining({ net: 6000, debts: 3000, taken: 3000, owed: 1000 })])
        expect(await row("first")).toMatchObject({ atEnd: "TAKEN", atEndTaken: 2000, installmentsPaid: 2, atEndFrom: 1 })
        expect(await row("later")).toMatchObject({ atEnd: "TAKEN", atEndTaken: 1000, installmentsPaid: 0, repaidAt: null, atEndFrom: 1 })
    })

    it("kept, nothing on it changes but the answer: owed once they've left, and paid back by payroll again if they're reinstated", async () => {
        await advance("sa4", "e4", 900, 3, 1)
        const { settlement } = await end("e4", "KEEP")
        expect(await settlementOf("e4")).toEqual([expect.objectContaining({ net: 6000, taken: 0, owed: 600 })])
        expect(await row("sa4")).toMatchObject({ installmentsPaid: 1, repaidAt: null, atEnd: "KEPT", atEndTaken: 0, atEndSettlementId: settlement!.id, atEndFrom: null })
        expect((await card("e4"))[0]).toMatchObject({ owed: true, next: null, moveTo: [], leftMinor: 60_000, atEnd: { way: "KEPT", takenMinor: 0, on: LAST_DAY } })
        // Owed, Settle early's payroll isn't offered, and the server refuses it.
        expect(await refusal(Manage.settle("sa4", admin, { by: "PAYROLL", taken: 1, settled: null, due: "", left: 60_000 }))).toBe("SALARY_ADVANCE_SETTLE_INVALID")
        // Nor does payroll, which lists those who left that month too (Codex review on PR 455).
        expect((await Repay.dueIn("c1", 2026, 10)).get("e4")).toBeUndefined()
        expect((await Repay.dueIn("c1", 2026, 11)).get("e4")).toBeUndefined()
        // Reinstated, it's being paid back by payroll again.
        await db.query(`UPDATE "User" SET status = 'ACTIVE' WHERE id = 'e4'`)
        expect((await card("e4"))[0]).toMatchObject({ owed: false, next: expect.objectContaining({ number: 2 }) })
        expect((await Repay.dueIn("c1", 2026, 11)).get("e4")).toEqual([expect.objectContaining({ advanceId: "sa4", number: 2 })])
    })

    it("ended again, once taken stays taken, and what the settlements took adds up", async () => {
        // As a contract's end before left it: 100.00 taken, the rest owed.
        await advance("sa5", "e5", 900, 3, 0)
        await db.query(`UPDATE "SalaryAdvance" SET "atEnd" = 'TAKEN', "atEndSettlementId" = 'before', "atEndTaken" = 100 WHERE id = 'sa5'`)
        const { settlement } = await end("e5", "KEEP")
        expect(await row("sa5")).toMatchObject({ atEnd: "TAKEN", atEndTaken: 100, atEndSettlementId: settlement!.id, repaidAt: null, atEndFrom: 1 })
        expect(await settlementOf("e5")).toEqual([expect.objectContaining({ taken: 0, owed: 800 })])
    })

    it("one settled by the next payroll and then taken in part may be marked received", async () => {
        await advance("sa6", "e6", 9000, 3, 0)
        await db.query(`UPDATE "SalaryAdvance" SET "settleBy" = 'PAYROLL', "settledAt" = now(), "settledFrom" = 1 WHERE id = 'sa6'`)
        await end("e6", "TAKE")
        // 6,000.00 of the 9,000.00 taken.
        expect(await row("sa6")).toMatchObject({ atEnd: "TAKEN", atEndTaken: 6000, repaidAt: null, atEndFrom: 1 })
        const [shown] = await card("e6")
        expect(shown).toMatchObject({ owed: true, settled: null, leftMinor: 300_000 })
        await Manage.settle("sa6", admin, { by: "BANK_TRANSFER", taken: 0, settled: null, due: "", left: 300_000 })
        expect((await card("e6"))[0]).toMatchObject({ repaid: true, settled: { by: "BANK_TRANSFER", amountMinor: 300_000 } })
    })

    it("settled by the next payroll and kept, it's still settled so while payroll may take it, reinstated (Codex review on PR 455)", async () => {
        await advance("sa8", "e8", 900, 3, 1)
        await db.query(`UPDATE "SalaryAdvance" SET "settleBy" = 'PAYROLL', "settledAt" = now(), "settledFrom" = 2 WHERE id = 'sa8'`)
        await end("e8", "KEEP")
        // Left, it's owed, and not the payroll's: no payslip takes all that's left (Codex review on PR 455).
        expect((await card("e8"))[0]).toMatchObject({ owed: true, settled: null, next: null })
        expect((await Repay.dueIn("c1", 2026, 10)).get("e8")).toBeUndefined()
        // Reinstated, payroll takes all that's left in one line, and the card says so, as before.
        await db.query(`UPDATE "User" SET status = 'ACTIVE' WHERE id = 'e8'`)
        const [shown] = await card("e8")
        expect(shown).toMatchObject({ owed: false, settled: { by: "PAYROLL", amountMinor: 60_000 }, next: { number: 2, to: 3, amountMinor: 60_000 } })
        expect((await Repay.dueIn("c1", 2026, 11)).get("e8")).toEqual([expect.objectContaining({ advanceId: "sa8", number: 2, to: 3 })])
        // Managed as shown: not settled again, and its month may still be moved.
        const due = payrollMonthKey(shown.next!)
        const left = shown.leftMinor
        expect(await refusal(Manage.settle("sa8", admin, { by: "CASH", taken: 1, settled: null, due, left }))).toBe("SALARY_ADVANCE_CHANGED")
        expect(await refusal(Manage.settle("sa8", admin, { by: "CASH", taken: 1, settled: "PAYROLL", due, left }))).toBe("SALARY_ADVANCE_CHANGED")
        const to = payrollMonthKey(shown.moveTo[0])
        await Manage.move("sa8", admin, { to, taken: 1, settled: "PAYROLL", due, left })
        expect((await card("e8"))[0]).toMatchObject({ settled: { by: "PAYROLL" }, next: { number: 2, to: 3 } })
    })

    it("waits for an approval holding the person, and refuses the one approved meanwhile as changed (Codex review on PR 455)", async () => {
        await advance("sa9", "e9", 900, 3, 0)
        await db.query(`UPDATE "SalaryAdvance" SET status = 'PENDING', "decidedAt" = NULL, "decidedById" = NULL, "payMethod" = NULL WHERE id = 'sa9'`)
        await db.query("BEGIN")
        let ending: Promise<string> | null = null
        try {
            // Approving holds the person's row, then approves it.
            await db.query(`SELECT 1 FROM "User" WHERE id = 'e9' FOR UPDATE`)
            await db.query(`UPDATE "SalaryAdvance" SET status = 'APPROVED', "decidedAt" = '2026-03-02T08:00:00Z', "decidedById" = 'a1', "payMethod" = 'CASH' WHERE id = 'sa9'`)
            // Worked out before it was approved: nothing to ask about.
            ending = refusal(end("e9"))
            await new Promise(resolve => setTimeout(resolve, 1500))
        } finally {
            await db.query("COMMIT")
        }
        expect(await ending).toBe("SALARY_ADVANCES_CHANGED")
        expect(await settlementOf("e9")).toEqual([])
        expect((await db.query(`SELECT 1 FROM "EmploymentEvent" WHERE "userId" = 'e9' AND type = 'CONTRACT_ENDED'`)).rowCount).toBe(0)
        expect(await row("sa9")).toMatchObject({ atEnd: null })
    })

    it("ended by a Super Admin, each salary advance's audit row names them as one (Codex review on PR 455)", async () => {
        await db.query(`INSERT INTO "SuperAdmin"(id, email, username, password, "firstName", "lastName", "updatedAt") VALUES ('root', 'root@x', 'root', 'p', 'Rania', 'Root', now())`)
        await advance("sa10", "e10", 900, 3, 1)
        await Settlements.settleAndEnd({ userId: "e10", lastWorkingDay: LAST_DAY, createdById: "root", actorRole: "SUPER_ADMIN", actorName: "Rania Root", salaryAdvances: "KEEP", salaryAdvancesLeft: 60_000 })
        expect(await row("sa10")).toMatchObject({ atEnd: "KEPT" })
        const { rows } = await db.query(`SELECT "userId", "superAdminId" FROM "AuditLog" WHERE "entityId" = 'sa10' AND action = 'SALARY_ADVANCE_AT_CONTRACT_END'`)
        expect(rows).toEqual([{ userId: null, superAdminId: "root" }])
    })

    it("refuses an ending with what's left of their salary advances not as End contract showed it, the answer picked (Codex review on PR 455)", async () => {
        await advance("sa11", "e11", 900, 3, 0)
        // End contract showed one, 900.00 left, and it's taken.
        const shown = await Settlements.preview("e11", LAST_DAY, "TAKE")
        if (!shown.settles) throw new Error("no settlement worked out")
        expect(shown.salaryAdvances).toMatchObject({ leftMinor: 90_000, takenMinor: 90_000 })
        // Another approved while it was open: what's taken would be 1,800.00, which nobody saw.
        await advance("sa11b", "e11", 900, 3, 0, "2026-05-02T08:00:00Z")
        expect(await refusal(end("e11", "TAKE", 90_000))).toBe("SALARY_ADVANCES_CHANGED")
        expect(await refusal(end("e11", "KEEP", 90_000))).toBe("SALARY_ADVANCES_CHANGED")
        // Nor ended with none said, as none shown.
        expect(await refusal(Settlements.settleAndEnd({ userId: "e11", lastWorkingDay: LAST_DAY, createdById: "a1", actorRole: "ADMIN", actorName: "Amal One", salaryAdvances: "TAKE" }))).toBe("SALARY_ADVANCES_CHANGED")
        expect(await settlementOf("e11")).toEqual([])
        expect((await db.query(`SELECT 1 FROM "EmploymentEvent" WHERE "userId" = 'e11' AND type = 'CONTRACT_ENDED'`)).rowCount).toBe(0)
        expect([await row("sa11"), await row("sa11b")]).toEqual([expect.objectContaining({ atEnd: null }), expect.objectContaining({ atEnd: null })])
        // Worked out again, both are shown, and it's ended so.
        await end("e11", "TAKE", 180_000)
        expect(await settlementOf("e11")).toEqual([expect.objectContaining({ net: 6000, taken: 1800, owed: 0 })])
    })

    it("Settle early and Move hold the person first, as ending does, the salary advance only once they have it (Codex review on PR 455)", async () => {
        await advance("sa12", "e12", 900, 3, 1)
        const [shown] = await card("e12")
        const state = { taken: 1, settled: null, due: payrollMonthKey(shown.next!), left: shown.leftMinor }
        const to = payrollMonthKey(shown.moveTo[0])
        let moved = false
        let moving: Promise<void> | null = null
        let waited = false
        let advanceHeld = ""
        await db.query("BEGIN")
        try {
            // Ending holds the person, then waits for their salary advances.
            await db.query(`SELECT 1 FROM "User" WHERE id = 'e12' FOR NO KEY UPDATE`)
            moving = Manage.move("sa12", admin, { to, ...state }).then(() => { moved = true })
            waited = await someoneWaits()
            // Move waits for the person, not holding the salary advance, which ending then has at once.
            advanceHeld = await db.query(`SELECT 1 FROM "SalaryAdvance" WHERE id = 'sa12' FOR UPDATE NOWAIT`).then(() => "free", e => (e as Error).message)
        } finally {
            await db.query(advanceHeld === "free" ? "COMMIT" : "ROLLBACK")
        }
        expect({ waited, moved, advanceHeld }).toEqual({ waited: true, moved: false, advanceHeld: "free" })
        await moving
        expect(payrollMonthKey((await card("e12"))[0].next!)).toBe(to)
    }, 30_000)

    it("ending holds the person without waiting on what only points at them, so a month's approval holding their salary advances isn't waited on in a circle (Codex review on PR 455)", async () => {
        await advance("sa13", "e13", 900, 3, 1)
        let ending: Promise<unknown> | null = null
        let waited = false
        let wrote = ""
        await db.query("BEGIN")
        try {
            // A month's approval holds the salary advances being paid back, then writes what points at their people.
            await db.query(`SELECT 1 FROM "SalaryAdvance" WHERE id = 'sa13' FOR UPDATE`)
            ending = end("e13", "KEEP")
            waited = await someoneWaits()
            wrote = await db.query(`INSERT INTO "Notification"(id, "userId", type, message) VALUES ('n13', 'e13', 'PAYSLIP', 'Your payslip is ready')`).then(() => "written", e => (e as Error).message)
        } finally {
            await db.query(wrote === "written" ? "COMMIT" : "ROLLBACK")
        }
        expect({ waited, wrote }).toEqual({ waited: true, wrote: "written" })
        await ending
        expect(await row("sa13")).toMatchObject({ atEnd: "KEPT" })
    }, 30_000)

    it("Move holds the person without waiting on what only points at them, so a month's approval holding the salary advance isn't waited on in a circle (Codex review on PR 455)", async () => {
        await advance("sa14", "e14", 900, 3, 1)
        const [shown] = await card("e14")
        const state = { taken: 1, settled: null, due: payrollMonthKey(shown.next!), left: shown.leftMinor }
        const to = payrollMonthKey(shown.moveTo[0])
        let moving: Promise<void> | null = null
        let waited = false
        let wrote = ""
        await db.query("BEGIN")
        try {
            // A month's approval holds the salary advances being paid back, then writes what points at their people.
            await db.query(`SELECT 1 FROM "SalaryAdvance" WHERE id = 'sa14' FOR UPDATE`)
            moving = Manage.move("sa14", admin, { to, ...state })
            waited = await someoneWaits()
            wrote = await db.query(`INSERT INTO "Notification"(id, "userId", type, message) VALUES ('n14', 'e14', 'PAYSLIP', 'Your payslip is ready')`).then(() => "written", e => (e as Error).message)
        } finally {
            await db.query(wrote === "written" ? "COMMIT" : "ROLLBACK")
        }
        expect({ waited, wrote }).toEqual({ waited: true, wrote: "written" })
        await moving
        expect(payrollMonthKey((await card("e14"))[0].next!)).toBe(to)
    }, 30_000)

    it("refuses one changed while the settlement was worked out, and writes nothing", async () => {
        await advance("sa7", "e7", 900, 3, 0)
        await db.query("BEGIN")
        let ending: Promise<string> | null = null
        try {
            await db.query(`SELECT 1 FROM "SalaryAdvance" WHERE id = 'sa7' FOR UPDATE`)
            // A month's approval takes the first installment meanwhile.
            await db.query(`UPDATE "SalaryAdvance" SET "installmentsPaid" = 1 WHERE id = 'sa7'`)
            ending = refusal(end("e7", "TAKE"))
            await new Promise(resolve => setTimeout(resolve, 1500))
        } finally {
            await db.query("COMMIT")
        }
        expect(await ending).toBe("SALARY_ADVANCES_CHANGED")
        expect(await settlementOf("e7")).toEqual([])
        expect(await row("sa7")).toMatchObject({ atEnd: null, installmentsPaid: 1 })
    })

    it("holds the table's checks: all three or none, only on an approved one, never more than the salary advance", async () => {
        const broken = async (set: string) => {
            try {
                await db.query(`UPDATE "SalaryAdvance" SET ${set} WHERE id = 'sa7'`)
            } catch (e) {
                return (e as Error).message
            }
            return "kept"
        }
        expect(await broken(`"atEnd" = 'KEPT'`)).toMatch(/SalaryAdvance_at_end/)
        expect(await broken(`"atEnd" = 'KEPT', "atEndTaken" = 0`)).toMatch(/SalaryAdvance_at_end/)
        expect(await broken(`"atEnd" = 'KEPT', "atEndSettlementId" = 'x'`)).toMatch(/SalaryAdvance_at_end/)
        expect(await broken(`"atEnd" = 'KEPT', "atEndSettlementId" = 'x', "atEndTaken" = 901`)).toMatch(/SalaryAdvance_at_end/)
        expect(await broken(`"atEnd" = 'KEPT', "atEndSettlementId" = 'x', "atEndTaken" = -1`)).toMatch(/SalaryAdvance_at_end/)
        expect(await broken(`"atEnd" = 'KEPT', "atEndSettlementId" = 'x', "atEndTaken" = 0, status = 'PENDING'`)).toMatch(/SalaryAdvance_at_end/)
        expect(await broken(`"atEnd" = 'KEPT', "atEndSettlementId" = 'x', "atEndTaken" = 900`)).toBe("kept")
        // The installment a settlement took it from: only on one taken, and within its months (Codex review on PR 455).
        expect(await broken(`"atEndFrom" = 1`)).toMatch(/SalaryAdvance_at_end_from/)
        expect(await broken(`"atEnd" = 'TAKEN', "atEndFrom" = 0`)).toMatch(/SalaryAdvance_at_end_from/)
        expect(await broken(`"atEnd" = 'TAKEN', "atEndFrom" = 4`)).toMatch(/SalaryAdvance_at_end_from/)
        expect(await broken(`"atEnd" = 'TAKEN', "atEndFrom" = 3`)).toBe("kept")
        const settlementBroken = async (set: string) => {
            try {
                await db.query(`UPDATE "FinalSettlement" SET ${set} WHERE "userId" = 'e4'`)
            } catch (e) {
                return (e as Error).message
            }
            return "kept"
        }
        expect(await settlementBroken(`"salaryAdvanceTakenAmount" = -1`)).toMatch(/FinalSettlement_salary_advances/)
        expect(await settlementBroken(`"salaryAdvanceOwedAmount" = -1`)).toMatch(/FinalSettlement_salary_advances/)
    })
})

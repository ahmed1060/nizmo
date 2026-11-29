import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { encodeGrants } from "./permissions/grants"
import { payrollMonthKey } from "./salary-advance"
import type { Shown } from "@/lib/services/salary-advance-manage.service"

/**
 * Managing a salary advance (LATER_CHANGES_PLAN.md §7.5, step 5a; DESIGN.md
 * §5.5, Managing a salary advance), against a real Postgres built from the
 * migrations, with made-up people. Company One has Payroll and the policy's
 * defaults. Payroll months are approved once their period is over: 15
 * November approves October, and so on.
 *
 * - Ehab: an employee of One, 10,000.00 a month from January.
 * - Amir: an Admin of One, who manages salary advances. Omar: an Admin of One
 *   whose role doesn't.
 * - Tarek: an Admin of Two.
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now()), ('c2', 'Two', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('ehab', 'ehab@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'ehab', 'c1'),
 ('amir', 'amir@x', 'p', 'Amir', 'One', 'ADMIN', 2026, 'amir', 'c1'),
 ('omar', 'omar@x', 'p', 'Omar', 'One', 'ADMIN', 2026, 'omar', 'c1'),
 ('tarek', 'tarek@x', 'p', 'Tarek', 'Two', 'ADMIN', 2026, 'tarek', 'c2');
`

/** Each month's payroll is approved from the 15th of the month after. */
const DAY_AFTER = { 10: "2026-11-15T10:00:00Z", 11: "2026-12-15T10:00:00Z", 12: "2027-01-15T10:00:00Z" } as const
const MANAGE = encodeGrants({ "salary_advances.manage": "COMPANY" })
/** Signed in, with the code entered just now. */
const as = (id: string, over: Record<string, unknown> = {}) => ({ user: { id, role: "ADMIN", companyId: "c1", grants: MANAGE, mfaEnabled: true, stepUpAt: Date.now(), ...over } }) as any
const payroll = { user: { id: "amir", role: "ADMIN", companyId: "c1" } }

describe.skipIf(!ADMIN_URL)("managing a salary advance, in Postgres", () => {
    const dbName = `salary_advance_manage_test_${Date.now()}`
    let db: Client
    let Payroll: typeof import("@/lib/services/payroll-run.service")
    let Advances: typeof import("@/lib/services/salary-advance.service")
    let Manage: typeof import("@/lib/services/salary-advance-manage.service")
    /** What the card shows of it now, as its dialogs send it back. */
    const shown = async (id: string): Promise<Shown> => {
        const a = (await card()).find(x => x.id === id)
        return { taken: a?.taken ?? 0, settled: a?.settled?.by ?? null, due: a?.next ? payrollMonthKey(a.next) : "", left: a?.leftMinor ?? 0 }
    }
    /** As a dialog sends it: what the card shows now, with the installments taken given, or all it showed earlier (`seen`). */
    const settle = async (id: string, by: string, taken: number, session = as("amir"), seen?: Shown) =>
        Manage.SalaryAdvanceManageService.settle(id, session, { by, ...(seen ?? { ...await shown(id), taken }) })
    const move = async (id: string, to: string, taken: number, session = as("amir"), seen?: Shown) =>
        Manage.SalaryAdvanceManageService.move(id, session, { to, ...(seen ?? { ...await shown(id), taken }) })
    const refusal = async (p: Promise<unknown>) => {
        try {
            await p
        } catch (e) {
            return e as Error
        }
        throw new Error("Not refused")
    }
    const installments = async (year: number, m: number) => {
        const { register } = await Payroll.PayrollRunService.compute("c1", year, m)
        return register.entries.find(e => e.userId === "ehab")!.lines.filter(l => l.source === "SALARY_ADVANCE").map(l => [l.label, l.amountMinor / 100])
    }
    const approve = async (m: 10 | 11 | 12) => {
        vi.setSystemTime(new Date(DAY_AFTER[m]))
        expect(await Payroll.PayrollRunService.approve("c1", 2026, m, payroll)).toEqual({ runId: expect.any(String) })
    }
    /** An approved one, as approving keeps it, unless said otherwise. */
    const advance = (id: string, amount: number, months: number, first: [number, number], over: Record<string, string | number | null> = {}) => {
        const row: Record<string, string | number | null> = {
            id, companyId: "c1", userId: "ehab", amount, months, firstYear: first[0], firstMonth: first[1], status: "APPROVED",
            salary: 10000, netPay: 10000, otherDebts: 0, consentText: "Agreed", consentLocale: "en", consentedAt: "2026-10-01T08:00:00Z",
            updatedAt: "2026-10-01T08:00:00Z", payMethod: "CASH", decidedAt: "2026-10-02T08:00:00Z", decidedById: "amir", ...over,
        }
        const cols = Object.keys(row)
        const cast: Record<string, string> = { status: "SalaryAdvanceStatus", payMethod: "SalaryAdvancePayMethod", settleBy: "SalaryAdvanceSettleBy" }
        return db.query(
            `INSERT INTO "SalaryAdvance"(${cols.map(c => `"${c}"`).join(", ")}) VALUES (${cols.map((c, i) => cast[c] ? `$${i + 1}::"${cast[c]}"` : `$${i + 1}`).join(", ")})`,
            cols.map(c => row[c]),
        )
    }
    const row = async (id: string) => (await db.query(
        `SELECT "installmentsPaid", "repaidAt", "settleBy"::text AS "settleBy", "settledAt", "settledFrom", "movedYear", "movedMonth" FROM "SalaryAdvance" WHERE id = $1`, [id])).rows[0]
    const told = async (id: string) => (await db.query(`SELECT "userId", type, "messageKey" FROM "Notification" WHERE "relatedId" = $1`, [id])).rows
    const logged = async (id: string) => (await db.query(`SELECT action, "userId", details FROM "AuditLog" WHERE "entityId" = $1 ORDER BY "createdAt"`, [id])).rows
    const card = async () => (await Advances.SalaryAdvanceService.balance("ehab")).advances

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
        await db.query(`INSERT INTO "EmploymentEvent"(id, "userId", type, "effectiveFrom") VALUES ('h1', 'ehab', 'HIRED', '2025-12-31 22:00')`)
        await db.query(`INSERT INTO "SalaryChange"(id, "userId", "monthlyAmount", "effectiveFrom") VALUES ('s1', 'ehab', 10000, '2025-12-31 22:00')`)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        Payroll = await import("@/lib/services/payroll-run.service")
        Advances = await import("@/lib/services/salary-advance.service")
        Manage = await import("@/lib/services/salary-advance-manage.service")
    }, 180_000)

    afterEach(async () => {
        vi.setSystemTime(new Date(DAY_AFTER[10]))
        await db.query(`DELETE FROM "PayrollRun"`)
        await db.query(`DELETE FROM "Debt"`)
        await db.query(`DELETE FROM "SalaryAdvance"`)
        await db.query(`DELETE FROM "Notification"`)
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

    it("gives every built-in Admin role Manage salary advances, at the company's scope, and no other", async () => {
        const { rows } = await db.query(`SELECT r."companyId", r."builtIn", g.scope FROM "RoleGrant" g JOIN "Role" r ON r.id = g."roleId" WHERE g.permission = 'salary_advances.manage' ORDER BY r."companyId"`)
        expect(rows).toEqual([{ companyId: "c1", builtIn: "ADMIN", scope: "COMPANY" }, { companyId: "c2", builtIn: "ADMIN", scope: "COMPANY" }])
    })

    describe("settling early", () => {
        it("received in cash, repays it at once: no payslip takes more, it isn't open, and the card says so", async () => {
            await advance("sa1", 10000.01, 6, [2026, 10], { installmentsPaid: 2 })
            // Just before midnight in UTC: the 28th already in Cairo, the company's calendar.
            vi.setSystemTime(new Date("2026-11-27T23:00:00Z"))
            await settle("sa1", "CASH", 2)
            const after = await row("sa1")
            expect(after).toMatchObject({ installmentsPaid: 6, settleBy: "CASH", settledFrom: 3, movedYear: null })
            expect(after.repaidAt).toEqual(new Date("2026-11-27T23:00:00Z"))
            expect(after.settledAt).toEqual(new Date("2026-11-27T23:00:00Z"))
            expect(await installments(2026, 12)).toEqual([])
            expect(await card()).toEqual([expect.objectContaining({
                id: "sa1", repaid: true, taken: 2, paidMinor: 333332, leftMinor: 0, next: null, moveTo: [],
                settled: { by: "CASH", on: "2026-11-28", amountMinor: 666669 },
            })])
            // Not open: with Only one at a time, another may be asked for.
            expect((await Advances.SalaryAdvanceService.offer("ehab"))?.closed).toBeNull()
        })

        it("by bank transfer, the same, kept as such", async () => {
            await advance("sa1", 600, 3, [2026, 10])
            await settle("sa1", "BANK_TRANSFER", 0)
            expect(await row("sa1")).toMatchObject({ installmentsPaid: 3, settleBy: "BANK_TRANSFER", settledFrom: 1 })
            expect((await card())[0].settled).toMatchObject({ by: "BANK_TRANSFER", amountMinor: 60000 })
        })

        it("by the next payroll: that month takes all that's left in one line, and approving it marks it repaid", async () => {
            await advance("sa1", 10000.01, 6, [2026, 10], { installmentsPaid: 2 })
            await settle("sa1", "PAYROLL", 2)
            expect(await row("sa1")).toMatchObject({ installmentsPaid: 2, repaidAt: null, settleBy: "PAYROLL", settledFrom: 3 })
            expect(await installments(2026, 10)).toEqual([["Salary advance, installments 3 to 6 of 6", 6666.69]])
            expect((await card())[0]).toMatchObject({ repaid: false, next: { year: 2026, month: 10, number: 3, to: 6, amountMinor: 666669 } })
            await approve(10)
            const after = await row("sa1")
            expect(after.installmentsPaid).toBe(6)
            expect(after.repaidAt).toEqual(new Date(DAY_AFTER[10]))
            expect(await installments(2026, 11)).toEqual([])
            expect((await card())[0]).toMatchObject({ repaid: true, taken: 2, settled: { by: "PAYROLL", amountMinor: 666669 } })
        })

        it("tells whoever's it is, without figures, and keeps it in the audit log", async () => {
            await advance("sa1", 10000.01, 6, [2026, 10], { installmentsPaid: 2 })
            await settle("sa1", "CASH", 2)
            expect(await told("sa1")).toEqual([{ userId: "ehab", type: "SALARY_ADVANCE_MANAGED", messageKey: "notice_salary_advance_settled" }])
            expect(await logged("sa1")).toEqual([{
                action: "SETTLE_SALARY_ADVANCE", userId: "amir",
                details: { companyId: "c1", amount: "10000.01", months: 6, fromInstallment: 3, left: "6666.69", settledBy: "CASH" },
            }])
        })

        it("isn't offered again, nor taken from an installment that changed meanwhile", async () => {
            await advance("sa1", 10000.01, 6, [2026, 10], { installmentsPaid: 2 })
            expect((await refusal(settle("sa1", "CASH", 1))).message).toBe("SALARY_ADVANCE_CHANGED")
            await settle("sa1", "PAYROLL", 2)
            expect((await refusal(settle("sa1", "CASH", 2))).message).toBe("SALARY_ADVANCE_CHANGED")
            expect(await row("sa1")).toMatchObject({ settleBy: "PAYROLL", installmentsPaid: 2 })
        })

        it("refuses one settled, moved, or due in another month meanwhile, as its dialog showed it (Codex review on PR 454)", async () => {
            await advance("sa1", 600, 3, [2026, 10])
            // Settled by the next payroll meanwhile: neither is what was shown.
            let seen = await shown("sa1")
            await settle("sa1", "PAYROLL", 0)
            expect((await refusal(move("sa1", "2027-01", 0, as("amir"), seen))).message).toBe("SALARY_ADVANCE_CHANGED")
            expect(await row("sa1")).toMatchObject({ settleBy: "PAYROLL", movedYear: null })
            // Moved meanwhile.
            await db.query(`DELETE FROM "SalaryAdvance"`)
            await advance("sa1", 600, 3, [2026, 10])
            seen = await shown("sa1")
            await move("sa1", "2027-01", 0)
            expect((await refusal(settle("sa1", "CASH", 0, as("amir"), seen))).message).toBe("SALARY_ADVANCE_CHANGED")
            expect((await refusal(move("sa1", "2027-02", 0, as("amir"), seen))).message).toBe("SALARY_ADVANCE_CHANGED")
            expect(await row("sa1")).toMatchObject({ settleBy: null, movedYear: 2027, movedMonth: 1 })
            // October approved meanwhile, taking none of it: its next is due in November now, not October as shown.
            await db.query(`DELETE FROM "SalaryAdvance"`)
            await advance("sa1", 600, 3, [2026, 10])
            seen = await shown("sa1")
            expect(seen.due).toBe("2026-10")
            await db.query(`INSERT INTO "PayrollRun"(id, "companyId", year, month, status, "payrollDay", "updatedAt") VALUES ('oct', 'c1', 2026, 10, 'APPROVED', 1, now())`)
            expect((await refusal(settle("sa1", "PAYROLL", 0, as("amir"), seen))).message).toBe("SALARY_ADVANCE_CHANGED")
            expect(await row("sa1")).toMatchObject({ settleBy: null })
            // Shown again, it's settled.
            await settle("sa1", "PAYROLL", 0)
            expect((await card())[0].next).toMatchObject({ year: 2026, month: 11, number: 1, to: 3 })
        })

        it("counts all that's left of one settled by the next payroll as a month of the other debts asking weighs (Codex review on PR 454)", async () => {
            await advance("sa1", 10000.01, 6, [2026, 10], { installmentsPaid: 2 })
            expect((await Advances.SalaryAdvanceService.offer("ehab"))!.otherDebtsMinor).toBe(166671)
            await settle("sa1", "PAYROLL", 2)
            expect((await Advances.SalaryAdvanceService.offer("ehab"))!.otherDebtsMinor).toBe(666669)
        })

        it("refuses one repaid meanwhile", async () => {
            await advance("sa1", 600, 3, [2026, 10], { installmentsPaid: 3, repaidAt: "2026-11-15T10:00:00Z" })
            // Even sent as though all else were as shown.
            const seen = { taken: 3, settled: null, due: "2026-10", left: 0 }
            expect((await refusal(settle("sa1", "CASH", 3, as("amir"), seen))).message).toBe("SALARY_ADVANCE_CHANGED")
            expect((await refusal(move("sa1", "2027-01", 3, as("amir"), seen))).message).toBe("SALARY_ADVANCE_CHANGED")
        })

        it("by payroll, shows the month approved with it as it took it, and counts that line only on one settled so", async () => {
            const { SalaryAdvanceRepayService } = await import("@/lib/services/salary-advance-repay.service")
            const { prisma } = await import("@/lib/prisma")
            await advance("sa1", 600, 3, [2026, 10])
            const rest = { source: "SALARY_ADVANCE", sourceId: "sa1", label: "Salary advance, installments 1 to 3 of 3" }
            // Not settled by payroll: a line for all that's left isn't its to take.
            await expect(prisma.$transaction(tx => SalaryAdvanceRepayService.count(tx, [{ excluded: false, lines: [rest] }])))
                .rejects.toThrow("SALARY_ADVANCE_INSTALLMENT_CHANGED")
            await settle("sa1", "PAYROLL", 0)
            await approve(10)
            const lines = (await Payroll.PayrollRunService.view("c1", 2026, 10)).register.entries.find(e => e.userId === "ehab")!.lines
                .filter(l => l.source === "SALARY_ADVANCE").map(l => [l.label, l.amountMinor / 100])
            expect(lines).toEqual([["Salary advance, installments 1 to 3 of 3", 600]])
        })

        it("refuses a way that isn't one of the three", async () => {
            await advance("sa1", 600, 3, [2026, 10])
            expect((await refusal(settle("sa1", "CHEQUE", 0))).message).toBe("SALARY_ADVANCE_SETTLE_INVALID")
            expect(await row("sa1")).toMatchObject({ settleBy: null })
        })

        it("waits for a month's approval holding it, then finds it changed", async () => {
            await advance("sa1", 600, 3, [2026, 10])
            await db.query("BEGIN")
            let settling: Promise<unknown> | null = null
            try {
                await db.query(`SELECT 1 FROM "SalaryAdvance" WHERE id = 'sa1' FOR UPDATE`)
                // That approval takes the first meanwhile.
                await db.query(`UPDATE "SalaryAdvance" SET "installmentsPaid" = 1 WHERE id = 'sa1'`)
                settling = refusal(settle("sa1", "CASH", 0))
                await new Promise(resolve => setTimeout(resolve, 500))
            } finally {
                await db.query("COMMIT")
            }
            expect(((await settling) as Error).message).toBe("SALARY_ADVANCE_CHANGED")
            expect(await row("sa1")).toMatchObject({ installmentsPaid: 1, settleBy: null })
        })
    })

    describe("moving the next installment", () => {
        it("takes none until the month it's moved to, then the next, the rest following, and the card says when", async () => {
            await advance("sa1", 600, 3, [2026, 10])
            await move("sa1", "2026-12", 0)
            expect(await row("sa1")).toMatchObject({ movedYear: 2026, movedMonth: 12 })
            expect(await installments(2026, 10)).toEqual([])
            expect(await installments(2026, 11)).toEqual([])
            expect(await installments(2026, 12)).toEqual([["Salary advance, installment 1 of 3", 200]])
            expect((await card())[0].next).toMatchObject({ year: 2026, month: 12, number: 1 })
            await approve(10)
            await approve(11)
            await approve(12)
            expect(await row("sa1")).toMatchObject({ installmentsPaid: 1, repaidAt: null })
            expect(await installments(2027, 1)).toEqual([["Salary advance, installment 2 of 3", 200]])
        })

        it("is undone by moving it back", async () => {
            await advance("sa1", 600, 3, [2026, 10])
            await move("sa1", "2027-01", 0)
            await move("sa1", "2026-10", 0)
            expect(await installments(2026, 10)).toEqual([["Salary advance, installment 1 of 3", 200]])
        })

        it("refuses a month not offered: before its first, approved, the one it's due in, or more than 12 on", async () => {
            await advance("sa1", 600, 3, [2026, 10])
            // October approved, with its first installment: November is next.
            await approve(10)
            vi.setSystemTime(new Date("2026-11-28T08:00:00Z"))
            for (const to of ["2026-09", "2026-10", "2026-11", "2027-11", "2026-13"]) {
                const e = await refusal(move("sa1", to, 1))
                expect(e.message, to).toBe(to === "2026-13" ? "SALARY_ADVANCE_MOVE_INVALID" : "SALARY_ADVANCE_CHANGED")
            }
            await move("sa1", "2027-10", 1)
            expect(await row("sa1")).toMatchObject({ movedYear: 2027, movedMonth: 10 })
        })

        it("refuses where an installment was taken meanwhile", async () => {
            await advance("sa1", 600, 3, [2026, 10], { installmentsPaid: 1 })
            expect((await refusal(move("sa1", "2027-01", 0))).message).toBe("SALARY_ADVANCE_CHANGED")
        })

        it("moves all that's left, settled by the next payroll", async () => {
            await advance("sa1", 600, 3, [2026, 10])
            await settle("sa1", "PAYROLL", 0)
            await move("sa1", "2026-12", 0)
            expect(await installments(2026, 11)).toEqual([])
            expect(await installments(2026, 12)).toEqual([["Salary advance, installments 1 to 3 of 3", 600]])
        })

        it("tells whoever's it is, and keeps it in the audit log", async () => {
            await advance("sa1", 600, 3, [2026, 10])
            await move("sa1", "2027-01", 0)
            expect(await told("sa1")).toEqual([{ userId: "ehab", type: "SALARY_ADVANCE_MANAGED", messageKey: "notice_salary_advance_moved" }])
            expect(await logged("sa1")).toEqual([{
                action: "MOVE_SALARY_ADVANCE_INSTALLMENT", userId: "amir",
                details: { companyId: "c1", amount: "600.00", months: 3, installment: 1, nextInstallment: { from: "2026-10", to: "2027-01" } },
            }])
        })
    })

    describe("who may", () => {
        it("is whoever holds it at the company: never one's own, nor the Super Admin, nor another company's, nor without it", async () => {
            await advance("sa1", 600, 3, [2026, 10])
            const refused = async (session: any) => (await refusal(settle("sa1", "CASH", 0, session))).message
            expect(await refused(as("omar", { grants: encodeGrants({ "salary_advances.approve": "COMPANY" }) }))).toBe("SALARY_ADVANCE_NOT_FOUND")
            expect(await refused(as("ehab", { role: "EMPLOYEE" }))).toBe("SALARY_ADVANCE_NOT_FOUND")
            expect(await refused(as("tarek", { companyId: "c2" }))).toBe("SALARY_ADVANCE_NOT_FOUND")
            expect(await refused(as("root", { role: "SUPER_ADMIN", companyId: null }))).toBe("SALARY_ADVANCE_NOT_FOUND")
            expect((await refusal(move("sa1", "2027-01", 0, as("tarek", { companyId: "c2" })))).message).toBe("SALARY_ADVANCE_NOT_FOUND")
            expect(await row("sa1")).toMatchObject({ settleBy: null, movedYear: null })
        })

        it("manages only an approved one", async () => {
            await advance("waits", 600, 3, [2026, 10], { status: "PENDING", payMethod: null, decidedAt: null, decidedById: null })
            expect((await refusal(settle("waits", "CASH", 0))).message).toBe("SALARY_ADVANCE_NOT_FOUND")
        })

        it("asks for the step-up code", async () => {
            await advance("sa1", 600, 3, [2026, 10])
            const stale = as("amir", { stepUpAt: Date.now() - 2 * 60 * 60 * 1000 })
            expect((await refusal(settle("sa1", "CASH", 0, stale))).message).toMatch(/STEP_UP/)
            expect((await refusal(move("sa1", "2027-01", 0, stale))).message).toMatch(/STEP_UP/)
            expect(await row("sa1")).toMatchObject({ settleBy: null, movedYear: null })
        })
    })

    describe("the table's checks", () => {
        const broken = async (over: Record<string, string | number | null>) => {
            await db.query(`DELETE FROM "SalaryAdvance"`)
            try {
                await advance("bad", 600, 3, [2026, 10], over)
            } catch (e) {
                return (e as Error).message
            }
            return "kept"
        }

        it("settled all at once or not at all, only an approved one, a received one repaid", async () => {
            expect(await broken({ settleBy: "CASH", settledAt: "2026-11-01T08:00:00Z", settledFrom: 1, installmentsPaid: 3, repaidAt: "2026-11-01T08:00:00Z" })).toBe("kept")
            expect(await broken({ settleBy: "PAYROLL", settledAt: "2026-11-01T08:00:00Z", settledFrom: 1 })).toBe("kept")
            expect(await broken({ settleBy: "CASH", settledFrom: 1, installmentsPaid: 3, repaidAt: "2026-11-01T08:00:00Z" })).toMatch(/SalaryAdvance_managing/)
            expect(await broken({ settleBy: "CASH", settledAt: "2026-11-01T08:00:00Z", settledFrom: 1 })).toMatch(/SalaryAdvance_managing/)
            expect(await broken({ settleBy: "PAYROLL", settledAt: "2026-11-01T08:00:00Z" })).toMatch(/SalaryAdvance_managing/)
            expect(await broken({ settleBy: "PAYROLL", settledAt: "2026-11-01T08:00:00Z", settledFrom: 4 })).toMatch(/SalaryAdvance_managing/)
            expect(await broken({ status: "PENDING", payMethod: null, decidedAt: null, decidedById: null, settleBy: "PAYROLL", settledAt: "2026-11-01T08:00:00Z", settledFrom: 1 }))
                .toMatch(/SalaryAdvance_managing/)
        })

        it("moved with a month of 1 to 12, never before its first, both or neither", async () => {
            expect(await broken({ movedYear: 2026, movedMonth: 12 })).toBe("kept")
            expect(await broken({ movedYear: 2026, movedMonth: 13 })).toMatch(/SalaryAdvance_managing/)
            expect(await broken({ movedYear: 2026, movedMonth: 9 })).toMatch(/SalaryAdvance_managing/)
            expect(await broken({ movedYear: 2026 })).toMatch(/SalaryAdvance_managing/)
        })
    })
})

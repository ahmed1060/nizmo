import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { encodeGrants } from "@/lib/permissions/grants"

/**
 * Approving a salary advance (LATER_CHANGES_PLAN.md §7.5, step 3b; DESIGN.md
 * §5.5, Approving a salary advance), against a real Postgres built from the
 * migrations, with made-up people. Company One has Payroll, social insurance
 * at 10%, and the policy's defaults: 2 months' salary at most, 3 months worked
 * first, one at a time, 10% an installment, 25% all debts together, Block.
 * The clock is 10:00 on 28 November 2026 in Cairo.
 *
 * - Ehab: hired 15 January, 10,000.00 a month, 9,000.00 net, so 12 months at
 *   least for 10,000.00.
 * - Amir and Omar: Admins of One, on the built-in Admin role; Omar is an owner.
 * - Hana: an employee of One. Tarek: of Two.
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
 ('omar', 'omar@x', 'p', 'Omar', 'One', 'ADMIN', 2026, 'omar', 'c1'),
 ('tarek', 'tarek@x', 'p', 'Tarek', 'Two', 'ADMIN', 2026, 'tarek', 'c2');
`

const NOW = new Date("2026-11-28T08:00:00Z")
const APPROVE = encodeGrants({ "salary_advances.approve": "COMPANY" })
/** Signed in, with the code entered just now. */
const as = (id: string, over: Record<string, unknown> = {}) => ({ user: { id, role: "EMPLOYEE", companyId: "c1", grants: APPROVE, mfaEnabled: true, stepUpAt: Date.now(), ...over } }) as any

describe.skipIf(!ADMIN_URL)("approving a salary advance, in Postgres", () => {
    const dbName = `salary_advance_approve_test_${Date.now()}`
    let db: Client
    let Advances: typeof import("@/lib/services/salary-advance.service")
    const service = () => Advances.SalaryAdvanceService
    const ask = (userId: string, amount: string, months: string, first: string) => service().ask(userId, { amount, months, first }, "en")
    const approve = (id: string, session: any, months = "12", first = "2026-11", payMethod = "CASH") => service().approve(id, session, { months, first, payMethod })
    const refusal = async (p: Promise<unknown>) => {
        try {
            await p
        } catch (e) {
            return e as any
        }
        throw new Error("Not refused")
    }
    const row = async (id: string) => (await db.query(`SELECT * FROM "SalaryAdvance" WHERE id = $1`, [id])).rows[0]
    const told = async (id: string) => (await db.query(`SELECT "userId", type, "messageKey", "messageParams" FROM "Notification" WHERE "relatedId" = $1 ORDER BY "userId"`, [id])).rows
    const logged = async (id: string) => (await db.query(`SELECT action, "userId", details FROM "AuditLog" WHERE "entityId" = $1 ORDER BY "createdAt"`, [id])).rows

    beforeAll(async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: NOW })
        const admin = new Client({ connectionString: ADMIN_URL })
        await admin.connect()
        await admin.query(`CREATE DATABASE ${dbName}`)
        await admin.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const m of MIGRATIONS) {
            await db.query(sql(m))
            if (m === "20260920000000_team_leader") await db.query(PEOPLE)
        }
        process.env.POSTGRES_PRISMA_URL = url.toString()
        Advances = await import("@/lib/services/salary-advance.service")
        await db.query(`INSERT INTO "EmploymentEvent"(id, "userId", type, "effectiveFrom") VALUES
            ('h1', 'ehab', 'HIRED', '2026-01-14 22:00'), ('h2', 'hana', 'HIRED', '2025-12-31 22:00'), ('h3', 'amir', 'HIRED', '2025-12-31 22:00'), ('h4', 'omar', 'HIRED', '2025-12-31 22:00')`)
        await db.query(`INSERT INTO "SalaryChange"(id, "userId", "monthlyAmount", "effectiveFrom") VALUES
            ('s1', 'ehab', 10000, '2026-01-14 22:00'), ('s2', 'hana', 8000, '2025-12-31 22:00'), ('s3', 'amir', 20000, '2025-12-31 22:00')`)
        await db.query(`INSERT INTO "PayrollDeduction"(id, "companyId", kind, basis, value, "updatedAt") VALUES ('si', 'c1', 'SOCIAL_INSURANCE', 'PERCENT', 10, now())`)
        await db.query(`INSERT INTO "OwnerPeriod"(id, "userId", "startsAt") VALUES ('op', 'omar', '2026-01-01')`)
    }, 180_000)

    afterEach(async () => {
        vi.setSystemTime(NOW)
        await db.query(`DELETE FROM "SalaryAdvance"`)
        await db.query(`DELETE FROM "Notification"`)
        await db.query(`DELETE FROM "AuditLog"`)
        await db.query(`DELETE FROM "PayrollRun"`)
        await db.query(`DELETE FROM "OwnerPeriod" WHERE "userId" = 'ehab'`)
        await db.query(`UPDATE "Company" SET "salaryAdvanceOneOpen" = true, "salaryAdvanceOverLimit" = 'BLOCK' WHERE id = 'c1'`)
    })

    afterAll(async () => {
        vi.useRealTimers()
        await (await import("@/lib/prisma")).prisma.$disconnect()
        await db?.end()
        const admin = new Client({ connectionString: ADMIN_URL })
        await admin.connect()
        await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await admin.end()
    })

    it("gives every built-in Admin role Approve salary advances, at the company's scope, and no other", async () => {
        const { rows } = await db.query(`SELECT r."companyId", r."builtIn", g.scope FROM "RoleGrant" g JOIN "Role" r ON r.id = g."roleId" WHERE g.permission = 'salary_advances.approve' ORDER BY r."companyId"`)
        expect(rows).toEqual([{ companyId: "c1", builtIn: "ADMIN", scope: "COMPANY" }, { companyId: "c2", builtIn: "ADMIN", scope: "COMPANY" }])
    })

    it("tells whoever may approve one when one is asked for, the asker left out, naming no figure", async () => {
        const { id } = await ask("ehab", "10000", "12", "2026-12")
        const notices = await told(id)
        expect(notices.map(n => n.userId)).toEqual(["amir", "omar"])
        expect(notices[0]).toMatchObject({ type: "SALARY_ADVANCE_REQUEST", messageKey: "notice_salary_advance_requested", messageParams: { name: "Ehab One" } })
        // What was asked is kept beside what's approved.
        expect(await row(id)).toMatchObject({ askedMonths: 12, askedFirstYear: 2026, askedFirstMonth: 12, payMethod: null, decidedAt: null })
        // An approver who asks isn't told of their own.
        const own = await ask("amir", "10000", "12", "2026-12")
        expect((await told(own.id)).map(n => n.userId)).toEqual(["omar"])
    })

    it("fills in what was asked for those asked for before it was kept", async () => {
        const { id } = await ask("ehab", "10000", "12", "2026-12")
        await db.query(`UPDATE "SalaryAdvance" SET "askedMonths" = NULL, "askedFirstYear" = NULL, "askedFirstMonth" = NULL WHERE id = $1`, [id])
        const fill = sql(MIGRATIONS.find(m => m.endsWith("_salary_advance_approve"))!).match(/UPDATE "SalaryAdvance" SET "askedMonths"[^;]*;/)![0]
        await db.query(fill)
        expect(await row(id)).toMatchObject({ askedMonths: 12, askedFirstYear: 2026, askedFirstMonth: 12 })
    })

    describe("what may be approved", () => {
        it("is asking's offer for whoever asked, now, with this one left out of their open advances", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            expect(await service().approval(id, as("amir"))).toEqual({
                amountMinor: 1_000_000,
                asked: { months: 12, first: { year: 2026, month: 12 } },
                offer: expect.objectContaining({ closed: null, netMinor: 900_000, otherDebtsMinor: 0, firsts: [{ year: 2026, month: 11 }, { year: 2026, month: 12 }] }),
            })
        })

        it("is none where salary advances aren't theirs now: an owner", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            await db.query(`INSERT INTO "OwnerPeriod"(id, "userId", "startsAt") VALUES ('op2', 'ehab', '2026-11-01')`)
            expect((await service().approval(id, as("amir"))).offer).toBeNull()
        })

        it("is shown to no one who may not decide it: one's own, without the permission, another company's, the Super Admin", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            expect((await refusal(service().approval(id, as("ehab")))).message).toBe("REQUEST_NOT_FOUND")
            expect((await refusal(service().approval(id, as("hana", { grants: "" })))).message).toBe("REQUEST_NOT_FOUND")
            expect((await refusal(service().approval(id, as("tarek", { companyId: "c2" })))).message).toBe("REQUEST_NOT_FOUND")
            expect((await refusal(service().approval(id, as("sa", { role: "SUPER_ADMIN", companyId: null })))).message).toBe("REQUEST_NOT_FOUND")
        })
    })

    describe("approving", () => {
        it("keeps the terms approved, how it's paid, when and by whom, and what was asked", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            await approve(id, as("amir"), "15", "2026-11", "BANK_TRANSFER")
            expect(await row(id)).toMatchObject({
                status: "APPROVED", months: 15, firstYear: 2026, firstMonth: 11, payMethod: "BANK_TRANSFER", decidedById: "amir", rejectionReason: null,
                askedMonths: 12, askedFirstYear: 2026, askedFirstMonth: 12,
            })
            expect((await row(id)).decidedAt.toISOString()).toBe(NOW.toISOString())
        })

        it("tells whoever asked, saying where the terms changed, and logs it with the terms, how it's paid and what was asked", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            await db.query(`DELETE FROM "Notification"`)
            await approve(id, as("amir"), "15", "2026-11", "CASH")
            expect(await told(id)).toEqual([{
                userId: "ehab", type: "SALARY_ADVANCE_RESULT", messageKey: "notice_salary_advance_approved",
                messageParams: { paid: { key: "notice_salary_advance_paid_CASH" }, changed: { key: "notice_salary_advance_changed", params: {} } },
            }])
            const [asked, approved] = await logged(id)
            expect(asked.action).toBe("REQUEST_SALARY_ADVANCE")
            expect(approved).toMatchObject({ action: "APPROVE_SALARY_ADVANCE", userId: "amir" })
            expect(approved.details).toMatchObject({
                companyId: "c1", amount: "10000.00", months: 15, firstInstallment: "2026-11", payMethod: "CASH",
                asked: { months: 12, firstInstallment: "2026-12" }, netPay: "9000.00", otherDebts: "0.00", overInstallment: false, overDebts: false,
            })
        })

        it("says nothing changed where the terms are as asked", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            await db.query(`DELETE FROM "Notification"`)
            await approve(id, as("amir"), "12", "2026-12", "CASH")
            expect((await told(id))[0].messageParams).toEqual({ paid: { key: "notice_salary_advance_paid_CASH" }, changed: "" })
            expect((await logged(id))[1].details.asked).toBeNull()
        })

        it("with Block, refuses fewer months than the limits allow; with Warn, approves them, saying which limit", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            const refused = await refusal(approve(id, as("amir"), "6"))
            expect(refused).toMatchObject({ code: "SALARY_ADVANCE_INVALID", errors: { months: "salary_advance_ask_months_few" } })
            await db.query(`UPDATE "Company" SET "salaryAdvanceOverLimit" = 'WARN' WHERE id = 'c1'`)
            await approve(id, as("amir"), "6")
            expect((await logged(id))[1].details).toMatchObject({ months: 6, overInstallment: true, overDebts: false })
        })

        it("refuses a first installment no longer offered, and none picked for how it's paid", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-11")
            await db.query(`INSERT INTO "PayrollRun"(id, "companyId", month, year, status, "payrollDay", "periodStart", "periodEnd", "updatedAt") VALUES ('r11', 'c1', 11, 2026, 'APPROVED', 1, '2026-11-01', '2026-11-30', now())`)
            expect(await refusal(approve(id, as("amir"), "12", "2026-11"))).toMatchObject({ code: "SALARY_ADVANCE_INVALID", errors: { first: "salary_advance_ask_first_invalid" } })
            expect(await refusal(approve(id, as("amir"), "12", "2026-12", ""))).toMatchObject({ code: "SALARY_ADVANCE_INVALID", errors: { payMethod: "salary_advance_pay_missing" } })
            await approve(id, as("amir"), "12", "2026-12")
            expect((await row(id)).firstMonth).toBe(12)
        })

        it("refuses one that can't be approved now, saying why", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            await db.query(`UPDATE "Company" SET "salaryAdvanceMaxMonths" = 0.5 WHERE id = 'c1'`)
            try {
                expect(await refusal(approve(id, as("amir")))).toMatchObject({ code: "SALARY_ADVANCE_CLOSED", closed: { reason: "AMOUNT_OVER" } })
            } finally {
                await db.query(`UPDATE "Company" SET "salaryAdvanceMaxMonths" = 2 WHERE id = 'c1'`)
            }
            // Asking's own reasons too: the months worked first, counted again from a contract moved later.
            await db.query(`UPDATE "EmploymentEvent" SET "effectiveFrom" = '2026-09-30 22:00' WHERE id = 'h1'`)
            try {
                expect(await refusal(approve(id, as("amir")))).toMatchObject({ code: "SALARY_ADVANCE_CLOSED", closed: { reason: "SERVICE" } })
            } finally {
                await db.query(`UPDATE "EmploymentEvent" SET "effectiveFrom" = '2026-01-14 22:00' WHERE id = 'h1'`)
            }
            await db.query(`INSERT INTO "OwnerPeriod"(id, "userId", "startsAt") VALUES ('op2', 'ehab', '2026-11-01')`)
            expect(await refusal(approve(id, as("amir")))).toMatchObject({ code: "SALARY_ADVANCE_NOT_OFFERED" })
            expect((await row(id)).status).toBe("PENDING")
        })

        it("asks for the step-up code first, and changes nothing until it's entered", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            expect(await refusal(approve(id, as("amir", { stepUpAt: null })))).toMatchObject({ code: "STEP_UP_REQUIRED" })
            expect(await refusal(approve(id, as("amir", { mfaEnabled: false })))).toMatchObject({ code: "MFA_ENROL_REQUIRED" })
            expect((await row(id)).status).toBe("PENDING")
        })

        it("is refused to whoever may not decide it, and once it's no longer waiting", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            expect((await refusal(approve(id, as("ehab")))).message).toBe("REQUEST_NOT_FOUND")
            expect((await refusal(approve(id, as("hana", { grants: "" })))).message).toBe("REQUEST_NOT_FOUND")
            expect((await refusal(approve(id, as("tarek", { companyId: "c2" })))).message).toBe("REQUEST_NOT_FOUND")
            expect((await refusal(approve(id, as("sa", { role: "SUPER_ADMIN", companyId: null })))).message).toBe("REQUEST_NOT_FOUND")
            await service().withdraw(id, "ehab")
            expect((await refusal(approve(id, as("amir")))).message).toBe("REQUEST_ALREADY_DECIDED")
            // Said before anything picked is checked.
            expect((await refusal(approve(id, as("amir"), "6"))).message).toBe("REQUEST_ALREADY_DECIDED")
        })

        it("waits for whoever holds the person's row, then measures what they asked for meanwhile", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            await db.query("BEGIN")
            let approving: Promise<unknown> | null = null
            try {
                await db.query(`SELECT 1 FROM "User" WHERE id = 'ehab' FOR UPDATE`)
                await db.query(`INSERT INTO "SalaryAdvance"(id, "companyId", "userId", amount, months, "firstYear", "firstMonth", salary, "netPay", "otherDebts", "consentText", "consentLocale", "consentedAt", "updatedAt")
                    VALUES ('meanwhile', 'c1', 'ehab', 1000, 2, 2026, 12, 10000, 9000, 0, 'Agreed', 'en', now(), now())`)
                approving = refusal(approve(id, as("amir")))
                await new Promise(resolve => setTimeout(resolve, 500))
            } finally {
                await db.query("COMMIT")
            }
            expect(await approving).toMatchObject({ code: "SALARY_ADVANCE_CLOSED", closed: { reason: "OPEN", status: "PENDING" } })
            expect((await row(id)).status).toBe("PENDING")
        })

        it("is approved once, of an approval and a withdrawal at once", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            const results = await Promise.allSettled([approve(id, as("amir")), service().withdraw(id, "ehab")])
            expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1)
            expect(["APPROVED", "WITHDRAWN"]).toContain((await row(id)).status)
        })
    })

    describe("rejecting", () => {
        it("keeps why, tells whoever asked, and logs it, asking for no code", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            await db.query(`DELETE FROM "Notification"`)
            await service().reject(id, as("amir", { stepUpAt: null }), "  Not this month  ")
            expect(await row(id)).toMatchObject({ status: "REJECTED", rejectionReason: "Not this month", decidedById: "amir", payMethod: null })
            expect(await told(id)).toEqual([{
                userId: "ehab", type: "SALARY_ADVANCE_RESULT", messageKey: "notice_salary_advance_rejected",
                messageParams: { reason: { key: "notice_reason_suffix", params: { reason: "Not this month" } } },
            }])
            expect((await logged(id))[1]).toMatchObject({ action: "REJECT_SALARY_ADVANCE", userId: "amir", details: { reason: "Not this month" } })
        })

        it("refuses a reason over 300 characters, changing nothing", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            expect((await refusal(service().reject(id, as("amir"), "x".repeat(301)))).message).toBe("SALARY_ADVANCE_REASON_TOO_LONG")
            expect((await row(id)).status).toBe("PENDING")
            await service().reject(id, as("amir"), "x".repeat(300))
            expect((await row(id)).rejectionReason).toHaveLength(300)
        })

        it("keeps none where none is given, and is refused once decided", async () => {
            const { id } = await ask("ehab", "10000", "12", "2026-12")
            await service().reject(id, as("amir"), "   ")
            expect((await row(id)).rejectionReason).toBeNull()
            expect((await refusal(service().reject(id, as("amir"), null))).message).toBe("REQUEST_ALREADY_DECIDED")
            expect((await refusal(service().reject(id, as("ehab"), null))).message).toBe("REQUEST_NOT_FOUND")
        })
    })

    it("holds what a decision may be: decided exactly when approved or rejected, paid some way exactly when approved", async () => {
        const { id } = await ask("ehab", "10000", "12", "2026-12")
        await expect(db.query(`UPDATE "SalaryAdvance" SET status = 'APPROVED' WHERE id = $1`, [id])).rejects.toThrow()
        await expect(db.query(`UPDATE "SalaryAdvance" SET status = 'APPROVED', "decidedAt" = now() WHERE id = $1`, [id])).rejects.toThrow()
        await expect(db.query(`UPDATE "SalaryAdvance" SET "payMethod" = 'CASH' WHERE id = $1`, [id])).rejects.toThrow()
        await expect(db.query(`UPDATE "SalaryAdvance" SET "rejectionReason" = 'Why' WHERE id = $1`, [id])).rejects.toThrow()
        await expect(db.query(`UPDATE "SalaryAdvance" SET "decidedAt" = now() WHERE id = $1`, [id])).rejects.toThrow()
        await expect(db.query(`UPDATE "SalaryAdvance" SET status = 'REJECTED' WHERE id = $1`, [id])).rejects.toThrow()
        await expect(db.query(`UPDATE "SalaryAdvance" SET status = 'REJECTED', "decidedAt" = now(), "payMethod" = 'CASH' WHERE id = $1`, [id])).rejects.toThrow()
        await db.query(`UPDATE "SalaryAdvance" SET status = 'REJECTED', "decidedAt" = now() WHERE id = $1`, [id])
    })
})

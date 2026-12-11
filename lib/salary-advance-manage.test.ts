import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { stripComments } from "./strip-comments"
import {
    SETTLE_WAYS, dueInstallment, installmentLabel, installmentOfLabel, moveMonths, balanceOf, settleCheck, monthlyTake,
} from "./salary-advance-repay"
import { buildEntry, type PersonMonth } from "./register"
import { timelineForMonth, type EmploymentEventRow } from "./employment"
import { toMinor } from "./payroll"
import { payslipLineLabel } from "./payslip-line-label"
import { CATALOGUE_VERSION, PERMISSIONS } from "./permissions/catalogue"
import { BUILT_IN_GRANTS } from "./permissions/built-in"
import { noticeTarget } from "./notice-target"
import { en } from "./translations/en"
import { ar } from "./translations/ar"
import type { TranslationKey } from "./translations"

/**
 * Managing a salary advance (LATER_CHANGES_PLAN.md §7.5, step 5a; DESIGN.md
 * §5.5, Managing a salary advance): settling one early, received or by the
 * next payroll, and moving its next installment to a later payroll month;
 * their permission, words and wiring. Against Postgres:
 * lib/salary-advance-manage.db.test.ts. Made-up figures.
 */

const read = (file: string) => readFileSync(file, "utf8")
const code = (file: string) => stripComments(read(file))
const tEn = (k: TranslationKey) => (en as Record<string, string>)[k]
const tAr = (k: TranslationKey) => (ar as Record<string, string>)[k]

/** 10,000.01 over 6 months from November 2026, two taken. */
const advance = { id: "sa1", amountMinor: toMinor(10_000.01), months: 6, taken: 2, first: { year: 2026, month: 11 } }
const month = (year: number, m: number) => ({ year, month: m })

describe("moving the next installment", () => {
    it("takes none before the month it's moved to, then the next not taken, the rest following one a month", () => {
        const moved = { ...advance, moved: month(2027, 2) }
        expect(dueInstallment(moved, month(2027, 1))).toBeNull()
        expect(dueInstallment(moved, month(2027, 2))).toEqual({ advanceId: "sa1", number: 3, of: 6, amountMinor: 166666 })
        expect(dueInstallment({ ...moved, taken: 3 }, month(2027, 3))).toMatchObject({ number: 4 })
        // Not moved, the first month is the one.
        expect(dueInstallment({ ...advance, moved: null }, month(2026, 12))).toMatchObject({ number: 3 })
    })

    it("offers the 12 payroll months from the first it may be taken in, never before its first, without the one it's due in", () => {
        // November approved: from December, to November 2027, December being the one it's due in.
        expect(moveMonths(advance, month(2026, 11))).toEqual([
            month(2027, 1), month(2027, 2), month(2027, 3), month(2027, 4), month(2027, 5), month(2027, 6),
            month(2027, 7), month(2027, 8), month(2027, 9), month(2027, 10), month(2027, 11),
        ])
        // Moved to February: December and January are offered, to move it back.
        const back = moveMonths({ ...advance, moved: month(2027, 2) }, month(2026, 11))
        expect(back.slice(0, 2)).toEqual([month(2026, 12), month(2027, 1)])
        expect(back).not.toContainEqual(month(2027, 2))
        expect(back).toHaveLength(11)
        // Its first month in March: never before it, whatever's approved.
        const later = moveMonths({ ...advance, taken: 0, first: month(2027, 3) }, month(2026, 11))
        expect(later[0]).toEqual(month(2027, 4))
        expect(later[later.length - 1]).toEqual(month(2028, 2))
        // None approved yet: from its first.
        expect(moveMonths(advance, null)[0]).toEqual(month(2026, 12))
    })

    it("offers none once repaid", () => {
        expect(moveMonths({ ...advance, taken: 6 }, month(2027, 4))).toEqual([])
    })
})

describe("settling early", () => {
    it("is received in cash or by bank transfer, or taken by the next payroll, and nothing else", () => {
        expect(SETTLE_WAYS).toEqual(["CASH", "BANK_TRANSFER", "PAYROLL"])
        for (const way of SETTLE_WAYS) expect(settleCheck(way)).toBeNull()
        expect(settleCheck("")).toBe("salary_advance_settle_missing")
        expect(settleCheck("CHEQUE")).toBe("salary_advance_settle_missing")
    })

    it("by the next payroll, takes all that's left in one installment, from the next not taken", () => {
        const rest = { ...advance, rest: true }
        expect(dueInstallment(rest, month(2026, 12))).toEqual({ advanceId: "sa1", number: 3, to: 6, of: 6, amountMinor: toMinor(10_000.01) - 333332 })
        // Moved, the month it's moved to takes it.
        expect(dueInstallment({ ...rest, moved: month(2027, 2) }, month(2027, 1))).toBeNull()
        expect(dueInstallment({ ...rest, moved: month(2027, 2) }, month(2027, 2))).toMatchObject({ number: 3, to: 6 })
        // With only the last left, it's the last installment, as it would be.
        expect(dueInstallment({ ...rest, taken: 5 }, month(2027, 4))).toEqual({ advanceId: "sa1", number: 6, of: 6, amountMinor: 166671 })
    })

    it("by the next payroll, its month takes all that's left, as asking counts it among the other debts (Codex review on PR 454)", () => {
        expect(monthlyTake({ ...advance, rest: true })).toBe(toMinor(10_000.01) - 333332)
        // Not so settled, a month takes its largest installment.
        expect(monthlyTake({ ...advance, rest: false })).toBe(166671)
        expect(monthlyTake({ ...advance, taken: 0, rest: false })).toBe(166671)
    })

    it("is kept on the payslip in English, as installments from and to, and read back from it", () => {
        expect(installmentLabel(3, 6, 6)).toBe("Salary advance, installments 3 to 6 of 6")
        expect(installmentLabel(3, 6)).toBe("Salary advance, installment 3 of 6")
        expect(installmentLabel(6, 6, 6)).toBe("Salary advance, installment 6 of 6")
        expect(installmentOfLabel("Salary advance, installments 3 to 6 of 6")).toEqual({ number: 3, to: 6, of: 6 })
        expect(installmentOfLabel("Salary advance, installments 4 to 3 of 6")).toBeNull()
        expect(installmentOfLabel("Salary advance, installments 3 to 7 of 6")).toBeNull()
        expect(installmentOfLabel("Salary advance, installments 0 to 6 of 6")).toBeNull()
    })

    it("is one line on the payslip for all that's left, under Deductions", () => {
        const HIRED = { type: "HIRED", effectiveFrom: new Date(0) } as EmploymentEventRow
        const person: PersonMonth = {
            userId: "u1", name: "Mona Fahmy", timeline: timelineForMonth([HIRED], 2026, 12, "Africa/Cairo"),
            rates: [{ fromDay: 1, monthlyMinor: toMinor(10_000) }], adjustments: [],
            advanceInstallments: [{ advanceId: "sa1", number: 3, to: 6, of: 6, amountMinor: 666669 }],
        }
        const lines = buildEntry(person).lines
        expect(lines.map(l => [l.source, l.label, l.amountMinor / 100, l.sourceId ?? null, l.kind])).toEqual([
            ["SALARY", "Salary", 10_000, null, "EARNING"],
            ["SALARY_ADVANCE", "Salary advance, installments 3 to 6 of 6", 6_666.69, "sa1", "DEDUCTION"],
        ])
    })

    it("is said in the payslip's language and digits", () => {
        const line = { label: "Salary advance, installments 3 to 6 of 6", source: "SALARY_ADVANCE", sourceId: "sa1" }
        expect(payslipLineLabel(line, tEn, "en")).toBe("Salary advance, installments 3 to 6 of 6")
        expect(payslipLineLabel(line, tAr, "ar")).toBe("سلفة راتب، الأقساط من ٣ إلى ٦ من ٦")
    })
})

describe("the profile's card", () => {
    const card = { ...advance, approvedOn: "2026-10-02" }

    it("offers the months the next installment may be moved to, and is due in the month it's moved to", () => {
        const b = balanceOf({ ...card, moved: month(2027, 2) }, month(2026, 11))
        expect(b.next).toEqual({ year: 2027, month: 2, number: 3, amountMinor: 166666 })
        expect(b.moveTo[0]).toEqual(month(2026, 12))
        expect(b.settled).toBeNull()
    })

    it("received early: repaid, what payslips took before it, and what was left and how", () => {
        const b = balanceOf({ ...card, taken: 6, settled: { by: "CASH", on: "2026-11-28", from: 3 } }, month(2026, 11))
        expect(b).toMatchObject({ repaid: true, taken: 2, paidMinor: 333332, leftMinor: 0, next: null, moveTo: [] })
        expect(b.settled).toEqual({ by: "CASH", on: "2026-11-28", amountMinor: toMinor(10_000.01) - 333332 })
    })

    it("by the next payroll: being paid back, all that's left its next installment, still to be moved", () => {
        const b = balanceOf({ ...card, settled: { by: "PAYROLL", on: "2026-11-28", from: 3 } }, month(2026, 11))
        expect(b).toMatchObject({ repaid: false, taken: 2, paidMinor: 333332, leftMinor: toMinor(10_000.01) - 333332 })
        expect(b.next).toEqual({ year: 2026, month: 12, number: 3, to: 6, amountMinor: toMinor(10_000.01) - 333332 })
        expect(b.moveTo).toHaveLength(11)
        // Taken by that payroll, repaid: the same as received, by payroll.
        const taken = balanceOf({ ...card, taken: 6, settled: { by: "PAYROLL", on: "2026-11-28", from: 3 } }, month(2026, 12))
        expect(taken).toMatchObject({ repaid: true, taken: 2, paidMinor: 333332, next: null })
        expect(taken.settled).toEqual({ by: "PAYROLL", on: "2026-11-28", amountMinor: toMinor(10_000.01) - 333332 })
    })
})

describe("the permission", () => {
    it("is Manage salary advances, code 98, for the company, high-risk as it moves money, never on one's own", () => {
        expect(PERMISSIONS["salary_advances.manage"]).toEqual({ code: 98, module: "PAYROLL", scopes: ["COMPANY"], highRisk: PERMISSIONS["salary_advances.approve"].highRisk, notOnOwn: true })
        // 20 since tasks.rate and obligations.rate (LATER_CHANGES_PLAN.md §7.6), 21 since the expenses' three (§7.25),
        // 22 since obligations.move (§7.33), 23 since obligations.extend (§7.34, 34a-1), 24 since tasks.extend (34a-2),
        // 28 since Record and Approve client expenses (§7.46).
        expect(CATALOGUE_VERSION).toBe(31)
        expect(tEn("perm_salary_advances_manage" as TranslationKey)).toBe("Manage salary advances")
        expect(tAr("perm_salary_advances_manage" as TranslationKey)).toBe("إدارة سُلف الراتب")
    })

    it("is the built-in Admin role's, and never a Team Leader's or an Employee's", () => {
        expect((BUILT_IN_GRANTS.ADMIN as Record<string, string>)["salary_advances.manage"]).toBe("COMPANY")
        expect((BUILT_IN_GRANTS.TEAM_LEADER as Record<string, string>)["salary_advances.manage"]).toBeUndefined()
        expect((BUILT_IN_GRANTS.EMPLOYEE as Record<string, string>)["salary_advances.manage"]).toBeUndefined()
    })

    it("is given by its migration to the Admin roles already there, who reload their grants once", () => {
        const sql = read("prisma/migrations/20270205000000_salary_advance_manage/migration.sql")
        expect(sql).toContain("('ADMIN', 'salary_advances.manage', 'COMPANY')")
        expect(sql).toContain(`UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now() WHERE "builtIn" = 'ADMIN';`)
    })
})

describe("telling whoever's it is", () => {
    it("opens their profile", () => {
        expect(noticeTarget({ id: "n1", type: "SALARY_ADVANCE_MANAGED", relatedId: "sa1", userId: "ehab" })).toBe("/dashboard/employees/ehab")
        // A decision still opens the Requests page.
        expect(noticeTarget({ id: "n2", type: "SALARY_ADVANCE_RESULT", relatedId: "sa1", userId: "ehab" })).toBe("/dashboard/requests?kind=salaryAdvance&highlight=sa1")
    })

    it("says what was done, without figures, in both languages", () => {
        expect(tEn("notice_salary_advance_settled" as TranslationKey)).toBe("Your salary advance was settled early. The details are on your profile.")
        expect(tEn("notice_salary_advance_moved" as TranslationKey)).toBe("The next installment of your salary advance was moved. The details are on your profile.")
        expect(tAr("notice_salary_advance_settled" as TranslationKey)).toBe("سُدِّدت سلفة راتبك مبكرًا. التفاصيل في ملفك الشخصي.")
        expect(tAr("notice_salary_advance_moved" as TranslationKey)).toBe("نُقل القسط التالي من سلفة راتبك. التفاصيل في ملفك الشخصي.")
    })
})

describe("the words", () => {
    const keys = [
        "salary_advance_settle_button", "salary_advance_move_button", "salary_advance_settle_title", "salary_advance_settle_left", "salary_advance_settle_left_one",
        "salary_advance_settle_label", "salary_advance_settle_CASH", "salary_advance_settle_BANK_TRANSFER", "salary_advance_settle_PAYROLL", "salary_advance_settle_payroll_hint",
        "salary_advance_settle_missing", "salary_advance_settled_ok", "salary_advance_move_title", "salary_advance_move_intro", "salary_advance_move_intro_rest",
        "salary_advance_move_label", "salary_advance_move_hint", "salary_advance_move_submit", "salary_advance_moved_ok", "salary_advance_changed_meanwhile",
        "salary_advance_settled", "salary_advance_settled_CASH", "salary_advance_settled_BANK_TRANSFER", "salary_advance_settled_PAYROLL", "salary_advance_next_rest_value",
        "payslip_line_salary_advance_rest",
    ] as TranslationKey[]

    it("are in both languages, in sentence case, with the Arabic asking no one in the masculine", () => {
        for (const k of keys) {
            expect(tEn(k), k).toBeTruthy()
            expect(tAr(k), k).toBeTruthy()
            expect(tAr(k), k).not.toMatch(/اختر|ابحث|حاول/)
        }
    })

    it("say what's left, how it's paid back, and when the next is due", () => {
        expect(tEn("salary_advance_settle_left" as TranslationKey)).toBe("{amount} EGP is left: installments {n} to {to} of {m}.")
        expect(tEn("salary_advance_settle_left_one" as TranslationKey)).toBe("{amount} EGP is left: installment {n} of {m}.")
        expect([tEn("salary_advance_settle_CASH" as TranslationKey), tEn("salary_advance_settle_BANK_TRANSFER" as TranslationKey), tEn("salary_advance_settle_PAYROLL" as TranslationKey)])
            .toEqual(["Received in cash", "Received by bank transfer", "Taken by the next payroll"])
        expect(tEn("salary_advance_settle_payroll_hint" as TranslationKey)).toBe("{month} payroll takes all that's left, in one line.")
        expect(tEn("salary_advance_settle_missing" as TranslationKey)).toBe("Pick how it's paid back.")
        expect(tEn("salary_advance_move_intro" as TranslationKey)).toBe("Installment {n} of {m}, {amount} EGP, is due in {month} payroll.")
        expect(tEn("salary_advance_move_intro_rest" as TranslationKey)).toBe("All that's left, {amount} EGP, is due in {month} payroll.")
        expect(tEn("salary_advance_move_hint" as TranslationKey)).toBe("The installments after it follow, one a month.")
        expect(tEn("salary_advance_changed_meanwhile" as TranslationKey)).toBe("This salary advance changed meanwhile.")
        expect(tEn("salary_advance_settled_CASH" as TranslationKey)).toBe("{amount} EGP, received in cash on {day}")
        expect(tEn("salary_advance_settled_PAYROLL" as TranslationKey)).toBe("{amount} EGP, taken by one payroll")
        expect(tEn("salary_advance_next_rest_value" as TranslationKey)).toBe("{amount} EGP, all that's left, {month} payroll")
        expect(tEn("payslip_line_salary_advance_rest" as TranslationKey)).toBe("Salary advance, installments {n} to {to} of {m}")
        expect(tAr("payslip_line_salary_advance_rest" as TranslationKey)).toBe("سلفة راتب، الأقساط من {n} إلى {to} من {m}")
    })

    it("name what the audit log keeps", () => {
        expect(tEn("audit_action_SETTLE_SALARY_ADVANCE" as TranslationKey)).toBe("Settled a salary advance early")
        expect(tEn("audit_action_MOVE_SALARY_ADVANCE_INSTALLMENT" as TranslationKey)).toBe("Moved a salary advance's next installment")
        expect(tAr("audit_action_SETTLE_SALARY_ADVANCE" as TranslationKey)).toBe("تم السداد المبكر لسلفة راتب")
        expect(tAr("audit_action_MOVE_SALARY_ADVANCE_INSTALLMENT" as TranslationKey)).toBe("تم نقل القسط التالي من سلفة راتب")
        expect([tEn("audit_field_left" as TranslationKey), tEn("audit_field_fromInstallment" as TranslationKey), tEn("audit_field_settledBy" as TranslationKey), tEn("audit_field_installment" as TranslationKey), tEn("audit_field_nextInstallment" as TranslationKey)])
            .toEqual(["Left", "From installment", "Paid back by", "Installment", "Next installment's payroll month"])
        expect(tEn("audit_value_PAYROLL" as TranslationKey)).toBe("Payroll")
    })
})

describe("the wiring", () => {
    const service = () => code("lib/services/salary-advance-manage.service.ts")
    const cardFile = () => code("components/profile/SalaryAdvancesCard.tsx")
    const balanceRoute = () => code("app/api/users/[id]/salary-advances/route.ts")

    it("asks for the step-up code before the transaction, after finding it's theirs to manage", () => {
        for (const name of ["settle", "move"]) {
            const body = service().slice(service().indexOf(`static async ${name}(`))
            const step = body.indexOf('await assertStepUp(session, "salary_advances.manage")')
            expect(step, name).toBeGreaterThan(body.indexOf("await this.manager("))
            expect(step, name).toBeLessThan(body.indexOf("prisma.$transaction"))
        }
    })

    it("holds the person first, as an update of their row does, then the salary advance, as ending a contract does (Codex review on PR 455)", () => {
        const hold = service().slice(service().indexOf("private static async hold("))
        const person = hold.indexOf('await tx.$executeRaw`SELECT 1 FROM "User" WHERE id = ${userId} FOR NO KEY UPDATE`')
        expect(person).toBeGreaterThan(0)
        expect(person).toBeLessThan(hold.indexOf("${SELECT} WHERE id = ${id} FOR UPDATE"))
        for (const name of ["settle", "move"]) {
            expect(service().slice(service().indexOf(`static async ${name}(`)), name).toContain("await this.hold(tx, id, r.companyId, r.userId, input)")
        }
    })

    it("manages none for the Super Admin, none of one's own, and only an approved one of the company's", () => {
        expect(service()).toContain('if (!r || r.status !== "APPROVED" || session.user.role === "SUPER_ADMIN" || !can(session.user, "salary_advances.manage", { companyId: r.companyId, userId: r.userId })) {')
    })

    it("tells the card whether its viewer may manage, where the company has Payroll", () => {
        expect(balanceRoute()).toContain('const manage = session.user.role !== "SUPER_ADMIN" && session.user.id !== userId && can(session.user, "salary_advances.manage", { companyId: person.companyId, userId: person.id })')
        expect(cardFile()).toContain("{manage && !a.repaid && (")
    })

    it("manages only where the company has Payroll", () => {
        for (const route of ["settle", "move"]) {
            expect(code(`app/api/salary-advances/[id]/${route}/route.ts`), route).toContain('if (!sessionHasModule(session, "PAYROLL")) return ApiResponse.forbidden()')
        }
    })

    it("opens either dialog only while something's due, and sends back what it showed (Codex review on PR 454)", () => {
        // Settle early, while one isn't repaid: owed since their contract ended, it's still received (§7.5, step 5b).
        expect(cardFile()).toContain("{open === 'settle' && !a.repaid && <SettleDialog ")
        expect(cardFile()).toContain("{open === 'move' && a.next && <MoveDialog ")
        // And what's left, which a later final settlement may take more of (Codex review on PR 455).
        expect(cardFile()).toContain("body: JSON.stringify({ ...body, taken: advance.taken, settled: advance.settled?.by ?? null, due: advance.next ? payrollMonthKey(advance.next) : '', left: advance.leftMinor }),")
        for (const route of ["settle", "move"]) {
            const file = code(`app/api/salary-advances/[id]/${route}/route.ts`)
            expect(file, route).toContain('const due = typeof body.due === "string" && body.due.length <= 7 ? body.due : ""')
            expect(file, route).toContain('const settled = typeof body.settled === "string" && body.settled.length <= 20 ? body.settled : null')
            expect(file, route).toContain('const left = typeof body.left === "number" && Number.isSafeInteger(body.left) ? body.left : -1')
            expect(file, route).toContain("taken, due, settled, left })")
        }
    })

    it("sends each to its own route", () => {
        expect(cardFile()).toContain("`/api/salary-advances/${encodeURIComponent(advance.id)}/settle`")
        expect(cardFile()).toContain("`/api/salary-advances/${encodeURIComponent(advance.id)}/move`")
        expect(code("app/api/salary-advances/[id]/settle/route.ts")).toContain("await SalaryAdvanceManageService.settle(")
        expect(code("app/api/salary-advances/[id]/move/route.ts")).toContain("await SalaryAdvanceManageService.move(")
    })
})

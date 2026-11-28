import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { stripComments } from "./strip-comments"
import { ar } from "./translations/ar"
import { en } from "./translations/en"
import { PAY_METHODS, approvalCheck, unapprovable, type AdvanceOffer } from "./salary-advance"
import { approvalClosedText } from "./salary-advance-words"
import { CATALOGUE_VERSION, PERMISSIONS } from "./permissions/catalogue"
import { BUILT_IN_GRANTS } from "./permissions/built-in"
import { withGrants } from "./permissions/test-actors"
import { salaryAdvanceRow, salaryAdvanceWhere, type Viewer } from "./requests/feed"
import { noticeTarget } from "./notice-target"

/**
 * Approving a salary advance (LATER_CHANGES_PLAN.md §7.5, step 3b; DESIGN.md
 * §5.5, Approving a salary advance): the approver's rules, its permission,
 * which advances To review lists and who may decide them, where its
 * notifications open, and the page's wiring. Approving and rejecting against
 * Postgres: lib/salary-advance-approve.db.test.ts. Made-up people.
 */

const read = (file: string) => readFileSync(file, "utf8")
const code = (file: string) => stripComments(read(file))
const enT = (key: string) => en[key as keyof typeof en] ?? key
const arT = (key: string) => ar[key as keyof typeof ar] ?? key

/** Ehab's, as lib/salary-advance.db.test.ts measures him: 10,000.00 a month, 9,000.00 net, Block. */
const offer: AdvanceOffer = {
    closed: null, salaryMinor: 1_000_000, netMinor: 900_000, otherDebtsMinor: 0, maxAmountMinor: 2_000_000, maxMonths: 2,
    installmentPercent: 10, debtsPercent: 25, overLimit: "BLOCK", firsts: [{ year: 2026, month: 11 }, { year: 2026, month: 12 }], approved: null,
}

describe("what may be approved", () => {
    // 10,000.00 over 6 months is 1,666.70 at most an installment, within 900.00? No: 10% of 9,000.00 is 900.00, so 12 months at least.
    const draft = (over: Partial<{ months: string; first: string; payMethod: string }> = {}) => ({ months: "12", first: "2026-11", payMethod: "CASH", ...over })

    it("takes the months and the first installment by asking's own rules, and how it's paid", () => {
        expect(approvalCheck(draft(), 1_000_000, offer)).toEqual({ errors: {}, months: 12, over: { installment: false, debts: false } })
        expect(approvalCheck(draft({ payMethod: "BANK_TRANSFER", first: "2026-12", months: "24" }), 1_000_000, offer).errors).toEqual({})
        expect(PAY_METHODS).toEqual(["CASH", "BANK_TRANSFER"])
    })

    it("with Block, refuses fewer months than the limits allow; with Warn, says which limit it's over", () => {
        expect(approvalCheck(draft({ months: "6" }), 1_000_000, offer).errors).toEqual({ months: "salary_advance_ask_months_few" })
        const warn = approvalCheck(draft({ months: "6" }), 1_000_000, { ...offer, overLimit: "WARN" })
        expect(warn.errors).toEqual({})
        expect(warn.over).toEqual({ installment: true, debts: false })
    })

    it("refuses months that aren't 1 to 24, a first installment not offered, and none picked for how it's paid", () => {
        expect(approvalCheck(draft({ months: "25" }), 1_000_000, offer).errors).toEqual({ months: "salary_advance_ask_months_invalid" })
        expect(approvalCheck(draft({ first: "2026-10" }), 1_000_000, offer).errors).toEqual({ first: "salary_advance_ask_first_invalid" })
        expect(approvalCheck(draft({ payMethod: "" }), 1_000_000, offer).errors).toEqual({ payMethod: "salary_advance_pay_missing" })
        expect(approvalCheck(draft({ payMethod: "CHEQUE" }), 1_000_000, offer).errors).toEqual({ payMethod: "salary_advance_pay_missing" })
    })

    it("can't be approved, whatever the months, for more than may be asked for now, or, with Block, more than 24 months pay back", () => {
        expect(unapprovable(1_000_000, offer)).toBeNull()
        expect(unapprovable(2_000_001, offer)).toBe("AMOUNT_OVER")
        // 24 installments of 900.00 is 21,600.00: more needs a higher limit, or Warn.
        const wider = { ...offer, maxAmountMinor: 5_000_000 }
        expect(unapprovable(2_160_000, wider)).toBeNull()
        expect(unapprovable(2_160_001, wider)).toBe("AMOUNT_UNPAYABLE")
        expect(unapprovable(2_160_001, { ...wider, overLimit: "WARN" })).toBeNull()
    })

    it("says why it can't be approved, of them, in either language", () => {
        expect(approvalClosedText(enT as never, "en", { reason: "NO_SALARY" }, offer)).toBe("A salary advance is measured against their monthly salary, which isn't set now, so it can't be approved. It can still be rejected.")
        expect(approvalClosedText(enT as never, "en", { reason: "AMOUNT_OVER" }, offer)).toBe("It's now more than the most that may be asked for: up to 20,000.00 EGP, 2 months' salary. It can still be rejected.")
        expect(approvalClosedText(enT as never, "en", { reason: "OPEN", status: "APPROVED" }, offer)).toBe("Only one salary advance can be open at a time, and another of theirs is being paid back. It can still be rejected.")
        expect(approvalClosedText(enT as never, "en", { reason: "NOT_OFFERED" }, null)).toBe("Salary advances aren't theirs now: an owner, or in a company without Payroll. It can still be rejected.")
        expect(approvalClosedText(arT as never, "ar", { reason: "AMOUNT_OVER" }, offer)).toContain("٢٠٬٠٠٠٫٠٠")
        expect(approvalClosedText(arT as never, "ar", { reason: "DEBTS", percent: 25 }, offer)).toContain("٢٥٪")
    })
})

describe("its permission", () => {
    it("is Approve salary advances: in Payroll, at the company's scope, high-risk as it lends money, never on one's own", () => {
        const p = PERMISSIONS["salary_advances.approve"] as unknown as { code: number; module: string; scopes: string[]; highRisk?: string; notOnOwn?: true }
        expect(p).toMatchObject({ code: 97, module: "PAYROLL", scopes: ["COMPANY"], notOnOwn: true })
        expect(p.highRisk).toBeTruthy()
        expect(CATALOGUE_VERSION).toBeGreaterThanOrEqual(18)
        expect(en.perm_salary_advances_approve).toBe("Approve salary advances")
        expect(ar.perm_salary_advances_approve).toBe("اعتماد سُلف الراتب")
    })

    it("is the built-in Admin role's, and no other built-in role's", () => {
        expect((BUILT_IN_GRANTS.ADMIN as Record<string, string>)["salary_advances.approve"]).toBe("COMPANY")
        expect((BUILT_IN_GRANTS.TEAM_LEADER as Record<string, string>)["salary_advances.approve"]).toBeUndefined()
        expect((BUILT_IN_GRANTS.EMPLOYEE as Record<string, string>)["salary_advances.approve"]).toBeUndefined()
    })

    it("is given to the built-in Admin roles already there by a migration that only adds", () => {
        const sql = read("prisma/migrations/20270203000000_salary_advance_approve/migration.sql")
        expect(sql).toMatch(/\('ADMIN', 'salary_advances\.approve', 'COMPANY'\)/)
        expect(sql).toContain(`UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now() WHERE "builtIn" = 'ADMIN';`)
        expect(sql).not.toMatch(/\bDROP\b|\bRENAME\b|SET NOT NULL/)
    })
})

describe("which salary advances To review lists", () => {
    const person = (over: Record<string, unknown> = {}): Viewer => withGrants({ id: "amir", role: "ADMIN", companyId: "c1", ...over }) as Viewer
    const q = { tab: "review" as const, show: "waiting" as const, search: "", personId: "", companyId: null }

    it("is the company's, waiting or decided, never one's own, for whoever may approve them", () => {
        expect(salaryAdvanceWhere(person(), q)).toEqual({ companyId: "c1", userId: { not: "amir" }, status: "PENDING" })
        expect(salaryAdvanceWhere(person(), { ...q, show: "done" })).toEqual({ companyId: "c1", userId: { not: "amir" }, status: { in: ["APPROVED", "REJECTED"] } })
        expect(salaryAdvanceWhere(person(), { ...q, personId: "ehab" })).toMatchObject({ userId: "ehab" })
    })

    it("is none for whoever may not approve them, and none for the Super Admin, who decides none", () => {
        expect(salaryAdvanceWhere(person({ id: "ehab", role: "EMPLOYEE" }), q)).toBeNull()
        expect(salaryAdvanceWhere(person({ id: "sa", role: "SUPER_ADMIN", companyId: null }), { ...q, companyId: "c1" })).toBeNull()
    })

    const row = (status: string, over: Record<string, unknown> = {}, viewer = person()) => salaryAdvanceRow(viewer, {
        id: "sa1", userId: "ehab", amount: "10000.00", months: 12, firstYear: 2026, firstMonth: 12, status, overInstallment: false, overDebts: false,
        askedMonths: 6, askedFirstYear: 2026, askedFirstMonth: 11, payMethod: status === "APPROVED" ? "CASH" : null,
        decidedAt: status === "PENDING" ? null : new Date("2026-11-29T09:00:00Z"), rejectionReason: status === "REJECTED" ? "Not this month" : null,
        consentedAt: new Date("2026-11-28T08:00:00Z"), withdrawnAt: null,
        // Changed since it was decided, as paying it back will.
        createdAt: new Date("2026-11-28T08:00:00Z"), updatedAt: new Date("2026-11-30T10:00:00Z"), user: { firstName: "Ehab", lastName: "One" },
        ...over,
    })

    it("may be decided by whoever may approve it while it waits, not once decided, and never their own", () => {
        expect(row("PENDING")).toMatchObject({ mayDecide: true, mayWithdraw: false })
        expect(row("APPROVED").mayDecide).toBe(false)
        expect(row("PENDING", { userId: "amir" }).mayDecide).toBe(false)
        expect(row("PENDING", {}, person({ id: "mona", role: "EMPLOYEE" })).mayDecide).toBe(false)
    })

    it("says how it's paid, what was asked where it changed, why it was rejected, and when it was decided", () => {
        expect(row("APPROVED")).toMatchObject({
            finished: "2026-11-29T09:00:00.000Z",
            salaryAdvance: { months: 12, first: { year: 2026, month: 12 }, payMethod: "CASH", asked: { months: 6, first: { year: 2026, month: 11 } }, rejectionReason: null },
        })
        expect(row("APPROVED", { askedMonths: 12, askedFirstMonth: 12 }).salaryAdvance!.asked).toBeNull()
        expect(row("REJECTED").salaryAdvance).toMatchObject({ payMethod: null, rejectionReason: "Not this month" })
        // One asked for before what was asked was kept: as it is.
        expect(row("PENDING", { askedMonths: null, askedFirstYear: null, askedFirstMonth: null }).salaryAdvance!.asked).toBeNull()
    })
})

describe("its notifications", () => {
    it("open it on the Requests page, picked out", () => {
        expect(noticeTarget({ id: "n1", type: "SALARY_ADVANCE_REQUEST", relatedId: "sa1", userId: "amir" })).toBe("/dashboard/requests?kind=salaryAdvance&highlight=sa1")
        expect(noticeTarget({ id: "n2", type: "SALARY_ADVANCE_RESULT", relatedId: "sa1", userId: "ehab" })).toBe("/dashboard/requests?kind=salaryAdvance&highlight=sa1")
    })

    // Codex's review on PR 452: a decision opened on Waiting, where it isn't.
    it("open it on its tab, Mine or To review, and on Waiting or Done by its status", () => {
        const page = code("app/(dashboard)/dashboard/requests/page.tsx")
        const lookup = page.slice(page.indexOf("if (searchParams.highlight && (!tab || !show)) {"), page.indexOf("if (picked) {"))
        expect(lookup).toContain("?? await prisma.salaryAdvance.findUnique({ where: { id: searchParams.highlight }, select: { userId: true, status: true } })")
    })

    it("name no amount or month, as they're read later in either language", () => {
        for (const key of ["notice_salary_advance_requested", "notice_salary_advance_approved", "notice_salary_advance_rejected"] as const) {
            expect(en[key], key).not.toMatch(/\{(amount|months|month)\}/)
            expect(ar[key], key).not.toMatch(/\{(amount|months|month)\}/)
        }
        expect(en.notice_salary_advance_approved).toBe("Your salary advance was approved, to be paid {paid}. Its installments are on the Requests page.{changed}")
        expect(en.notice_salary_advance_paid_CASH).toBe("in cash")
        expect(en.notice_salary_advance_paid_BANK_TRANSFER).toBe("by bank transfer")
    })
})

describe("approving and rejecting, on the Requests page", () => {
    const client = () => code("app/(dashboard)/dashboard/requests/RequestsClient.tsx")
    const dialog = () => code("app/(dashboard)/dashboard/requests/SalaryAdvanceDialog.tsx")

    it("offers Approve and Reject on a waiting one, for whoever may decide it", () => {
        const source = client()
        expect(source).toContain("if (r.kind === 'salaryAdvance') return r.mayDecide && <>")
        expect(source).toContain("onClick={() => { setViewing(null); setApprovingAdvance(r) }}")
        expect(source).toContain("<ApproveSalaryAdvance request={approvingAdvance} onClose={() => setApprovingAdvance(null)} onDecided={() => { setApprovingAdvance(null); refreshed() }} />")
        expect(source).toContain("if (r.salaryAdvance) return t('requests_salary_advance_reject_question')")
    })

    it("reads what may be approved from the server, checks it by the server's own rules, and sends how it's paid", () => {
        const source = dialog()
        expect(source).toContain("useSWR(`/api/salary-advances/${request.id}`, fetcher)")
        expect(source).toContain("const check = approvalCheck({ months, first, payMethod }, approval.amountMinor, offer)")
        expect(source).toContain("body: JSON.stringify({ decision: 'APPROVE', months, first, payMethod })")
    })

    it("says why it can't be approved in place of the form, with Close alone", () => {
        const source = dialog()
        expect(source).toContain("const closed = !offer ? { reason: 'NOT_OFFERED' as const } : offer.closed ?? (unapprovable(approval.amountMinor, offer) ? { reason: unapprovable(approval.amountMinor, offer)! } : null)")
        expect(source).toContain("if (closed) return (")
    })

    it("rejects at the same route, with a reason if there is one, up to the 300 characters it keeps", () => {
        const source = code("app/(dashboard)/dashboard/requests/AttendanceDialogs.tsx")
        expect(source).toContain("body: JSON.stringify({ decision: 'REJECT', reason })")
        const decide = source.slice(source.indexOf("export async function decideRequest("))
        const branch = decide.slice(decide.indexOf("if (request.kind === 'salaryAdvance') {"))
        expect(branch.slice(0, branch.indexOf("return res.ok"))).toMatch(/^if \(request\.kind === 'salaryAdvance'\) \{\s+const res = await fetch\(`\/api\/salary-advances\/\$\{request\.id\}`, \{\s+method: 'PATCH',/)
        expect(source).toContain("const ADVANCE_REASON_MAX = 300")
        expect(source).toContain("const max = request.kind === 'salaryAdvance' ? ADVANCE_REASON_MAX : REASON_MAX")
        expect(source).toContain("onChange={e => { setReason(e.target.value); setMissing(false) }} maxLength={max} />")
    })

    it("fills in the months as asked, in the page's digits", () => {
        expect(dialog()).toContain("const months = typed ?? num(asked.months)")
    })

    it("keeps the name apart in its sentences, so a name in the other script doesn't move them", () => {
        expect(dialog()).toContain("t('salary_advance_approve_intro').replace('{name}', `\\u2068${named(locale, request.who)}\\u2069`)")
        expect(client()).toContain("t('requests_salary_advance_reject_question').replace('{name}', isolated(named(locale, r.who))!)")
    })

    it("is answered by its route: what may be approved, and the decision", () => {
        const route = code("app/api/salary-advances/[id]/route.ts")
        expect(route).toContain("return ApiResponse.success(await SalaryAdvanceService.approval(id, session))")
        expect(route).toContain("await SalaryAdvanceService.approve(id, session, { months: text(body.months), first: text(body.first), payMethod: text(body.payMethod) })")
        expect(route).toContain("await SalaryAdvanceService.reject(id, session, typeof body.reason === \"string\" ? body.reason : null)")
    })

    it("asks for the step-up code when approving, once the permission is checked, and before anything changes", () => {
        const service = code("lib/services/salary-advance.service.ts")
        const approve = service.slice(service.indexOf("static async approve("), service.indexOf("static async reject("))
        expect(approve.indexOf("this.decider(")).toBeGreaterThan(-1)
        expect(approve.indexOf("this.decider(")).toBeLessThan(approve.indexOf(`await assertStepUp(session, "salary_advances.approve")`))
        expect(approve.indexOf(`await assertStepUp(session, "salary_advances.approve")`)).toBeLessThan(approve.indexOf("prisma.$transaction"))
        const reject = service.slice(service.indexOf("static async reject("))
        expect(reject).not.toContain("assertStepUp")
    })
})

describe("the words", () => {
    const keys = Object.keys(en).filter(k => k.startsWith("salary_advance_approve") || k.startsWith("salary_advance_pay") || k.startsWith("notice_salary_advance") || k === "requests_salary_advance_reject_question") as (keyof typeof en)[]

    it("are there in both languages", () => {
        expect(keys.length).toBeGreaterThan(10)
        for (const key of keys) expect(ar[key], key).toBeTruthy()
    })

    it("never speak as \"we\", nor in Arabic in the masculine", () => {
        for (const key of keys) {
            expect(en[key], key).not.toMatch(/\b(we|our|us)\b/i)
            expect(ar[key], key).not.toMatch(/(^|\s)(اختر|حاول|ابحث|أدخل|انقر|اضغط|تأكد)(\s|$)|هل أنت متأكد|نحن/)
        }
    })

    it("say on the Salary advances card that it's approved on the Requests page", () => {
        expect(en.salary_advances_note).toContain("Employees ask for one on the Requests page, where it's approved.")
        expect(en.salary_advances_note).not.toContain("nobody can approve")
        expect(ar.salary_advances_note).not.toContain("لا يمكن لأحد اعتمادها")
    })
})

import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { checkApproval, canUndoAdjustment, type ApprovalInput } from "./approval"
import { stripComments } from "./strip-comments"

const base: ApprovalInput = {
    status: "DRAFT",
    refused: [],
    pendingDecisions: [],
    includedCount: 3,
    waiting: { names: [] },
}

describe("what has to be true before a month can be frozen", () => {
    it("approves an ordinary month", () => {
        expect(checkApproval(base)).toEqual({ ok: true })
    })

    it("waits for the month's payroll to close: from the day after, never on the close day itself (PR 430)", () => {
        const on = checkApproval({ ...base, period: { to: "2026-11-24", today: "2026-11-24" } })
        expect(!on.ok && on.refusal).toEqual(expect.objectContaining({ code: "PERIOD_NOT_OVER", from: "2026-11-25" }))
        expect(checkApproval({ ...base, period: { to: "2026-11-24", today: "2026-11-25" } })).toEqual({ ok: true })
    })

    it("refuses where payday comes before the close, the settings' own refusal being the first (PR 430)", () => {
        const verdict = checkApproval({ ...base, paydayAfterClose: false })
        expect(!verdict.ok && verdict.refusal.code).toBe("PAYDAY_BEFORE_CLOSE")
        expect(checkApproval({ ...base, paydayAfterClose: true })).toEqual({ ok: true })
    })

    it("refuses a month that is already approved", () => {
        // Approving again would restate figures that have been issued.
        for (const status of ["APPROVED", "PAID"] as const) {
            const verdict = checkApproval({ ...base, status })
            expect(verdict.ok, status).toBe(false)
            expect(!verdict.ok && verdict.refusal.code).toBe("ALREADY_APPROVED")
        }
    })

    it("refuses outright when somebody cannot be calculated, and names them", () => {
        // Not something to acknowledge. They are not on the register at all, so
        // approving pays everybody else and leaves them with nothing and no
        // record of why — a failure that arrives as an absence.
        const verdict = checkApproval({
            ...base,
            refused: [{ userId: "u1", name: "Sara Kamal", reason: "No salary in effect for 2026-09" }],
        })
        expect(verdict.ok).toBe(false)
        if (verdict.ok) return
        expect(verdict.refusal.code).toBe("CANNOT_COMPUTE")
        expect(verdict.refusal).toHaveProperty("names", ["Sara Kamal"])
    })

    it("refuses while suspended days have no decision, with no way to wave them through (LATER_CHANGES_PLAN.md §7.71)", () => {
        // It took a tick that said the approver knew they were being paid. The
        // owner wants the choice itself first, deducted or paid.
        const pending = [{ userId: "u2", name: "Hala Nour", undecidedDays: 3 }]
        const held = checkApproval({ ...base, pendingDecisions: pending })
        expect(held.ok).toBe(false)
        expect(!held.ok && held.refusal.code).toBe("SUSPENSION_UNDECIDED")
        expect(!held.ok && (held.refusal as any).names).toEqual(["Hala Nour"])

        expect(checkApproval({ ...base, pendingDecisions: pending, ...{ acknowledgePending: true } }).ok).toBe(false)
        expect(checkApproval({ ...base, pendingDecisions: [] })).toEqual({ ok: true })
        // Nothing left of it in what approves a month, and what's worked out last is held to it too.
        for (const file of ["lib/approval.ts", "lib/services/payroll-run.service.ts", "app/api/payroll/[year]/[month]/approve/route.ts", "app/(dashboard)/dashboard/payroll/page.tsx"]) {
            expect(readFileSync(file, "utf8")).not.toMatch(/acknowledge(d|Pending|_pending)/)
        }
        const service = readFileSync("lib/services/payroll-run.service.ts", "utf8")
        const last = service.indexOf("if (final.pendingDecisions.length > 0) throw new SettleRefused(undecidedRefusal(final.pendingDecisions))")
        expect(last).toBeGreaterThan(service.indexOf("const { register: final"))
        expect(last).toBeLessThan(service.indexOf("const draft = await this.writeDraft(tx"))
    })

    it("refuses a month with nobody in it", () => {
        expect(checkApproval({ ...base, includedCount: 0 }).ok).toBe(false)
    })

    it("reports the worst problem first", () => {
        // Somebody who cannot be calculated is not fixed by deciding a
        // suspension, and being told about the smaller thing first is how the
        // larger one gets clicked past.
        const verdict = checkApproval({
            ...base,
            refused: [{ userId: "u1", name: "A", reason: "x" }],
            pendingDecisions: [{ userId: "u2", name: "B", undecidedDays: 1 }],
        })
        expect(!verdict.ok && verdict.refusal.code).toBe("CANNOT_COMPUTE")
    })

    it("refuses outright while days of the month wait to be settled, and names whose (ATTENDANCE_PLAN.md §6.9, decision 14, PR 276)", () => {
        // Not something to acknowledge: a day with one scan, or a departure to
        // confirm, is charged nothing until somebody settles it.
        const verdict = checkApproval({ ...base, waiting: { count: 3, names: ["Ehab One", "Rami Nabil"] } })
        expect(verdict.ok).toBe(false)
        expect(!verdict.ok && verdict.refusal).toMatchObject({ code: "DAYS_TO_SETTLE", names: ["Ehab One", "Rami Nabil"] })
        expect(!verdict.ok && verdict.refusal.message).toContain("3 days")
        // And what waits, for the window to show (review on PR 276).
        expect(!verdict.ok && "waiting" in verdict.refusal && verdict.refusal.waiting).toEqual({ count: 3, names: ["Ehab One", "Rami Nabil"] })
        expect(checkApproval({ ...base, waiting: { count: 1, names: ["Ehab One"] } })).toMatchObject({ refusal: { message: expect.stringContaining("1 day ") } })
        // And before a suspension nobody has decided.
        const both = checkApproval({ ...base, waiting: { count: 1, names: ["A"] }, pendingDecisions: [{ userId: "u2", name: "B", undecidedDays: 1 }] })
        expect(!both.ok && both.refusal.code).toBe("DAYS_TO_SETTLE")
        // Somebody who can't be calculated is still said first.
        const worse = checkApproval({ ...base, waiting: { count: 1, names: ["A"] }, refused: [{ userId: "u1", name: "C", reason: "x" }] })
        expect(!worse.ok && worse.refusal.code).toBe("CANNOT_COMPUTE")
    })

    it("refuses while anything else of the month waits, deciding none of it itself, and says what (LATER_CHANGES_PLAN.md §7.85)", () => {
        const said = (waiting: Omit<ApprovalInput["waiting"], "names">) => {
            const verdict = checkApproval({ ...base, waiting: { names: [], ...waiting } })
            return verdict.ok ? null : [verdict.refusal.code, verdict.refusal.message]
        }
        for (const kind of ["overtime", "leave", "permissions", "missions", "missing", "checkIns", "phones", "advances"] as const) {
            expect(said({ requests: { [kind]: 1 } }), kind).toEqual(["DAYS_TO_SETTLE", expect.stringContaining("1 request not decided")])
        }
        expect(said({ nizmoCheckIns: 1, requests: { overtime: 2 } })?.[1]).toContain("3 requests not decided")
        expect(said({ unreviewed: [{ year: 2026, month: 10, lateEarly: 2, absent: 1 }] })?.[1]).toContain("3 late arrivals, early leaves and absences not reviewed")
        expect(said({ expenses: 1 })?.[1]).toContain("1 expense not approved")
        expect(said({ count: 1, expenses: 2 })?.[1]).toContain("1 day to settle, 2 expenses not approved.")
        // A scan with no employee is only a warning.
        expect(said({ unmatched: 4 })).toBeNull()
    })
})

describe("approval closes the month to correction", () => {
    it("allows an undo while the month is open or has no run", () => {
        expect(canUndoAdjustment(null)).toBe(true)
        expect(canUndoAdjustment("DRAFT")).toBe(true)
    })

    it("refuses one once the figures are frozen", () => {
        // Undoing decrements the salary record, and a frozen payslip does not
        // move with it — so the document somebody was issued and the figures
        // behind it would disagree, with nothing to say which is right.
        expect(canUndoAdjustment("APPROVED")).toBe(false)
        expect(canUndoAdjustment("PAID")).toBe(false)
    })

    it("is enforced on both undo paths, on the adjustment's own period", () => {
        const service = stripComments(readFileSync("lib/services/salary.service.ts", "utf8"))
        expect(service).toContain("canUndoAdjustment")
        expect(service).toContain("MONTH_CLOSED")
        // The period comes off the row, which is why P6 gave it one.
        expect(service).toContain("month: adjustment.month")
        expect(service).toContain("year: adjustment.year")
        // Both rollback and reversal go through undoAdjustment, so one check
        // covers both — and that is asserted rather than assumed.
        expect(service).toContain("return this.undoAdjustment(userId, adjId, session, \"ROLLED_BACK\"")
        expect(service).toContain("return this.undoAdjustment(userId, adjId, session, \"REVERSED\"")
    })

    it("tells the caller what to do instead", () => {
        for (const action of ["rollback", "reverse"]) {
            const route = stripComments(readFileSync(`app/api/users/[id]/adjustments/[adjId]/${action}/route.ts`, "utf8"))
            expect(route, action).toContain("MONTH_CLOSED")
            expect(route, action).toContain("open month")
        }
    })
})

describe("approving is its own act", () => {
    const service = stripComments(readFileSync("lib/services/payroll-run.service.ts", "utf8"))

    it("recomputes from source before freezing", () => {
        // What gets approved should be what was true at the moment of approval,
        // not whatever a draft happened to be storing from an hour ago.
        // Inside the approval's own transaction, under the month's lock, after
        // attendance's last recompute (ATTENDANCE_PLAN.md §12.1): a draft
        // saved before the transaction could be out of date by the time it froze.
        const approve = service.slice(service.indexOf("static async approve"))
        expect(approve).toContain("this.compute(companyId, year, month, tx, reaches, deductions, personSettings, undefined, expensesDue)")
        expect(approve).toContain("this.writeDraft(tx, companyId, year, month, final, payrollDay)")
    })

    it("writes the payslips, the settlements and the debts together", () => {
        const approve = service.slice(service.indexOf("static async approve"))
        expect(approve).toContain("prisma.$transaction")
        expect(approve).toContain("tx.debt.create")
        expect(approve).toContain("tx.finalSettlement.updateMany")
        expect(approve).toContain('status: "APPROVED"')
    })

    it("has its own endpoint, not a flag on the draft one", () => {
        // Saving a draft is reversible and approving is not. An endpoint that
        // does either depending on a body field is one typo away from doing the
        // wrong one.
        const route = stripComments(readFileSync("app/api/payroll/[year]/[month]/approve/route.ts", "utf8"))
        expect(route).toContain("PayrollRunService.approve")
        // The draft route legitimately mentions approval in its refusal text.
        // What it must not do is perform one.
        const draft = stripComments(readFileSync("app/api/payroll/[year]/[month]/route.ts", "utf8"))
        expect(draft).not.toContain("PayrollRunService.approve")
    })

    it("checks what waits again inside its transaction, after the month's last recompute, and decides none of it (LATER_CHANGES_PLAN.md §7.85; PR 276)", () => {
        // A day whose stored row was out of date is only found by the recompute;
        // refused there, nothing of the approval is written.
        const approve = service.slice(service.indexOf("static async approve"))
        const recompute = approve.indexOf("AttendanceEngineService.recomputeMonthIn(tx")
        const recheck = approve.indexOf("payrollWaits(tx, companyId, { year, month, period, reaches }, onRegister)")
        const refuse = approve.indexOf("if (waitingInAll(still) > 0) return { refusal: settleRefusal(waitingOf(still)) }")
        expect(recompute).toBeGreaterThan(-1)
        expect(recheck).toBeGreaterThan(recompute)
        expect(refuse).toBeGreaterThan(recheck)
        // Overtime the recompute finds waiting is told, refused or not (§7.80).
        expect(approve.slice(recompute, recheck)).toContain("undefined, waits)")
        expect(approve.slice(recheck, refuse)).toContain("tellOvertimeWaits(tx, companyId, waits)")
        // Nothing waiting is rejected on the way.
        expect(approve).not.toContain("overtimeApproval")
        expect(approve).not.toContain('"REJECTED"')
        // Before the transaction, as stored, for the people on the register.
        expect(approve.slice(0, approve.indexOf("prisma.$transaction"))).toContain("payrollWaits(prisma, companyId, { year, month, period: seen, reaches: attendance.reachesPayroll }, onRegister)")
    })

    it("checks anyone on the register being approved who wasn't checked before, undoing it all if one waits (review on PR 276)", () => {
        // Somebody on the payroll again since the register was first read is on
        // the one approved: their days are checked there, once it's built.
        const approve = service.slice(service.indexOf("static async approve"))
        const final = approve.indexOf("const { register: final, payrollDay } = await this.compute(companyId, year, month, tx, reaches, deductions, personSettings, undefined, expensesDue)")
        const late = approve.indexOf("payrollWaits(tx, companyId, { year, month, period, reaches }, unchecked)")
        const written = approve.indexOf("this.writeDraft(tx, companyId, year, month, final, payrollDay)")
        expect(final).toBeGreaterThan(-1)
        expect(late).toBeGreaterThan(final)
        expect(written).toBeGreaterThan(late)
        // Thrown, so the transaction undoes everything before it; answered as the same refusal.
        expect(approve.slice(late, written)).toContain("throw new SettleRefused(settleRefusal(")
        expect(approve).toContain("if (error instanceof SettleRefused) return { refusal: error.refusal }")
    })

    it("sends the names back with the refusal", () => {
        // A screen that can only say "no" sends somebody hunting through a list
        // of fifty to find the two people it meant.
        const route = stripComments(readFileSync("app/api/payroll/[year]/[month]/approve/route.ts", "utf8"))
        expect(route).toContain("names")
        expect(route).toContain("ApiResponse.badRequest")
        // Days to settle send what waits too, for the window to show (review on PR 276).
        expect(route).toContain("...('waiting' in result.refusal ? { waiting: result.refusal.waiting } : {})")
    })
})

describe("the register screen asks before it freezes", () => {
    const PAGE = readFileSync("app/(dashboard)/dashboard/payroll/page.tsx", "utf8")

    it("decides suspended days beside their names, with nothing to tick past them (LATER_CHANGES_PLAN.md §7.71)", () => {
        const cardStart = PAGE.indexOf("register.pendingDecisions.length > 0 && (")
        expect(cardStart).toBeGreaterThan(-1)
        const pendingCard = PAGE.slice(cardStart, PAGE.indexOf("</Card>", cardStart))
        expect(pendingCard, "the decision is no longer inside the pending list").toContain("suspended_days_decide_for")
        expect(pendingCard).not.toContain("checkbox")
    })

    it("says what approving does before it does it", () => {
        // Still asked before it happens, now in the app's own dialog rather
        // than the browser's — confirm() ignored the palette, could not be
        // translated, and rendered Arabic left-to-right. On the building
        // blocks, it's their dialog (UI_PLAN.md §5 step 5).
        expect(PAGE).toContain("payroll_approve_msg")
        expect(PAGE).toMatch(/<Dialog\s+open=\{confirming\?\.kind === 'approve'\}/)
        expect(PAGE).toContain("setConfirming({ kind: 'approve' })")
        expect(PAGE).not.toMatch(/(?<![.\w])confirm\s*\(/)
    })

    it("relays the names a refusal came back with", () => {
        expect(PAGE).toContain("body?.details?.names")
    })
})

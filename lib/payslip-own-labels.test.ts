import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { adjustmentReason, payslipLineLabel, settlementAdjustmentLabel, settlementAdjustmentsOf, withoutRequestId } from "./payslip-line-label"
import { buildEntry } from "./register"
import { recoveryLabel } from "./debt-recovery"
import { stripComments } from "./strip-comments"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * The payslip lines Nizmo names itself, in the page's language
 * (LATER_CHANGES_PLAN.md §7.68): they showed in English on Arabic pages, and
 * one for leave with its request's id. As they're kept, so one saved before
 * reads right too.
 */

const inAr = (line: Parameters<typeof payslipLineLabel>[0]) => payslipLineLabel(line, k => ar[k], "ar")
const inEn = (line: Parameters<typeof payslipLineLabel>[0]) => payslipLineLabel(line, k => en[k], "en")
const OLD = "Day off deduction for request #7d0c1f7e-0a51-4c5e-9a51-2f3f8f1f2a10"
const DECEMBER = { from: "2026-12-25", to: "2026-12-31" }

describe("the salary's line", () => {
    it("is the word for a whole month, and says its days for part of one", () => {
        expect(inAr({ label: "Salary", source: "SALARY" })).toBe("الراتب")
        expect(inAr({ label: "Salary, days 6–31", source: "SALARY" })).toBe("الراتب، الأيام من ٦ إلى ٣١")
        expect(inAr({ label: "Salary, days 6–6", source: "SALARY" })).toBe("الراتب، يوم ٦")
        expect(inEn({ label: "Salary", source: "SALARY" })).toBe("Salary")
        expect(inEn({ label: "Salary, days 6–31", source: "SALARY" })).toBe("Salary, days 6 to 31")
    })

    it("is read as the register writes it", () => {
        const entry = buildEntry({
            userId: "e1", name: "Made Up", adjustments: [],
            timeline: { year: 2026, month: 12, employed: [{ fromDay: 6, toDay: 31 }], suspensions: [] } as never,
            rates: [{ fromDay: 1, monthlyMinor: 310_000 }],
        })
        expect(entry.lines.map(inAr)).toEqual(["الراتب، الأيام من ٦ إلى ٣١"])
    })
})

describe("the line for leave", () => {
    it("says which days, never the request's id, however it was kept", () => {
        for (const label of [OLD, "Day off deduction"]) {
            expect(inAr({ label, source: "DAY_OFF", leave: DECEMBER })).toBe("خصم إجازة، من ٢٥ ديسمبر إلى ٣١ ديسمبر")
            expect(inEn({ label, source: "DAY_OFF", leave: DECEMBER })).toBe("Day off deduction, 25 December to 31 December")
            expect(inAr({ label, source: "DAY_OFF", leave: { from: "2027-01-03", to: "2027-01-03" } })).toBe("خصم إجازة، يوم ٣ يناير")
            // Whose request is gone: just what it is.
            expect(inAr({ label, source: "DAY_OFF", leave: null })).toBe("خصم إجازة")
            expect(inEn({ label, source: "DAY_OFF" })).toBe("Day off deduction")
        }
        // Across the year, with both years.
        expect(inEn({ label: OLD, source: "DAY_OFF", leave: { from: "2026-12-25", to: "2027-01-04" } })).toBe("Day off deduction, 25 December 2026 to 4 January 2027")
    })

    it("is kept on a payslip from now on without the id, and carries its days", () => {
        const entry = buildEntry({
            userId: "e1", name: "Made Up",
            adjustments: [{ type: "DEDUCTION", days: 6, reason: OLD, source: "DAY_OFF", sourceId: "r1", leave: DECEMBER }],
            timeline: { year: 2026, month: 12, employed: [{ fromDay: 1, toDay: 31 }], suspensions: [] } as never,
            rates: [{ fromDay: 1, monthlyMinor: 310_000 }],
        })
        expect(entry.lines[1]).toMatchObject({ label: "Day off deduction", source: "DAY_OFF", sourceId: "r1", leave: DECEMBER })
    })

    it("on the Salary tab's list and on a settlement too", () => {
        expect(adjustmentReason({ reason: OLD, leave: DECEMBER }, k => ar[k], "ar")).toBe("خصم إجازة، من ٢٥ ديسمبر إلى ٣١ ديسمبر")
        expect(settlementAdjustmentLabel({ type: "DEDUCTION", reason: OLD, days: 6, leave: DECEMBER }, k => en[k])).toBe("Day off deduction, 25 December to 31 December (6 days)")
        // One settled before, with no days kept: read back without the id, which its email has too.
        const [kept] = settlementAdjustmentsOf([{ type: "DEDUCTION", reason: OLD, days: 6, amount: 600 }])
        expect(kept).toEqual({ type: "DEDUCTION", reason: "Day off deduction", days: 6, amount: 600 })
        expect(settlementAdjustmentsOf([{ ...kept, leave: DECEMBER }])[0].leave).toEqual(DECEMBER)
        expect(settlementAdjustmentsOf([{ ...kept, leave: { from: "x" } }])[0]).not.toHaveProperty("leave")
    })
})

describe("the rest Nizmo names", () => {
    it("a debt paid back, in full or in part, and a task's lateness penalty", () => {
        expect(inAr({ label: recoveryLabel(false), source: "DEBT_RECOVERY" })).toBe("سداد مديونية")
        expect(inAr({ label: recoveryLabel(true), source: "DEBT_RECOVERY" })).toBe("سداد جزء من مديونية")
        expect(inEn({ label: recoveryLabel(true), source: "DEBT_RECOVERY" })).toBe("Debt repayment (part)")
        expect(inAr({ label: "Lateness Penalty Deduction", source: "TASK_PENALTY" })).toBe("خصم تأخير")
    })

    it("a bonus or deduction with no reason, with its days", () => {
        expect(inAr({ label: "Bonus", source: "MANUAL" })).toBe("مكافأة")
        expect(inAr({ label: "Deduction", source: "MANUAL", adjustmentDays: 2 })).toBe("خصم (يومان)")
    })

    it("but a reason a person wrote stays as they wrote it, and so does a company's own deduction's name", () => {
        expect(inAr({ label: "Year-end", source: "MANUAL" })).toBe("Year-end")
        expect(inAr({ label: "Year-end", source: "MANUAL", adjustmentDays: 2 })).toBe("Year-end (يومان)")
        expect(inAr({ label: "Deduction", source: "PAYROLL_DEDUCTION" })).toBe("Deduction")
        expect(adjustmentReason({ reason: "Late on Monday" }, k => ar[k], "ar")).toBe("Late on Monday")
        expect(adjustmentReason({ reason: null }, k => ar[k], "ar")).toBeNull()
        expect(withoutRequestId("Asked about request #5")).toBe("Asked about request #5")
        expect(withoutRequestId(null)).toBeNull()
    })
})

describe("where they show", () => {
    const read = (path: string) => stripComments(readFileSync(path, "utf8"))
    it("the payslip is sent each leave line's days, and no request id in its words", () => {
        const route = read("app/api/payslips/[id]/route.ts")
        expect(route).toContain("leave: l.source === \"DAY_OFF\" ? leaveOf({ sourceId: l.sourceId, year, month, amount: 0 }).leave : null,")
        expect(route).toContain("label: l.source === \"DAY_OFF\" ? withoutRequestId(l.label) : l.label,")
        expect(read("app/(dashboard)/dashboard/employees/[id]/history/Adjustments.tsx")).toContain("adjustmentReason(adj, t, locale)")
        expect(read("app/api/users/[id]/employment/route.ts")).toContain("...(a.leave ? { leave: a.leave } : {})")
    })

    it("nothing writes a request's id into a reason any more", () => {
        for (const file of ["lib/services/day-off.service.ts", "lib/services/day-off-salary.ts"]) expect(read(file)).not.toContain("for request #")
    })
})

import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { debtsOver, installmentToMove, isDebtLine } from "./debts-limit"
import { netPayOf } from "./salary-advance"
import { moveMonths, type AdvanceBalance } from "./salary-advance-repay"

/**
 * Whose debts take more of a month than the company's limit
 * (LATER_CHANGES_PLAN.md §7.12, point 3; DESIGN.md §5.5, Debts over the
 * limit): the lines that count, measured as asking for a salary advance
 * measures them, and the installment that may be moved out of the month.
 */

const line = (source: string, amountMinor: number) => ({ source, amountMinor })
const entry = (userId: string, ...lines: { source: string; amountMinor: number }[]) => ({ userId, lines: [line("SALARY", 1_000_000), ...lines] })

describe("who's over the limit", () => {
    const nets = new Map([["k", 900_000], ["y", 1_080_000], ["o", 720_000]])

    it("counts an advance's installments and what's taken back of a debt together", () => {
        expect(debtsOver([entry("k", line("SALARY_ADVANCE", 200_000), line("DEBT_RECOVERY", 100_000))], nets, 25))
            .toEqual([{ userId: "k", netMinor: 900_000, capMinor: 225_000, takenMinor: 300_000 }])
        // Neither is over it alone.
        expect(debtsOver([entry("k", line("SALARY_ADVANCE", 200_000))], nets, 25)).toEqual([])
        expect(debtsOver([entry("k", line("DEBT_RECOVERY", 100_000))], nets, 25)).toEqual([])
    })

    it("counts nothing else a month takes", () => {
        for (const source of ["ATTENDANCE", "MANUAL", "DAY_OFF", "INCOME_TAX", "SOCIAL_INSURANCE", "COMPANY_DEDUCTION", "SALARY", "EXPENSE"]) {
            expect(isDebtLine(line(source, 1)), source).toBe(false)
        }
        expect(debtsOver([entry("k", line("ATTENDANCE", 800_000))], nets, 25)).toEqual([])
    })

    it("is over it by a piastre, and not at it", () => {
        expect(debtsOver([entry("k", line("SALARY_ADVANCE", 225_000))], nets, 25)).toEqual([])
        expect(debtsOver([entry("k", line("SALARY_ADVANCE", 225_001))], nets, 25)).toHaveLength(1)
    })

    it("keeps the register's order, and goes by the company's own percentage", () => {
        const entries = [entry("y", line("DEBT_RECOVERY", 290_000)), entry("o", line("SALARY_ADVANCE", 360_000)), entry("k")]
        expect(debtsOver(entries, nets, 25).map(p => p.userId)).toEqual(["y", "o"])
        expect(debtsOver(entries, nets, 40).map(p => p.userId)).toEqual(["o"])
    })

    it("has any debt over it for someone with no net pay", () => {
        expect(debtsOver([entry("z", line("SALARY_ADVANCE", 1))], nets, 25)).toEqual([{ userId: "z", netMinor: 0, capMinor: 0, takenMinor: 1 }])
        expect(debtsOver([entry("z")], nets, 25)).toEqual([])
    })
})

describe("the installment that may be moved out of the month", () => {
    const advance = (id: string, fields: Partial<AdvanceBalance> = {}): AdvanceBalance => ({
        id, amountMinor: 1_200_000, months: 6, taken: 2, paidMinor: 400_000, leftMinor: 800_000, approvedOn: "2026-08-20", repaid: false,
        next: { year: 2026, month: 11, number: 3, amountMinor: 200_000 }, settled: null, moveTo: [{ year: 2026, month: 12 }], atEnd: null, owed: false,
        ...fields,
    })
    const november = { year: 2026, month: 11 }

    it("is one due in it, the largest first", () => {
        expect(installmentToMove([advance("a")], november)?.id).toBe("a")
        expect(installmentToMove([advance("a"), advance("b", { next: { year: 2026, month: 11, number: 1, amountMinor: 300_000 } })], november)?.id).toBe("b")
    })

    it("isn't one due in an earlier month still open, which moving would only bring here", () => {
        expect(installmentToMove([advance("a")], { year: 2026, month: 12 })).toBeNull()
    })

    it("goes to a later month alone: one already moved here isn't offered the month it came from, which would still take it here", () => {
        const back = { year: 2026, month: 11 }, here = { year: 2026, month: 12 }, on = { year: 2027, month: 1 }
        const moved = advance("a", { next: { ...here, number: 3, amountMinor: 200_000 }, moveTo: [back, on] })
        expect(installmentToMove([moved], here)?.moveTo).toEqual([on])
        // The profile card still offers it: there, moving it back undoes the move.
        expect(moved.moveTo).toEqual([back, on])
        expect(installmentToMove([{ ...moved, moveTo: [back] }], here)).toBeNull()
        // As the advance's own list has it, October approved and November's put off to December.
        const list = moveMonths({ taken: 2, months: 6, first: { year: 2026, month: 9 }, moved: here }, { year: 2026, month: 10 })
        expect(list[0]).toEqual(back)
        expect(installmentToMove([{ ...moved, moveTo: list }], here)?.moveTo[0]).toEqual(on)
    })

    it("is none where none is due, or it has nowhere to go", () => {
        expect(installmentToMove([], november)).toBeNull()
        expect(installmentToMove([advance("a", { next: null, repaid: true, moveTo: [] })], november)).toBeNull()
        expect(installmentToMove([advance("a", { moveTo: [] })], november)).toBeNull()
    })
})

describe("how the register works it out", () => {
    const service = readFileSync("lib/services/payroll-run.service.ts", "utf8")
    const route = readFileSync("app/api/payroll/[year]/[month]/route.ts", "utf8")

    it("measures the net pay as asking for a salary advance does, at the salary the month ends on", () => {
        expect(service).toContain("netPayOf(Math.max(0, e.rates[e.rates.length - 1]?.monthlyMinor ?? 0), e.payrollDeductions ?? [])")
        expect(readFileSync("lib/services/salary-advance.service.ts", "utf8")).toContain("const netMinor = netPayOf(salaryMinor, rules)")
        expect(netPayOf(1_000_000, [])).toBe(1_000_000)
    })

    it("warns of a draft alone, and approving doesn't ask about it", () => {
        expect(service).toContain('const overLimit = (run?.status ?? "DRAFT") === "DRAFT" ? await this.debtsOverLimit(')
        expect(service.slice(service.indexOf("static async approve("))).not.toContain("debtsOver")
    })

    it("offers the installment to whoever may manage it: never one's own, nor the Super Admin", () => {
        expect(route).toContain('session.user.role !== "SUPER_ADMIN" && session.user.id !== userId && can(session.user, "salary_advances.manage", { companyId: scope.companyId, userId })')
        expect(service).toContain("mayManageAdvance: (userId: string) => boolean = () => false")
        expect(service).toContain("taking.has(p.userId) && mayManageAdvance(p.userId)")
    })
})

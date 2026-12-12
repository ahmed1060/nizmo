import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"

// Paying back task costs as the approved mockup draws it (canvas
// KwRyaaZ6ZfZ7yeWRRX5TAf, 12 Dec 2026).
const dialog = readFileSync("components/expenses/TaskCostsPayBackDialog.tsx", "utf8")

describe("the pay back dialog as the approved mockup draws it", () => {
    it("joins nothing with a middle dot", () => {
        expect(dialog).not.toContain("·")
    })
    it("says under each way to pay what it does", () => {
        for (const way of ["CASH", "CUSTODY", "PAYSLIP"]) {
            expect(dialog).toContain("costs_pay_way_${value}_hint")
            expect(en[`costs_pay_way_${way}_hint` as keyof typeof en]).toBeTruthy()
            expect(ar[`costs_pay_way_${way}_hint` as keyof typeof ar]).toBeTruthy()
        }
    })
    it("shows custody after paying back, and says when it goes below zero", () => {
        expect(dialog).toContain("costs_pay_custody_after")
        expect(dialog).toContain("costs_pay_below_zero")
        expect(en.costs_pay_below_zero).toContain("{owed}")
        expect(ar.costs_pay_below_zero).toContain("{owed}")
    })
    it("names how many costs and how much on the button", () => {
        expect(dialog).toContain("costs_pay_confirm_count")
        expect(en.costs_pay_confirm_count).toBe("Pay {costs}, {amount}")
        expect(ar.costs_pay_confirm_count).toContain("{costs}")
    })
})

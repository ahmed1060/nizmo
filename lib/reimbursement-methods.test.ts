import { describe, expect, it } from "vitest"
import { automaticReimbursementMethod, manualReimbursementMethods } from "./reimbursement-methods"

describe("company reimbursement methods", () => {
    it("keeps existing companies in manual mode with all eligible options", () => {
        expect(manualReimbursementMethods([], { custody: true, payslip: false })).toEqual(["CASH", "CUSTODY"])
        expect(automaticReimbursementMethod([])).toBeNull()
    })

    it("applies only a single automatic method and never falls back to cash", () => {
        expect(automaticReimbursementMethod(["CASH"])).toBeNull()
        expect(automaticReimbursementMethod(["CASH", "CUSTODY"])).toBeNull()
        expect(automaticReimbursementMethod(["PAYSLIP"])).toBe("PAYSLIP")
        expect(automaticReimbursementMethod(["CUSTODY"])).toBe("CUSTODY")
        expect(manualReimbursementMethods(["CUSTODY"], { custody: false, payslip: true })).toEqual([])
    })

    it("ignores a way that can't be chosen, such as a final settlement's, rather than paying back automatically by it", () => {
        expect(automaticReimbursementMethod(["SETTLEMENT"])).toBeNull()
        expect(automaticReimbursementMethod(["SETTLEMENT", "PAYSLIP"])).toBe("PAYSLIP")
        expect(manualReimbursementMethods(["SETTLEMENT"], { custody: true, payslip: true })).toEqual(["CASH", "CUSTODY", "PAYSLIP"])
    })
})

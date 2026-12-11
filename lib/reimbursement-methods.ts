import type { PayBackWay } from "@/lib/expenses"

export const REIMBURSEMENT_METHODS = ["CASH", "CUSTODY", "PAYSLIP"] as const satisfies readonly PayBackWay[]

/** The ways a company chose, as stored: the column's type also allows a final settlement's, which is never chosen. */
export function chosenWays(stored: readonly string[]): PayBackWay[] {
    return stored.filter((way): way is PayBackWay => (REIMBURSEMENT_METHODS as readonly string[]).includes(way))
}

export function manualReimbursementMethods(stored: readonly string[], eligibility: { custody: boolean; payslip: boolean }): PayBackWay[] {
    const configured = chosenWays(stored)
    const methods = configured.length ? configured : REIMBURSEMENT_METHODS
    return methods.filter(method => method === "CASH" || (method === "CUSTODY" ? eligibility.custody : eligibility.payslip))
}

export function automaticReimbursementMethod(stored: readonly string[]): Exclude<PayBackWay, "CASH"> | null {
    const configured = chosenWays(stored)
    const [method] = configured
    return configured.length === 1 && method !== "CASH" ? method : null
}

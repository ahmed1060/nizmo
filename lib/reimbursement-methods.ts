import type { PayBackWay } from "@/lib/expenses"

export const REIMBURSEMENT_METHODS = ["CASH", "CUSTODY", "PAYSLIP"] as const satisfies readonly PayBackWay[]

export function manualReimbursementMethods(configured: readonly PayBackWay[], eligibility: { custody: boolean; payslip: boolean }): PayBackWay[] {
    const methods = configured.length ? configured : REIMBURSEMENT_METHODS
    return methods.filter(method => method === "CASH" || (method === "CUSTODY" ? eligibility.custody : eligibility.payslip))
}

export function automaticReimbursementMethod(configured: readonly PayBackWay[]): Exclude<PayBackWay, "CASH"> | null {
    const [method] = configured
    return configured.length === 1 && method !== "CASH" ? method : null
}

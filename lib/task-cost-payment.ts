import type { PayBackWay } from "@/lib/expenses"
import type { PayrollMonthOf } from "@/lib/expense-payslip"

/** The Costs page's filters, as its address carries them. */
export type CostFilters = {
    /** A Super Admin's chosen company, by name (`?company=`). */
    company?: string
    employeeId?: string
    search?: string
    dateFrom?: string
    dateTo?: string
    /** A client's tasks, or "none" for those with no client (CLIENTS_PLAN.md §3). */
    clientId?: string
    /** The tasks done at one location. */
    locationId?: string
    /**
     * The tasks with a cost of one saved name (CLIENTS_PLAN.md §5.9), and
     * what those costs come to. Mark all as paid isn't offered with it: a
     * payment is a person's share of a task, not one of its costs.
     */
    costNameId?: string
}

export type TaskCostPaymentScope = { costId: string } | { all: true }

export type TaskCostPaymentPreview = {
    digest: string | null
    total: number
    unresolvedCount: number
    /** `payslip` is the payroll month this one would be added to: that of the day it was added to its task. */
    rows: { costId: string; title: string; description: string | null; amount: number; userId: string; recipient: string; payslip: PayrollMonthOf | null }[]
    offers: { userId: string; running: number | null; methods: PayBackWay[] }[]
}

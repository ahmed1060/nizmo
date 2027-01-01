import type { Permission } from "@/lib/permissions/catalogue"
import type { Module } from "@/lib/features/bundles"
import type { DEVICE_KINDS } from "@/lib/device-notice"

type Kind = (typeof DEVICE_KINDS)[number]

/**
 * Whoever holds one of these is told of something waiting for them. Creating
 * tasks is one: a task handed in is told to whoever created it too.
 */
const DECIDES: readonly Permission[] = [
    "tasks.create", "tasks.review", "tasks.extend", "obligations.approve", "obligations.extend", "task_requests.approve", "expenses.approve",
    "dayoff.approve", "requests.review", "salary_advances.approve", "attendance.approve_devices", "attendance.approve_face",
    "attendance.approve_permissions", "attendance.approve_missions", "attendance.correct", "attendance.approve_overtime",
    "employees.assign_role",
]
/** And of these, of a terminal or the tax server gone silent, or the subscription ending. */
const RUNS: readonly Permission[] = ["attendance.manage_terminals", "tax.manage_server", "settings.edit"]

/**
 * The kinds of notice somebody can get on a device, for their settings page
 * to list and no others (LATER_CHANGES_PLAN.md §7.76). Only what's shown:
 * which notices reach them is decided where each is made.
 */
export function deviceKindsFor({ superAdmin, payslips, reports, can, has }: {
    superAdmin: boolean
    /** Whether their company shows its employees their payslips (§7.85). */
    payslips: boolean
    /** Whether the company reports go to them (§7.73). */
    reports: boolean
    can: (permission: Permission) => boolean
    has: (module: Module) => boolean
}): Kind[] {
    if (superAdmin) return ["DECISIONS", "SYSTEM"]
    const kinds: [Kind, boolean][] = [
        ["ASSIGNED_WORK", has("TASKS") || has("OBLIGATIONS")],
        ["DECISIONS", DECIDES.some(can)],
        ["RESULTS", true],
        ["ATTENDANCE", has("ATTENDANCE")],
        ["PAYROLL", payslips && has("PAYROLL")],
        ["REPORTS", reports],
        ["SYSTEM", RUNS.some(can)],
    ]
    return kinds.filter(([, shown]) => shown).map(([kind]) => kind)
}

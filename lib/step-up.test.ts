import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { stepUpRefusal, isHighRisk } from "./step-up"
import { PERMISSIONS, type Permission } from "./permissions/catalogue"
import { stripComments } from "./strip-comments"

const HIGH_RISK = (Object.keys(PERMISSIONS) as Permission[]).filter(isHighRisk)
const MINUTE = 60_000

describe("step-up confirmation (ROLES_PLAN.md §6.15)", () => {
    const confirmed = (minutesAgo: number) => ({ mfaEnabled: true, stepUpAt: Date.now() - minutesAgo * MINUTE })

    it("covers every permission the catalogue marks high-risk, and nothing else", () => {
        expect(HIGH_RISK.sort()).toEqual([
            "attendance.manage_terminals", "cash_accounts.manage", "cash_advances.give", "charges.collect", "client_accounts.invite", "debts.waive", "employees.delete", "employees.edit_contract_start", "employees.end_contract", "employees.set_owner",
            // Paying back an expense (LATER_CHANGES_PLAN.md §7.25, step 25b).
            "expenses.pay",
            "payroll.approve",
            "payroll.mark_paid", "records.delete", "salary.edit", "salary_adjustments.add", "salary_adjustments.reverse",
            // Lending a salary advance (LATER_CHANGES_PLAN.md §7.5, step 3b, PR 452), and settling one early or moving its next installment (step 5a, PR 454).
            "salary_advances.approve", "salary_advances.manage",
            "tasks.delete", "tasks.pay", "tasks.penalize",
            // Setting the office's tax server up (TAX_SERVER_PLAN.md).
            "tax.manage_server",
        ])
        expect(stepUpRefusal({ mfaEnabled: false }, "tasks.view", 60)).toBeNull()
    })

    it("asks somebody without two-factor authentication to set it up", () => {
        expect(stepUpRefusal({ mfaEnabled: false }, "payroll.approve", 60)).toBe("MFA_ENROL_REQUIRED")
    })

    it("asks for a code when none was entered this session", () => {
        expect(stepUpRefusal({ mfaEnabled: true }, "payroll.approve", 60)).toBe("STEP_UP_REQUIRED")
    })

    it("lets it through within the interval, counted from the code, and not after", () => {
        expect(stepUpRefusal(confirmed(59), "debts.waive", 60)).toBeNull()
        expect(stepUpRefusal(confirmed(61), "debts.waive", 60)).toBe("STEP_UP_REQUIRED")
        expect(stepUpRefusal(confirmed(20), "debts.waive", 15)).toBe("STEP_UP_REQUIRED")
    })
})

/**
 * Every place that lets somebody do a high-risk thing asks for the code — a
 * route added later that checks one of these permissions and forgets the
 * step-up fails here, rather than quietly skipping it.
 */
describe("every high-risk action asks", () => {
    function walk(dir: string, out: string[] = []): string[] {
        for (const entry of readdirSync(dir)) {
            const full = join(dir, entry)
            if (statSync(full).isDirectory()) walk(full, out)
            else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full)
        }
        return out
    }
    // Where a high-risk permission lets something happen. Reads that ask one
    // (a settlement preview asks end_contract) are listed with why they need
    // no code.
    const READS_ONLY: Record<string, string> = {
        // Which tasks a team-scoped payer may see in the payment list.
        "lib/services/task.service.ts": "tasks.pay scope for a list; the delete path is the route's, which asks",
        // Which costs a payer sees; POST /api/tasks/payment/bulk asks before paying them.
        "lib/services/task-cost-payment-query.ts": "tasks.pay for the preview and the Costs list, with no writes",
        "app/api/tasks/payment/pay-back/route.ts": "checks permission for previews and delegates payment to recordTaskCostsPayment, which asks",
        "lib/services/costs-query.ts": "tasks.pay scope for the Costs list and Mark all as paid",
        // Same checks as the routes that call them, after the route asked.
        "lib/services/record.service.ts": "called by DELETE /api/records and /api/records/sections, which ask",
        // Names them as what a review lists, not to let anybody act.
        "lib/services/access-review.service.ts": "the permissions an access review lists",
        // What an advance may be for, offered in Give advance; POST /api/cash-advances/[userId] asks before giving it.
        "app/api/cash-advances/[userId]/purposes/route.ts": "cash_advances.give for the tasks and clients Give advance offers",
        // Who is told of a silent agent or terminal (ATTENDANCE_PLAN.md §17.10).
        "lib/services/attendance-terminal-alerts.ts": "attendance.manage_terminals for who is told of a silent agent or terminal",
        // Who is told of a silent tax server, and of a password the tax portal refused (TAX_SERVER_PLAN.md).
        "lib/services/tax-server-alerts.ts": "tax.manage_server for who is told; nothing is granted",
        // Same checks as the routes that call it, after the route asked; listing a client's people changes nothing.
        "lib/services/client-account.service.ts": "called by POST /api/client-accounts and POST /api/client-accounts/[id]/invitation, which ask",
        // Whether the Clients list says how many of a client's people go with it (CLIENT_PORTAL_PLAN.md §3.6, PR 329).
        "app/api/clients/route.ts": "client_accounts.view for how many of a client's people Delete permanently names; nothing is granted",
        // Whether a salary advance's card offers Settle early and Move the next installment (LATER_CHANGES_PLAN.md §7.5, step 5a, PR 454).
        // Whom Add cost offers, for whoever may add one for someone else (LATER_CHANGES_PLAN.md §7.25, step 25a):
        // it moves no money. Paying one back asks, in ExpenseService.payBack (25b-1, Codex on PR 462).
        "app/api/expenses/route.ts": "expenses.pay for the people Add cost offers; adding is checked in ExpenseService",
        // The month's company report adds up what was approved; it pays nothing (LATER_CHANGES_PLAN.md §7.73).
        "lib/services/company-report-month.service.ts": "expenses.pay for whose approved expenses the month's report adds up, with no writes",
        // Which lists a team's count on Home opens narrowed (LATER_CHANGES_PLAN.md §7.74): it counts, and decides nothing.
        "lib/services/decisions.service.ts": "salary_advances.approve for whether a link says it's the team's alone; approving asks, in its own service",
        // The same, for the Payroll page's warning of debts over the limit (LATER_CHANGES_PLAN.md §7.12).
        "app/api/payroll/[year]/[month]/route.ts": "salary_advances.manage for whether the warning offers to move an installment; moving asks, in SalaryAdvanceManageService",
        "app/api/users/[id]/salary-advances/route.ts": "salary_advances.manage for whether the card offers its buttons; settling and moving ask, in SalaryAdvanceManageService",
    }
    const uses = (source: string, p: string) => new RegExp(`["']${p.replace(".", "\\.")}["']`).test(source)

    it("in every route and service that grants one", () => {
        const missing: string[] = []
        for (const file of [...walk("app/api"), ...walk("lib/services")]) {
            const source = stripComments(readFileSync(file, "utf8"))
            for (const p of HIGH_RISK) {
                if (!uses(source, p) || READS_ONLY[file]) continue
                // Client recovery always asks for staff confirmation, even when a high-risk switch is off.
                const clientRecovery = file === "app/api/client-accounts/[id]/mfa/route.ts" && p === "client_accounts.invite"
                const check = clientRecovery
                    ? /await assertRecentStepUp\(session\)/
                    : new RegExp(`assertStepUp\\(session, ["']${p.replace(".", "\\.")}["']\\)`)
                if (!check.test(source)) missing.push(`${file}: ${p}`)
            }
        }
        expect(missing).toEqual([])
    })
})

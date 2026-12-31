import { describe, it, expect } from "vitest"
import { PERMISSIONS, RETIRED, RETIRED_CODES, ALL_PERMISSIONS } from "./catalogue"
import { encodeGrants, decodeGrants } from "./grants"
import { BUILT_IN_GRANTS } from "./built-in"

describe("permission codes", () => {
    /**
     * The codes, pinned. A session token issued before a release carries these
     * numbers; renumbering would make an old token mean something else. Add a
     * new permission with the next unused number; never edit a line here.
     */
    const PINNED: Record<string, number> = {
        "client_statements.approve": 122, "client_statements.delete": 123, "records.share": 124, "client_portal.preview": 125, "costs.delete_waiting": 126,
        // What a role's Home shows (LATER_CHANGES_PLAN.md §7.74).
        "dashboard.punch": 127, "dashboard.decisions": 128, "dashboard.overdue": 129, "dashboard.my_week": 130, "dashboard.records": 131, "dashboard.attendance": 132,
        "dashboard.top_performers": 133, "dashboard.task_status": 134, "dashboard.leave": 135, "dashboard.ratings": 136, "dashboard.pay": 137,
        "employees.view": 1, "employees.view_appraisal": 110, "tasks.revert": 111, "obligations.revert": 112, "client_expenses.record": 113, "client_expenses.approve": 114, "client_fees.approve": 121, "employees.create": 2, "employees.edit": 3, "employees.change_status": 4,
        "employees.end_contract": 5, "employees.delete": 6, "employees.reset_password": 7,
        "employees.assign_team": 8, "employees.assign_role": 9,
        // Asking for a role, retired with role requests (LATER_CHANGES_PLAN.md §7.59).
        "employees.request_role": 10,
        // When someone's contract started (LATER_CHANGES_PLAN.md §7.2, PR 425).
        "employees.edit_contract_start": 93,
        // Adding someone to the owners (LATER_CHANGES_PLAN.md §7.3, PR 426).
        "employees.set_owner": 94,
        // Answering access reviews (LATER_CHANGES_PLAN.md §7.15, PR 439), retired with them (§7.59).
        "employees.review_access": 95,
        "profile_requests.review": 11, "requests.view": 12, "requests.review": 13, "requests.reset_points": 14,
        "tasks.view": 15, "tasks.create": 16, "tasks.edit": 17, "tasks.transfer": 18, "tasks.review": 19,
        "tasks.delete": 20, "tasks.pay": 21, "tasks.penalize": 22,
        // Rating done work (LATER_CHANGES_PLAN.md §7.6).
        "tasks.rate": 99, "obligations.rate": 100,
        // Expenses, a cost with no task (LATER_CHANGES_PLAN.md §7.25).
        "expenses.add_own": 101, "expenses.approve": 102, "expenses.pay": 103,
        // Moving an obligation along, apart from reassigning it (LATER_CHANGES_PLAN.md §7.33, 33c-1).
        "obligations.move": 104,
        // Extending an obligation's deadline (LATER_CHANGES_PLAN.md §7.34, 34a-1).
        "obligations.extend": 105,
        // Extending a task's deadline (LATER_CHANGES_PLAN.md §7.34, 34a-2).
        "tasks.extend": 106,
        // Asking for more time on one's own obligation or task (LATER_CHANGES_PLAN.md §7.34, 34b).
        "obligations.ask_time": 107,
        "tasks.ask_time": 108,
        "obligations.edit_details": 109,
        "task_requests.create": 115, "task_requests.approve": 116,
        // Cash accounts and Hold custody (LATER_CHANGES_PLAN.md §7.51).
        "cash_accounts.use": 117, "cash_accounts.manage": 118, "cash_advances.hold": 119,
        // Picking a client's accountant, apart from editing it (§7.43).
        "clients.pick_accountant": 120,
        "obligations.view": 23, "records.view": 25, "records.contribute": 26,
        "records.edit": 27, "records.delete": 28, "clients.view": 29, "costs.view": 31,
        "dayoff.view": 32, "dayoff.approve": 33, "dayoff.adjust_credit": 34,
        "salary.view": 35, "salary.edit": 36,
        "payroll.view": 38, "payroll.prepare": 39, "payroll.approve": 40, "payroll.issue_payslips": 41,
        "payroll.mark_paid": 42, "debts.view": 44, "debts.waive": 45,
        // Lending a salary advance (LATER_CHANGES_PLAN.md §7.5, step 3b, PR 452).
        "salary_advances.approve": 97,
        // Settling early and moving an installment (LATER_CHANGES_PLAN.md §7.5, step 5a, PR 454).
        "salary_advances.manage": 98,
        "settings.view": 46, "settings.edit": 47, "audit.view": 48,
        "locations.view": 55, "locations.edit": 79, "locations.archive": 80, "locations.create": 81,
        // Deleting a location, a permission of its own (LATER_CHANGES_PLAN.md §7.21, PR 450).
        "locations.delete": 96,
        "lists.add": 58, "lists.rename": 82, "lists.merge": 83, "lists.archive": 84,
        "charges.view": 60, "charges.collect": 62, "charges.set": 85,
        "cash_advances.view": 63, "cash_advances.give": 64,
        "dayoff.request": 65,
        "attendance.view_team": 49, "attendance.correct": 50, "attendance.approve_overtime": 51, "attendance.approve_permissions": 52,
        "attendance.approve_devices": 53,
        "attendance.approve_face": 54,
        "attendance.manage_terminals": 66,
        "attendance.approve_missions": 67,
        "tax.view": 68,
        "tax.manage": 69,
        // Setting the office's tax server up (TAX_SERVER_PLAN.md).
        "tax.manage_server": 138,
        // Every client, not only those someone is on (CLIENTS_PLAN.md §9.2).
        "clients.view_all": 139,
        "client_accounts.view": 86, "client_accounts.invite": 87, "client_accounts.remove": 88,
        "salary_adjustments.add": 89, "salary_adjustments.reverse": 90,
        "settlements.view": 91, "settlements.resend": 92,
        "client_messages.manage": 71,
        "clients.create": 72, "clients.edit": 73, "clients.delete": 74,
        "obligations.create": 75, "obligations.edit": 76, "obligations.approve": 77, "obligations.delete": 78,
    }

    it("have not changed", () => {
        for (const [permission, code] of Object.entries(PINNED)) {
            // Retired since, with their features (LATER_CHANGES_PLAN.md §7.59): kept by their code, never handed out again.
            const retired = (RETIRED as Record<string, number>)[permission]
            expect(retired ?? (PERMISSIONS as any)[permission]?.code, permission).toBe(code)
        }
    })

    it("are pinned for every permission", () => {
        expect(ALL_PERMISSIONS.filter(p => !(p in PINNED))).toEqual([])
    })

    it("are unique and never a retired one", () => {
        const codes = ALL_PERMISSIONS.map(p => PERMISSIONS[p].code)
        expect(new Set(codes).size).toBe(codes.length)
        expect(codes.filter(c => RETIRED_CODES.includes(c))).toEqual([])
    })
})

describe("grants in the token", () => {
    it("round-trip for every built-in role", () => {
        for (const grants of Object.values(BUILT_IN_GRANTS)) {
            expect(decodeGrants(encodeGrants(grants))).toEqual(grants)
        }
    })

    it("are compact", () => {
        // Everything a session can hold, as each permission there is.
        const everything = Object.fromEntries(ALL_PERMISSIONS.map(p => [p, "COMPANY"]))
        // 400 exactly with the 82 a session could hold since PR 382, in a session cookie of about 4 KB;
        // 530 with Record and Approve client expenses (LATER_CHANGES_PLAN.md §7.46);
        // 550 with Create and Approve task requests (§7.50);
        // 570 with the cash accounts and Hold custody (§7.51).
        // 580 with statement approval and deletion (Client portal round 2).
        // 592 with costs.delete_waiting (LATER_CHANGES_PLAN.md §7.66).
        // 658 with the eleven sections of Home (§7.74).
        // 664 with tax.manage_server (TAX_SERVER_PLAN.md).
        // 665 with clients.view_all, which clients.view comes with (CLIENTS_PLAN.md §9.2).
        expect(encodeGrants(everything as any).length).toBeLessThanOrEqual(665)
        expect(encodeGrants({ "employees.view": "COMPANY", "tasks.view": "TEAM" })).toBe("1.3,15.2")
    })

    it("drop what they do not recognise instead of guessing", () => {
        expect(decodeGrants("1.3,999.3,15.9,x")).toEqual({ "employees.view": "COMPANY" })
        expect(decodeGrants("")).toEqual({})
        expect(decodeGrants(undefined)).toEqual({})
    })
})

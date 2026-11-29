-- A final settlement takes the payroll deductions a payslip would, by the
-- days worked (LATER_CHANGES_PLAN.md §7.12, step 9c), and keeps each it took:
-- where it came from, its label, and the amount. Only added: a settlement made
-- before took none, and keeps an empty list.
ALTER TABLE "FinalSettlement" ADD COLUMN "payrollDeductions" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "FinalSettlement" ADD CONSTRAINT "FinalSettlement_payroll_deductions"
    CHECK (jsonb_typeof("payrollDeductions") = 'array');

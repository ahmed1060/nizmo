-- A mark of each payslip a month had when its approval was rolled back, so
-- approving it again tells only those whose payslip changed
-- (LATER_CHANGES_PLAN.md §7.85). Only adds: empty on every month there is.
ALTER TABLE "PayrollRun" ADD COLUMN "payslipsBefore" JSONB;

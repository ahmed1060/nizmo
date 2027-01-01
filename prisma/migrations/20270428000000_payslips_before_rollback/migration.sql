-- Each payslip a month had when its approval was rolled back: its id and a
-- mark of what it said, with no figure in it, so approving the month again
-- tells only those whose payslip changed, and an older notice still opens it
-- (LATER_CHANGES_PLAN.md §7.85). Only adds: empty on every month there is.
ALTER TABLE "PayrollRun" ADD COLUMN "payslipsBefore" JSONB;

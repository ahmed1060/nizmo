-- LATER_CHANGES_PLAN.md §7.47: a final settlement takes the month's bonuses and
-- deductions, as its payslip would, and keeps each as it was taken. Settlements
-- made before took none, so they keep none.
ALTER TABLE "FinalSettlement" ADD COLUMN "adjustments" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "FinalSettlement" ADD CONSTRAINT "FinalSettlement_adjustments_list" CHECK (jsonb_typeof("adjustments") = 'array');

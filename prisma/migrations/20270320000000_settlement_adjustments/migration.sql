-- LATER_CHANGES_PLAN.md §7.47: a final settlement takes the month's bonuses and
-- deductions, as its payslip would, and keeps each as it was taken. Settlements
-- made before took none, so they keep none.
ALTER TABLE "FinalSettlement" ADD COLUMN "adjustments" JSONB NOT NULL DEFAULT '[]';
-- What the month's paid payslip had already carried as a debt, given back as far
-- as those deductions made it, so it isn't owed twice.
ALTER TABLE "FinalSettlement" ADD COLUMN "carriedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "FinalSettlement" ADD CONSTRAINT "FinalSettlement_adjustments_list" CHECK (jsonb_typeof("adjustments") = 'array');

-- What the final settlement paid of custody the company owed (LATER_CHANGES_PLAN.md §7.42).
ALTER TABLE "FinalSettlement" ADD COLUMN "custodyOwedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;

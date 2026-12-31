-- The days of a closed year's credit left at its end that were carried into
-- the year after, by hand (LATER_CHANGES_PLAN.md §7.82). Only adds: no day
-- has been carried so far, and every closed year stays as it is.
ALTER TABLE "DayOffCreditSnapshot" ADD COLUMN "carriedDays" DOUBLE PRECISION NOT NULL DEFAULT 0;

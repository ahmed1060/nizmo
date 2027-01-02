-- What a repeating obligation keeps about its next one (LATER_CHANGES_PLAN.md
-- §7.86): when its repeating was stopped; the next one's deadline, when it was
-- picked by hand; the usual date, when only one of the series was moved off
-- it; and the day of the month the series keeps, so one on the 30th or 31st
-- goes back to it after February. Only adds: empty on every obligation there
-- is, which then repeats as it does today, but for that day of the month.
ALTER TABLE "Obligation" ADD COLUMN "repeatStoppedAt" TIMESTAMP(3);
ALTER TABLE "Obligation" ADD COLUMN "nextDeadline" TIMESTAMP(3);
ALTER TABLE "Obligation" ADD COLUMN "repeatBase" TIMESTAMP(3);
ALTER TABLE "Obligation" ADD COLUMN "repeatDay" INTEGER;

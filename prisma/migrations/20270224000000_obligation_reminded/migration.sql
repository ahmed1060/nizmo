-- An obligation's reminder (LATER_CHANGES_PLAN.md §7.34, 34c): when its people
-- were told it's due within a day; null until then. Additive.
ALTER TABLE "Obligation" ADD COLUMN "remindedAt" TIMESTAMP(3);

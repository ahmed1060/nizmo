-- ---------------------------------------------------------------------------
-- Each repeating obligation's next one keeps the one it was made from
-- (LATER_CHANGES_PLAN.md §7.33, 33a), so the overnight run makes one next per
-- obligation, once, whatever its title becomes.
--
-- Additive: one nullable column, a unique index and a foreign key. No row is
-- rewritten; ones made before it have none and are matched as before, by
-- their title, company and next deadline. Unique, so two runs at once can't
-- both make the same next one. Set null if the one it was made from is
-- deleted: the next one stays.
-- ---------------------------------------------------------------------------

ALTER TABLE "Obligation" ADD COLUMN "repeatOfId" TEXT;

CREATE UNIQUE INDEX "Obligation_repeatOfId_key" ON "Obligation"("repeatOfId");

ALTER TABLE "Obligation" ADD CONSTRAINT "Obligation_repeatOfId_fkey"
    FOREIGN KEY ("repeatOfId") REFERENCES "Obligation"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

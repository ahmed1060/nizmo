-- Custody for a task or a client, a company switch that starts off
-- (LATER_CHANGES_PLAN.md §7.42). Additive: every company starts with it off.
ALTER TABLE "Company" ADD COLUMN "cashAdvancesForPurposes" BOOLEAN NOT NULL DEFAULT false;

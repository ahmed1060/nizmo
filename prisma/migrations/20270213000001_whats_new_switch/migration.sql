-- Switching What's new off in System settings (LATER_CHANGES_PLAN.md §7.27):
-- a column of its own, on by default, so nothing shown changes until the
-- Super Admin switches it off.
ALTER TABLE "SystemSettings" ADD COLUMN "showWhatsNew" BOOLEAN NOT NULL DEFAULT true;

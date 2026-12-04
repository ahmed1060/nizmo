-- When a task or an obligation was last handed in (LATER_CHANGES_PLAN.md
-- §7.34, 34a-3), so one handed in after its deadline is marked "Handed in
-- late" on its page and its rating card. Null until handed in; work handed in
-- before this has none, and nothing is marked. Additive.
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "handedInAt" TIMESTAMP(3);
ALTER TABLE "Obligation" ADD COLUMN IF NOT EXISTS "handedInAt" TIMESTAMP(3);

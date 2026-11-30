-- An expense's cost name (LATER_CHANGES_PLAN.md §7.25, step 25a, the
-- owner's choice on PR 460): named as a task's cost is, from the company's
-- saved Cost names, with optional details. Only adds: two columns, empty for
-- every expense there is, a key and an index.

-- The saved name it was picked as, or typed as: the name stays in "purpose",
-- as a task cost's stays in its description.
ALTER TABLE "Expense" ADD COLUMN "nameEntryId" TEXT;
-- What else to say about it, up to 200 characters; none if nothing was.
ALTER TABLE "Expense" ADD COLUMN "details" TEXT;

-- Gone from the list, the expense keeps the name it was given, as a task cost does.
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_nameEntryId_fkey" FOREIGN KEY ("nameEntryId") REFERENCES "ListEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- By name, as the Cost name filter and Saved lists' counts read them.
CREATE INDEX "Expense_nameEntryId_idx" ON "Expense"("nameEntryId");

-- Details written and up to 200 characters, or none.
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_details_check" CHECK ("details" IS NULL OR length(btrim("details")) BETWEEN 1 AND 200);

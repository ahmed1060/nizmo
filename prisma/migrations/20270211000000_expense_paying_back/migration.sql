-- Paying an expense back (LATER_CHANGES_PLAN.md §7.25, 25b): how, from
-- custody (part or all, the rest in cash) or in cash, and later on a
-- payslip; when, and by whom. Additive: every column may be null.
CREATE TYPE "ExpensePayWay" AS ENUM ('CUSTODY', 'CASH', 'PAYSLIP');

ALTER TABLE "Expense" ADD COLUMN "payWay" "ExpensePayWay";
ALTER TABLE "Expense" ADD COLUMN "fromCustody" DECIMAL(12,2);
ALTER TABLE "Expense" ADD COLUMN "paidAt" TIMESTAMP(3);
ALTER TABLE "Expense" ADD COLUMN "paidById" TEXT;

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One marked paid before this (none can be in production, but a database
-- may hold one): paid the day it was decided, in cash, so the rule below
-- holds for it too (Codex on PR 462).
UPDATE "Expense" SET "paidAt" = COALESCE("decidedAt", "updatedAt"), "payWay" = 'CASH'
WHERE "status" = 'PAID' AND "paidAt" IS NULL;

-- What the schema can't say: paid exactly when it has a day it was paid,
-- and then how; from custody exactly when that's how, more than nothing and
-- never more than the expense.
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_paying" CHECK (
    (("status" = 'PAID') = ("paidAt" IS NOT NULL))
    AND ("paidAt" IS NULL OR "payWay" IS NOT NULL)
    AND (("payWay" = 'CUSTODY') = ("fromCustody" IS NOT NULL))
    AND ("fromCustody" IS NULL OR ("fromCustody" > 0 AND "fromCustody" <= "amount"))
);

-- Custody spent on an expense names it, as one spent on a task's cost
-- names the cost; the entry outlives it.
ALTER TABLE "CashAdvanceEntry" ADD COLUMN "expenseId" TEXT;
ALTER TABLE "CashAdvanceEntry" ADD CONSTRAINT "CashAdvanceEntry_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "CashAdvanceEntry_expenseId_idx" ON "CashAdvanceEntry"("expenseId");

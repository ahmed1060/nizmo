-- A cost with no task (LATER_CHANGES_PLAN.md §7.25, step 25a): money someone
-- spent of their own for the company, to be paid back, approved or rejected
-- first. Only adds: a table and its status, empty until someone adds one, and
-- the company's Ask for receipts, off as it starts.
CREATE TYPE "ExpenseStatus" AS ENUM ('WAITING', 'APPROVED', 'REJECTED', 'PAID');

CREATE TABLE "Expense" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "addedById" TEXT,
    "amount" DECIMAL(12,2) NOT NULL,
    "spentOn" DATE NOT NULL,
    "purpose" TEXT NOT NULL,
    "receiptUrl" TEXT,
    "status" "ExpenseStatus" NOT NULL DEFAULT 'WAITING',
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

-- A receipt is on one expense only, as a task cost's is on one cost.
CREATE UNIQUE INDEX "Expense_receiptUrl_key" ON "Expense"("receiptUrl");
-- The company's, by status, as the Expenses tab reads them; a person's, as My costs does.
CREATE INDEX "Expense_companyId_status_idx" ON "Expense"("companyId", "status");
CREATE INDEX "Expense_userId_status_idx" ON "Expense"("userId", "status");

-- Gone with the company and with whose it is; who added or decided it may go
-- and leave it, as the audit log keeps who they were.
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- What the schema can't say: an amount above 0, as it's money spent; what it
-- was for, written and up to 200 characters; decided exactly once it's no
-- longer waiting; and a reason exactly when it's rejected, up to 300.
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_figures" CHECK (
    "amount" > 0
    AND length(btrim("purpose")) BETWEEN 1 AND 200
    AND (("status" = 'WAITING') = ("decidedAt" IS NULL))
    AND (("status" = 'REJECTED') = ("rejectionReason" IS NOT NULL))
    AND ("rejectionReason" IS NULL OR length(btrim("rejectionReason")) BETWEEN 1 AND 300)
);

-- Every table has Row Level Security on (DATABASE_SETUP.md).
ALTER TABLE "Expense" ENABLE ROW LEVEL SECURITY;

-- Ask for receipts: off, and from 0, which is every expense once it's on.
ALTER TABLE "Company" ADD COLUMN "receiptsAsked" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Company" ADD COLUMN "receiptFrom" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Company" ADD CONSTRAINT "Company_receiptFrom_check" CHECK ("receiptFrom" >= 0);

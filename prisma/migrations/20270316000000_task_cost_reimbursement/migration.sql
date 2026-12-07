ALTER TABLE "Expense" ADD COLUMN "taskCostId" TEXT;
CREATE UNIQUE INDEX "Expense_taskCostId_key" ON "Expense"("taskCostId");
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_taskCostId_fkey"
    FOREIGN KEY ("taskCostId") REFERENCES "TaskCost"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

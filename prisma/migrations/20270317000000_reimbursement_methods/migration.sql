-- An empty list keeps an existing company in manual mode with every eligible method.
ALTER TABLE "Company"
    ADD COLUMN "reimbursementMethods" "ExpensePayWay"[] NOT NULL DEFAULT ARRAY[]::"ExpensePayWay"[];

ALTER TABLE "Expense" ADD COLUMN "automaticPaymentFailure" TEXT;
ALTER TABLE "TaskCost" ADD COLUMN "automaticPaymentFailure" TEXT;

-- Existing payable costs are available for manual handling only. Remember the
-- first time new costs become payable, even when the company uses manual payment.
ALTER TABLE "TaskCost" ADD COLUMN "payableAt" TIMESTAMP(3);
UPDATE "TaskCost" AS cost
SET "payableAt" = task."updatedAt"
FROM "Task" AS task
WHERE cost."taskId" = task.id
  AND (
      task.status IN ('APPROVED', 'AWAITING_RATING', 'COMPLETED', 'REJECTED')
      OR EXISTS (
          SELECT 1 FROM "AuditLog" AS review
          WHERE review."entityType" = 'TASK' AND review."entityId" = task.id
            AND review.action = 'REVIEW_TASK' AND review."createdAt" >= cost."createdAt"
      )
  );

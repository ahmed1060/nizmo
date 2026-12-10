ALTER TYPE "CashAdvanceEntryKind" ADD VALUE 'SETTLED';

ALTER TABLE "CashAdvanceEntry" ADD CONSTRAINT "CashAdvanceEntry_settlement_check"
CHECK ("kind"::text <> 'SETTLED' OR (
    "amount" > 0 AND num_nonnulls("forTaskId", "forClientId", "costId", "taskId", "expenseId") = 0
));

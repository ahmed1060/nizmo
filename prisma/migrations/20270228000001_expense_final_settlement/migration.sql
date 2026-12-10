ALTER TABLE "FinalSettlement" ADD COLUMN "expenseReimbursementAmount" DECIMAL(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE "FinalSettlement" ADD CONSTRAINT "FinalSettlement_expense_reimbursement" CHECK ("expenseReimbursementAmount" >= 0);

ALTER TABLE "Expense" ADD COLUMN "finalSettlementId" TEXT;
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_finalSettlementId_fkey"
    FOREIGN KEY ("finalSettlementId") REFERENCES "FinalSettlement"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
CREATE INDEX "Expense_finalSettlementId_idx" ON "Expense"("finalSettlementId");

ALTER TABLE "Expense" DROP CONSTRAINT "Expense_payslip";
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_payslip" CHECK (
    (("payslipYear" IS NULL) = ("payslipMonth" IS NULL))
    AND (COALESCE("payWay" = 'PAYSLIP', false) = ("payslipYear" IS NOT NULL))
    AND ("payslipMonth" IS NULL OR "payslipMonth" BETWEEN 1 AND 12)
    AND ("payslipYear" IS NULL OR "payslipYear" BETWEEN 2000 AND 9999)
    AND ("status" <> 'APPROVED' OR "payWay" IS NULL OR "payWay" IN ('PAYSLIP', 'SETTLEMENT'))
);
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_final_settlement" CHECK (
    (COALESCE("payWay" = 'SETTLEMENT', false) = ("finalSettlementId" IS NOT NULL))
    AND ("finalSettlementId" IS NULL OR "status" IN ('APPROVED', 'PAID'))
);

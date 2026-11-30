-- An expense paid back on the next payslip (LATER_CHANGES_PLAN.md §7.25,
-- 25b-2): the payroll month it's added to, kept from Pay back until that
-- month's payroll is approved. Additive: both columns may be null.
ALTER TABLE "Expense" ADD COLUMN "payslipYear" INTEGER;
ALTER TABLE "Expense" ADD COLUMN "payslipMonth" INTEGER;

-- What the schema can't say: a month exactly when it's paid back on a
-- payslip, a real one; and one approved has no way yet, or is waiting for
-- its payslip.
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_payslip" CHECK (
    (("payslipYear" IS NULL) = ("payslipMonth" IS NULL))
    AND (COALESCE("payWay" = 'PAYSLIP', false) = ("payslipYear" IS NOT NULL))
    AND ("payslipMonth" IS NULL OR "payslipMonth" BETWEEN 1 AND 12)
    AND ("payslipYear" IS NULL OR "payslipYear" BETWEEN 2000 AND 9999)
    AND ("status" <> 'APPROVED' OR "payWay" IS NULL OR "payWay" = 'PAYSLIP')
);

-- A month's payroll reads its company's, waiting for a payslip.
CREATE INDEX "Expense_payslip_waiting_idx" ON "Expense"("companyId", "payslipYear", "payslipMonth") WHERE "payWay" = 'PAYSLIP' AND "paidAt" IS NULL;

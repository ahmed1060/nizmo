-- A salary advance at a contract's end (LATER_CHANGES_PLAN.md §7.5, step 5b):
-- only adds. On the salary advance, what the contract's end picked, the
-- settlement it was ended with, and what that took of it; on the settlement,
-- what it took of salary advances and what stays owed on them.
CREATE TYPE "SalaryAdvanceAtEnd" AS ENUM ('TAKEN', 'KEPT');

ALTER TABLE "SalaryAdvance"
    ADD COLUMN "atEnd" "SalaryAdvanceAtEnd",
    ADD COLUMN "atEndSettlementId" TEXT,
    ADD COLUMN "atEndTaken" DECIMAL(12,2);

-- All three or none, only on an approved one; what the settlements took is
-- never below nothing nor above the salary advance.
ALTER TABLE "SalaryAdvance" ADD CONSTRAINT "SalaryAdvance_at_end" CHECK (
    ("atEnd" IS NULL) = ("atEndSettlementId" IS NULL)
    AND ("atEnd" IS NULL) = ("atEndTaken" IS NULL)
    AND ("atEnd" IS NULL OR ("status" = 'APPROVED' AND "atEndTaken" >= 0 AND "atEndTaken" <= "amount"))
);

ALTER TABLE "FinalSettlement"
    ADD COLUMN "salaryAdvanceTakenAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN "salaryAdvanceOwedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;

ALTER TABLE "FinalSettlement" ADD CONSTRAINT "FinalSettlement_salary_advances" CHECK (
    "salaryAdvanceTakenAmount" >= 0 AND "salaryAdvanceOwedAmount" >= 0
);

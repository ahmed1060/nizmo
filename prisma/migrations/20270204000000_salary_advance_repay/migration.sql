-- Paying back a salary advance (LATER_CHANGES_PLAN.md §7.5, step 4): only
-- adds. How many of its installments are taken, one a month as each month's
-- payroll is approved, and when the last was. What's paid back is worked out
-- from them, as the installments are (lib/salary-advance.ts).
ALTER TABLE "SalaryAdvance"
    ADD COLUMN "installmentsPaid" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "repaidAt" TIMESTAMP(3);

-- Never more than its months, only on an approved one, and repaid exactly
-- when all of them are taken.
ALTER TABLE "SalaryAdvance" ADD CONSTRAINT "SalaryAdvance_repaying" CHECK (
    "installmentsPaid" BETWEEN 0 AND "months"
    AND ("installmentsPaid" = 0 OR "status" = 'APPROVED')
    AND (("repaidAt" IS NOT NULL) = ("installmentsPaid" = "months"))
);

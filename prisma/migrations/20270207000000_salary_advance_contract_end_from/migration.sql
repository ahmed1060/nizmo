-- The installment a final settlement took a salary advance from (LATER_CHANGES_PLAN.md §7.5, step 5b; Codex review
-- on PR 455). Payslips took the ones before it, so the card's Paid back doesn't count what the settlement took as
-- installments too, as one settled early keeps "settledFrom". Only added: one taken before it has none, and is read
-- as before.
ALTER TABLE "SalaryAdvance" ADD COLUMN "atEndFrom" INTEGER;

-- Only on one a final settlement took, and within its months.
ALTER TABLE "SalaryAdvance" ADD CONSTRAINT "SalaryAdvance_at_end_from" CHECK (
    "atEndFrom" IS NULL OR ("atEnd" = 'TAKEN' AND "atEndFrom" BETWEEN 1 AND "months")
);

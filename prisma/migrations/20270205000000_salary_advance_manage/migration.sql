-- Managing a salary advance (LATER_CHANGES_PLAN.md §7.5, step 5a, PR 454):
-- only adds. How one was settled early, when, and from which installment;
-- and the payroll month its next installment is moved to.
CREATE TYPE "SalaryAdvanceSettleBy" AS ENUM ('CASH', 'BANK_TRANSFER', 'PAYROLL');

ALTER TABLE "SalaryAdvance"
    ADD COLUMN "settleBy" "SalaryAdvanceSettleBy",
    ADD COLUMN "settledAt" TIMESTAMP(3),
    ADD COLUMN "settledFrom" INTEGER,
    ADD COLUMN "movedYear" INTEGER,
    ADD COLUMN "movedMonth" INTEGER;

-- Settled all at once or not at all, only an approved one, from an
-- installment within its months; received in cash or by bank transfer, it's
-- repaid then, and by payroll, once that month is approved. Moved with a
-- month of 1 to 12, both or neither, never before its first installment's.
ALTER TABLE "SalaryAdvance" ADD CONSTRAINT "SalaryAdvance_managing" CHECK (
    ("settleBy" IS NULL) = ("settledAt" IS NULL)
    AND ("settleBy" IS NULL) = ("settledFrom" IS NULL)
    AND ("settleBy" IS NULL OR ("status" = 'APPROVED' AND "settledFrom" BETWEEN 1 AND "months"))
    AND ("settleBy" IS NULL OR "settleBy" = 'PAYROLL' OR "repaidAt" IS NOT NULL)
    AND ("movedYear" IS NULL) = ("movedMonth" IS NULL)
    AND ("movedMonth" IS NULL OR ("movedMonth" BETWEEN 1 AND 12 AND "movedYear" * 12 + "movedMonth" >= "firstYear" * 12 + "firstMonth"))
);

-- The built-in Admin role's new grant, lib/permissions/built-in.ts row for
-- row, and its holders reload their grants once. Run again, it changes nothing
-- but the version.
INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
SELECT r."id", g."permission", g."scope"::"PermissionScope"
FROM "Role" r
JOIN (VALUES
    ('ADMIN', 'salary_advances.manage', 'COMPANY')
) AS g("builtIn", "permission", "scope") ON r."builtIn"::text = g."builtIn"
ON CONFLICT ("roleId", "permission") DO NOTHING;

UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now() WHERE "builtIn" = 'ADMIN';

-- Approving a salary advance (LATER_CHANGES_PLAN.md §7.5, step 3b, PR 452):
-- only adds. What was asked is kept beside the months and first installment
-- approved, filled in for those already asked for; how an approved one is
-- paid out; when it was decided, by whom, and why it was rejected.
CREATE TYPE "SalaryAdvancePayMethod" AS ENUM ('CASH', 'BANK_TRANSFER');

ALTER TABLE "SalaryAdvance"
    ADD COLUMN "askedMonths" INTEGER,
    ADD COLUMN "askedFirstYear" INTEGER,
    ADD COLUMN "askedFirstMonth" INTEGER,
    ADD COLUMN "payMethod" "SalaryAdvancePayMethod",
    ADD COLUMN "decidedAt" TIMESTAMP(3),
    ADD COLUMN "decidedById" TEXT,
    ADD COLUMN "rejectionReason" TEXT;

-- Each one there, as it was asked, since none is decided yet.
UPDATE "SalaryAdvance" SET "askedMonths" = "months", "askedFirstYear" = "firstYear", "askedFirstMonth" = "firstMonth" WHERE "askedMonths" IS NULL;

-- Whoever decided it may leave; what they decided stays.
ALTER TABLE "SalaryAdvance" ADD CONSTRAINT "SalaryAdvance_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Decided exactly when approved or rejected; paid some way exactly when
-- approved; a reason only for one rejected; what was asked within asking's own
-- range.
ALTER TABLE "SalaryAdvance" ADD CONSTRAINT "SalaryAdvance_decision" CHECK (
    (("status" IN ('APPROVED', 'REJECTED')) = ("decidedAt" IS NOT NULL))
    AND (("status" = 'APPROVED') = ("payMethod" IS NOT NULL))
    AND ("rejectionReason" IS NULL OR ("status" = 'REJECTED' AND length("rejectionReason") BETWEEN 1 AND 300))
    AND ("askedMonths" IS NULL OR "askedMonths" BETWEEN 1 AND 24)
    AND ("askedFirstMonth" IS NULL OR "askedFirstMonth" BETWEEN 1 AND 12)
);

-- The built-in Admin role's new grant, lib/permissions/built-in.ts row for
-- row, and its holders reload their grants once. Run again, it changes nothing
-- but the version.
INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
SELECT r."id", g."permission", g."scope"::"PermissionScope"
FROM "Role" r
JOIN (VALUES
    ('ADMIN', 'salary_advances.approve', 'COMPANY')
) AS g("builtIn", "permission", "scope") ON r."builtIn"::text = g."builtIn"
ON CONFLICT ("roleId", "permission") DO NOTHING;

UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now() WHERE "builtIn" = 'ADMIN';

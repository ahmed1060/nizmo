-- Recurring client fees (LATER_CHANGES_PLAN.md §7.61): a fee charged to a
-- client on a schedule, approved once, then added on its day by itself.
CREATE TABLE "ClientFeeSchedule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "companyId" TEXT NOT NULL REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "clientId" TEXT NOT NULL REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "purpose" TEXT NOT NULL,
    "nameEntryId" TEXT REFERENCES "ListEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "amount" DECIMAL(12,2) NOT NULL CHECK ("amount" > 0),
    "everyMonths" INTEGER NOT NULL CHECK ("everyMonths" IN (0, 1, 3, 6, 12)),
    "dayOfMonth" INTEGER NOT NULL CHECK ("dayOfMonth" BETWEEN 1 AND 28),
    "startMonth" DATE NOT NULL CHECK (EXTRACT(DAY FROM "startMonth") = 1),
    "nextDueOn" DATE,
    "createdById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "approvedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "approvedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "stoppedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ClientFeeSchedule_one_decision" CHECK ("approvedAt" IS NULL OR "rejectedAt" IS NULL)
);
CREATE INDEX "ClientFeeSchedule_companyId_createdAt_idx" ON "ClientFeeSchedule"("companyId", "createdAt");
CREATE INDEX "ClientFeeSchedule_clientId_idx" ON "ClientFeeSchedule"("clientId");
CREATE INDEX "ClientFeeSchedule_nextDueOn_idx" ON "ClientFeeSchedule"("nextDueOn");
ALTER TABLE "ClientFeeSchedule" ENABLE ROW LEVEL SECURITY;

-- Each addition is a client expense row: no expense, the fee charged. The
-- month is added once, whatever runs twice.
ALTER TABLE "ClientExpense" ADD COLUMN "feeScheduleId" TEXT REFERENCES "ClientFeeSchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "ClientExpense_feeScheduleId_spentOn_key" ON "ClientExpense"("feeScheduleId", "spentOn");
-- An expense of 0 only on a fee's own row.
ALTER TABLE "ClientExpense" DROP CONSTRAINT IF EXISTS "ClientExpense_amount_check";
ALTER TABLE "ClientExpense" ADD CONSTRAINT "ClientExpense_amount_check"
    CHECK ("amount" > 0 OR ("amount" = 0 AND "feeScheduleId" IS NOT NULL AND "fee" > 0));

-- Approve recurring fees, a permission of its own. Every role that approves
-- client expenses company-wide is given it (the built-in Admin among them), so
-- nobody loses what they could approve; an Admin can take it away after.
WITH approving AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT g."roleId", 'client_fees.approve', g."scope"
    FROM "RoleGrant" g
    WHERE g."permission" = 'client_expenses.approve' AND g."scope" = 'COMPANY'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM approving);

UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || jsonb_build_array(jsonb_build_object('permission', 'client_fees.approve', 'scope', 'COMPANY')),
    "updatedAt" = now()
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'client_expenses.approve' AND e->>'scope' = 'COMPANY')
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'client_fees.approve');

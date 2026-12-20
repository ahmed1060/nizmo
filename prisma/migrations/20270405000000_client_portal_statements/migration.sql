-- Null receipt choice identifies legacy copies. Their original print data is retained.
ALTER TABLE "IssuedClientStatement"
    ADD COLUMN "issuedById" TEXT,
    ADD COLUMN "withReceipts" BOOLEAN,
    ADD COLUMN "view" TEXT NOT NULL DEFAULT 'every' CHECK ("view" IN ('every', 'name')),
    ADD COLUMN "approvedAt" TIMESTAMP(3),
    ADD COLUMN "approvedById" TEXT,
    ADD COLUMN "unapprovedAt" TIMESTAMP(3),
    ADD COLUMN "unapprovedById" TEXT,
    ADD COLUMN "unapprovedReason" TEXT;

ALTER TABLE "ClientExpense" ADD COLUMN "issuedStatementId" TEXT
    REFERENCES "IssuedClientStatement"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

UPDATE "ClientExpense" AS expense
SET "issuedStatementId" = (
    SELECT copy."id"
    FROM "IssuedClientStatement" AS copy
    WHERE copy."clientId" = expense."clientId" AND copy."issuedAt" = expense."issuedAt"
    -- In a timestamp tie, prefer the copy that actually names this charge.
    ORDER BY EXISTS (
        SELECT FROM jsonb_array_elements(copy."statement"->'charges') AS charge
        WHERE charge->>'id' = expense."id" AND charge ? 'clientExpense'
    ) DESC, copy."id"
    LIMIT 1
)
WHERE expense."issuedAt" IS NOT NULL;

CREATE INDEX "ClientExpense_issuedStatementId_idx" ON "ClientExpense"("issuedStatementId");

WITH granted AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT role."id", permission, 'COMPANY'
    FROM "Role" AS role
    CROSS JOIN (VALUES ('client_statements.approve'), ('client_statements.delete')) AS defaults(permission)
    WHERE role."builtIn" = 'ADMIN'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM granted);

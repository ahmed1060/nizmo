BEGIN;
ALTER TABLE "ClientSection"
    ADD COLUMN "sharedWithClientAt" TIMESTAMP(3),
    ADD COLUMN "sharedById" TEXT;

WITH granted AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT "roleId", 'records.share', 'COMPANY'
    FROM "RoleGrant"
    WHERE "permission" = 'records.edit'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM granted);
COMMIT;

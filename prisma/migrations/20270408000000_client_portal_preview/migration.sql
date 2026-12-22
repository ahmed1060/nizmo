BEGIN;
WITH granted AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT "roleId", 'client_portal.preview', 'COMPANY'
    FROM "RoleGrant"
    WHERE "permission" = 'client_accounts.view'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM granted);
COMMIT;

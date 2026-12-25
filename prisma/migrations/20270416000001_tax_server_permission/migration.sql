-- Set up the tax server (TAX_SERVER_PLAN.md), for the companies there before
-- it, lib/permissions/built-in.ts row for row: the built-in Admin role only,
-- for the whole company. It opens nothing until the Super Admin lets a
-- company set its own up. A role holding it keeps it as it is.
WITH given AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT r."id", 'tax.manage_server', 'COMPANY'
    FROM "Role" r
    WHERE r."builtIn" = 'ADMIN'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
-- The holders of a role given it reload their grants.
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM given);

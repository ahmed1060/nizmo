-- Hold custody, Use cash accounts and Manage cash accounts
-- (LATER_CHANGES_PLAN.md §7.51), for the companies there before them,
-- lib/permissions/built-in.ts row for row.
--
-- Hold custody goes to every role, for the person's own custody, so nobody
-- loses custody they could be given before. The two cash account ones go to
-- the built-in Admin role only, for the whole company; the owner gives them
-- to any other role in the role editor. A role holding one keeps it as it is.
WITH holding AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT r."id", 'cash_advances.hold', 'OWN'
    FROM "Role" r
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
), accounts AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT r."id", p.permission, 'COMPANY'
    FROM "Role" r
    CROSS JOIN (VALUES ('cash_accounts.use'), ('cash_accounts.manage')) AS p(permission)
    WHERE r."builtIn" = 'ADMIN'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
-- The holders of a role given any reload their grants.
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM holding UNION SELECT "roleId" FROM accounts);

-- The Super Admin's role templates: every one may hold custody.
UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || jsonb_build_array(jsonb_build_object('permission', 'cash_advances.hold', 'scope', 'OWN')),
    "updatedAt" = now()
WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'cash_advances.hold');

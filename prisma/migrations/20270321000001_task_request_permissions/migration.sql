-- Create task requests and Approve task requests (LATER_CHANGES_PLAN.md §7.50),
-- for the companies there before them, lib/permissions/built-in.ts row for row.
--
-- Create goes to every role, for the person's own requests: anyone could send
-- a General request, which task requests replace. Approve goes to the built-in
-- Admin role only, for the whole company; the owner gives it to any other role
-- in the role editor. A role holding either already keeps it as it is.
WITH given AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT r."id", 'task_requests.create', 'OWN'
    FROM "Role" r
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
), approving AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT r."id", 'task_requests.approve', 'COMPANY'
    FROM "Role" r
    WHERE r."builtIn" = 'ADMIN'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
-- The holders of a role given either reload their grants.
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM given UNION SELECT "roleId" FROM approving);

-- The Super Admin's role templates: every one may ask.
UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || jsonb_build_array(jsonb_build_object('permission', 'task_requests.create', 'scope', 'OWN')),
    "updatedAt" = now()
WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'task_requests.create');

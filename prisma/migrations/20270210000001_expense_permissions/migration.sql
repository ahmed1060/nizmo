-- Expenses, a cost with no task, three permissions of their own
-- (LATER_CHANGES_PLAN.md §7.25): as the owner decided on 29 November, every
-- role is given Add own expenses, so everyone can until it's unticked; every
-- role holding Pay task costs is given Approve expenses at the scope it holds
-- that at, the team or the whole company; and those holding it for the whole
-- company are given Pay expenses too, which is for the company only. The
-- holders of each role it changes reload their grants once. Run again, it
-- changes nothing.
WITH own AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT r."id", 'expenses.add_own', 'OWN' FROM "Role" r
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
), approving AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT g."roleId", 'expenses.approve', g."scope"
    FROM "RoleGrant" g WHERE g."permission" = 'tasks.pay'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
), paying AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT g."roleId", 'expenses.pay', g."scope"
    FROM "RoleGrant" g WHERE g."permission" = 'tasks.pay' AND g."scope" = 'COMPANY'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM own UNION SELECT "roleId" FROM approving UNION SELECT "roleId" FROM paying);

-- Each role template, so a role made from it later has them too. Once: a
-- template naming one already is left as it is for that one.
UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || jsonb_build_array(jsonb_build_object('permission', 'expenses.add_own', 'scope', 'OWN')),
    "updatedAt" = now()
WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'expenses.add_own');

UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || (
        SELECT jsonb_agg(jsonb_build_object('permission', 'expenses.approve', 'scope', e->>'scope'))
        FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'tasks.pay'
    ),
    "updatedAt" = now()
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'tasks.pay')
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'expenses.approve');

UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || jsonb_build_array(jsonb_build_object('permission', 'expenses.pay', 'scope', 'COMPANY')),
    "updatedAt" = now()
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'tasks.pay' AND e->>'scope' = 'COMPANY')
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'expenses.pay');

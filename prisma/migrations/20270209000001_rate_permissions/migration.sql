-- Rating finished work, two permissions of their own (LATER_CHANGES_PLAN.md
-- §7.6): tasks.rate and obligations.rate. As the owner decided on 29
-- November, every role holding Review submitted tasks is given Rate tasks,
-- and every role holding Approve or reject obligations is given Rate
-- obligations, each at the scope it holds the other at, the team or the whole
-- company, so whoever decides the work rates it until it's unticked; the
-- built-in roles among them. The holders of each role it changes reload their
-- grants once. Run again, it changes nothing.
WITH given AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT g."roleId", 'tasks.rate', g."scope"
    FROM "RoleGrant" g WHERE g."permission" = 'tasks.review'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
), given_obligations AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT g."roleId", 'obligations.rate', g."scope"
    FROM "RoleGrant" g WHERE g."permission" = 'obligations.approve'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM given UNION SELECT "roleId" FROM given_obligations);

-- Each role template naming either, so a role made from it later rates too, at
-- the same scope. Once: a template naming it already is left as it is.
UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || (
        SELECT jsonb_agg(jsonb_build_object('permission', 'tasks.rate', 'scope', e->>'scope'))
        FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'tasks.review'
    ),
    "updatedAt" = now()
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'tasks.review')
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'tasks.rate');

UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || (
        SELECT jsonb_agg(jsonb_build_object('permission', 'obligations.rate', 'scope', e->>'scope'))
        FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'obligations.approve'
    ),
    "updatedAt" = now()
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'obligations.approve')
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'obligations.rate');

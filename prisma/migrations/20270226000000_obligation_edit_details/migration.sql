-- Let roles edit details at the same scope as their existing Reassign obligations grant.
WITH given AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT g."roleId", 'obligations.edit_details', g."scope"
    FROM "RoleGrant" g WHERE g."permission" = 'obligations.edit'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM given);

-- Each role template naming Reassign obligations, so a role made from it
-- later can edit their details too, at the same scope. Once.
UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || (
        SELECT jsonb_agg(jsonb_build_object('permission', 'obligations.edit_details', 'scope', e->>'scope'))
        FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'obligations.edit'
    ),
    "updatedAt" = now()
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'obligations.edit')
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'obligations.edit_details');

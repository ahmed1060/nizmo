-- Pick a client's responsible accountant (LATER_CHANGES_PLAN.md §7.43), a
-- permission of its own, apart from Edit clients. Every role holding Edit
-- clients is given it, at the same scope, so nobody loses what they do today;
-- an Admin can then take either away from a role on its own.
WITH picking AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT g."roleId", 'clients.pick_accountant', g."scope"
    FROM "RoleGrant" g
    WHERE g."permission" = 'clients.edit'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
-- The holders of a role given it reload their grants.
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM picking);

-- The Super Admin's role templates: each one with Edit clients picks too.
UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || jsonb_build_array(jsonb_build_object(
        'permission', 'clients.pick_accountant',
        'scope', (SELECT e->>'scope' FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'clients.edit' LIMIT 1))),
    "updatedAt" = now()
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'clients.edit')
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'clients.pick_accountant');

-- Moving an obligation along, a permission of its own (LATER_CHANGES_PLAN.md
-- §7.33, 33c-1; ROLES_PLAN.md's permission table): obligations.move, apart from
-- obligations.edit, which is now Reassign obligations. Moving it along is back
-- to Pending, archived, completed for someone deleted, and taking off files
-- someone else added, which handing it on included until now. Every role
-- holding Reassign obligations is given it, at the scope it holds that at, the
-- team or the whole company, so nothing anyone can do changes until a company
-- unticks one; the built-in Admin and Team Leader roles among them. The
-- holders of each role it changes reload their grants once. Run again, it
-- changes nothing.
WITH given AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT g."roleId", 'obligations.move', g."scope"
    FROM "RoleGrant" g WHERE g."permission" = 'obligations.edit'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM given);

-- Each role template naming Reassign obligations, so a role made from it later
-- moves them along too, at the same scope. Once: a template naming it already
-- is left as it is.
UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || (
        SELECT jsonb_agg(jsonb_build_object('permission', 'obligations.move', 'scope', e->>'scope'))
        FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'obligations.edit'
    ),
    "updatedAt" = now()
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'obligations.edit')
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'obligations.move');

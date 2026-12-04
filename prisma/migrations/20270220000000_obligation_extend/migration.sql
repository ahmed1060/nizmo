-- Extending an obligation's deadline (LATER_CHANGES_PLAN.md §7.34, 34a-1).
-- The deadline as set stays; an extension is kept beside it, null until
-- extended, and is the date that counts for overdue and the lock. Additive.
ALTER TABLE "Obligation" ADD COLUMN IF NOT EXISTS "extendedTo" TIMESTAMP(3);

-- Extend obligations' deadlines, a permission of its own: every role holding
-- Move obligations along is given it, at the scope it holds that at, the team
-- or the whole company; the built-in Admin and Team Leader roles among them.
-- The holders of each role it changes reload their grants once. Run again, it
-- changes nothing.
WITH given AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT g."roleId", 'obligations.extend', g."scope"
    FROM "RoleGrant" g WHERE g."permission" = 'obligations.move'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM given);

-- Each role template naming Move obligations along, so a role made from it
-- later extends them too, at the same scope. Once.
UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || (
        SELECT jsonb_agg(jsonb_build_object('permission', 'obligations.extend', 'scope', e->>'scope'))
        FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'obligations.move'
    ),
    "updatedAt" = now()
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'obligations.move')
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'obligations.extend');

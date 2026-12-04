-- Extending a task's deadline (LATER_CHANGES_PLAN.md §7.34, 34a-2).
-- The deadline as set stays; an extension is kept beside it, null until
-- extended, and is the date that counts for overdue and the lock. Additive.
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "extendedTo" TIMESTAMP(3);

-- Extend tasks' deadlines, a permission of its own: every role holding
-- Edit tasks is given it, at the scope it holds that at, the team
-- or the whole company; the built-in Admin and Team Leader roles among them.
-- The holders of each role it changes reload their grants once. Run again, it
-- changes nothing.
WITH given AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT g."roleId", 'tasks.extend', g."scope"
    FROM "RoleGrant" g WHERE g."permission" = 'tasks.edit'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM given);

-- Each role template naming Edit tasks, so a role made from it
-- later extends them too, at the same scope. Once.
UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || (
        SELECT jsonb_agg(jsonb_build_object('permission', 'tasks.extend', 'scope', e->>'scope'))
        FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'tasks.edit'
    ),
    "updatedAt" = now()
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'tasks.edit')
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'tasks.extend');

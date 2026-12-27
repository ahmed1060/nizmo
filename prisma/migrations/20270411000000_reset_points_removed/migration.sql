-- Reset performance points leaves the app (LATER_CHANGES_PLAN.md §7.72,
-- decided by the owner on 2026-12-24): performance is seen over a period
-- instead, so nobody's points are started again. Points and ratings, and the
-- audit log's entries for past resets, are untouched.

-- Its permission (requests.reset_points, code 14) is retired: taken off every
-- role, whose holders reload their grants once, and off every role template.
-- Its code is never handed out again (catalogue.ts, RETIRED).
WITH taken AS (
    DELETE FROM "RoleGrant" WHERE "permission" = 'requests.reset_points'
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now() WHERE "id" IN (SELECT "roleId" FROM taken);

UPDATE "RoleTemplate" t
SET "grants" = COALESCE((
        SELECT jsonb_agg(e) FROM jsonb_array_elements(t."grants"::jsonb) e
        WHERE e->>'permission' <> 'requests.reset_points'
    ), '[]'::jsonb),
    "updatedAt" = now()
WHERE EXISTS (
    SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e
    WHERE e->>'permission' = 'requests.reset_points'
);

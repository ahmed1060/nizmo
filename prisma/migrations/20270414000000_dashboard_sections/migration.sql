-- What a role's Home shows, a permission for each section, held at the scope
-- it counts at (LATER_CHANGES_PLAN.md §7.74, PR 4). Given once to every role
-- there is, by what kind of person it's for: a role made since picks its own.
--
-- They open nothing: Home shows the narrower of the scope here and what the
-- role's other permissions let the person see (lib/permissions/home.ts).
--
-- * Everyone: their own punch, their own week, how their tasks stand, what's
--   overdue and the month's pay: the company's for an Admin, the team's for a
--   Team Leader (pay their own), their own for an Employee.
-- * What needs a decision: Admins and Team Leaders, and any other role that
--   decides something, as far as it decides.
-- * Client records about to expire: who sees records, but an Employee.
-- * Attendance today: who sees others' attendance, as far as they see it.
-- * Top performers: the team's for a Team Leader who sees its performance;
--   otherwise the company's, there for whoever it's shown to.
-- * Day off credit and ratings: everyone but an Admin; the credit for an Admin
--   who asks for leave too.
BEGIN;

CREATE FUNCTION pg_temp.home_sections(base text, held jsonb) RETURNS TABLE (permission text, scope text) LANGUAGE sql AS $$
    WITH decides AS (
        SELECT CASE max(CASE g.value #>> '{}' WHEN 'COMPANY' THEN 3 WHEN 'TEAM' THEN 2 END) WHEN 3 THEN 'COMPANY' WHEN 2 THEN 'TEAM' END AS widest
        FROM jsonb_each(held) g
        WHERE g.key IN (
            'tasks.review', 'tasks.rate', 'tasks.create', 'tasks.extend', 'task_requests.approve',
            'obligations.approve', 'obligations.rate', 'obligations.extend',
            'requests.review', 'profile_requests.review', 'dayoff.approve', 'salary_advances.approve',
            'expenses.approve', 'client_expenses.approve', 'client_fees.approve',
            'attendance.approve_overtime', 'attendance.approve_permissions', 'attendance.approve_missions',
            'attendance.approve_devices', 'attendance.approve_face', 'attendance.correct'
        )
    ), reach AS (
        SELECT CASE base WHEN 'ADMIN' THEN 'COMPANY' WHEN 'TEAM_LEADER' THEN 'TEAM' ELSE 'OWN' END AS scope
    )
    SELECT s.permission, s.scope FROM decides, reach, LATERAL (VALUES
        ('dashboard.punch', 'OWN'),
        ('dashboard.decisions', CASE WHEN base = 'ADMIN' THEN 'COMPANY' WHEN base = 'TEAM_LEADER' THEN coalesce(decides.widest, 'TEAM') ELSE decides.widest END),
        ('dashboard.overdue', reach.scope),
        ('dashboard.my_week', 'OWN'),
        ('dashboard.records', CASE WHEN held ? 'records.view' AND base <> 'EMPLOYEE' THEN 'COMPANY' END),
        ('dashboard.attendance', held ->> 'attendance.view_team'),
        ('dashboard.top_performers', CASE WHEN base = 'TEAM_LEADER' AND held ->> 'employees.view_appraisal' = 'TEAM' THEN 'TEAM' ELSE 'COMPANY' END),
        ('dashboard.task_status', reach.scope),
        ('dashboard.leave', CASE WHEN base <> 'ADMIN' OR held ? 'dayoff.request' THEN 'OWN' END),
        ('dashboard.ratings', CASE WHEN base <> 'ADMIN' THEN 'OWN' END),
        ('dashboard.pay', coalesce(held ->> 'salary.view', 'OWN'))
    ) AS s(permission, scope)
    WHERE s.scope IS NOT NULL
$$;

-- A role holding any of them already has its Home picked, and is left as it is.
WITH roles AS (
    SELECT r."id", r."baseRole"::text AS base, coalesce(jsonb_object_agg(g."permission", g."scope"::text) FILTER (WHERE g."permission" IS NOT NULL), '{}') AS held
    FROM "Role" r LEFT JOIN "RoleGrant" g ON g."roleId" = r."id"
    GROUP BY r."id"
), given AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT roles."id", s.permission, s.scope::"PermissionScope"
    FROM roles, LATERAL pg_temp.home_sections(roles.base, roles.held) s
    WHERE NOT EXISTS (SELECT 1 FROM jsonb_object_keys(roles.held) k WHERE k LIKE 'dashboard.%')
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM given);

-- The Super Admin's role templates, the same way.
UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || (
        SELECT jsonb_agg(jsonb_build_object('permission', s.permission, 'scope', s.scope))
        FROM pg_temp.home_sections(t."baseRole"::text, (
            SELECT coalesce(jsonb_object_agg(e ->> 'permission', e ->> 'scope'), '{}') FROM jsonb_array_elements(t."grants"::jsonb) e
        )) s
    ),
    "updatedAt" = now()
WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e ->> 'permission' LIKE 'dashboard.%');

-- Not left for the rest of the connection, where it would be there already for a second run.
DROP FUNCTION pg_temp.home_sections(text, jsonb);

COMMIT;

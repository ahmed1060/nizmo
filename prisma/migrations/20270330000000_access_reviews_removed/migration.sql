-- Access reviews, role change requests and role requests leave the app, with
-- their data (LATER_CHANGES_PLAN.md §7.59, decided by the owner on
-- 2026-12-14). Who may do what is untouched: roles, their grants and
-- templates stay, and so does giving someone a role directly, apart from the
-- two permissions that only served what left.

-- Answer access reviews (employees.review_access, code 95) and Request a role
-- (employees.request_role, code 10) are retired: taken off every role, whose
-- holders reload their grants once, and off every role template. Their codes
-- are never handed out again (catalogue.ts, RETIRED).
WITH taken AS (
    DELETE FROM "RoleGrant" WHERE "permission" IN ('employees.review_access', 'employees.request_role')
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now() WHERE "id" IN (SELECT "roleId" FROM taken);

UPDATE "RoleTemplate" t
SET "grants" = COALESCE((
        SELECT jsonb_agg(e) FROM jsonb_array_elements(t."grants"::jsonb) e
        WHERE e->>'permission' NOT IN ('employees.review_access', 'employees.request_role')
    ), '[]'::jsonb),
    "updatedAt" = now()
WHERE EXISTS (
    SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e
    WHERE e->>'permission' IN ('employees.review_access', 'employees.request_role')
);

-- Their notices, which led to pages and requests that are gone.
DELETE FROM "Notification" WHERE "type" IN (
    'ROLE_ACCESS_REVIEW', 'ROLE_CHANGE_FOR_SUPER_ADMIN', 'ROLE_CHANGE_DONE', 'ROLE_CHANGE_DECLINED',
    'ROLE_CHANGE_ASKED', 'ROLE_CHANGE_APPROVED', 'ROLE_CHANGE_REJECTED', 'ROLE_CHANGE_WAITING'
);

-- The role request reminder's last run.
DELETE FROM "JobHeartbeat" WHERE "job" IN ('access-reviews', 'role-requests');

-- The tables, the company's three access review settings and the enums.
DROP TABLE IF EXISTS "AccessReviewLine";
DROP TABLE IF EXISTS "AccessReview";
DROP TABLE IF EXISTS "RoleChangeRequest";
DROP TABLE IF EXISTS "RoleRequest";

ALTER TABLE "Company"
    DROP COLUMN IF EXISTS "accessReviewEnabled",
    DROP COLUMN IF EXISTS "accessReviewMonths",
    DROP COLUMN IF EXISTS "accessReviewNextAt";

DROP TYPE IF EXISTS "AccessReviewDecision";
DROP TYPE IF EXISTS "AccessReviewStatus";
DROP TYPE IF EXISTS "RoleChangeRequestStatus";
DROP TYPE IF EXISTS "RoleRequestStatus";

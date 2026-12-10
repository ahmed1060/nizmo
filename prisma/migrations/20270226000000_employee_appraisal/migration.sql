ALTER TABLE "Company"
    ADD COLUMN "employeeAppraisal" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "appraisalTopForEveryone" BOOLEAN NOT NULL DEFAULT false;

-- Inherit the wider rating grant when both are held.
WITH given AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT "roleId", 'employees.view_appraisal', max("scope")
    FROM "RoleGrant"
    WHERE "permission" IN ('tasks.rate', 'obligations.rate')
    GROUP BY "roleId"
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM given);

UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || jsonb_build_array(jsonb_build_object(
    'permission', 'employees.view_appraisal',
    'scope', (
        SELECT max((e->>'scope')::"PermissionScope")::text
        FROM jsonb_array_elements(t."grants"::jsonb) e
        WHERE e->>'permission' IN ('tasks.rate', 'obligations.rate')
    )
)), "updatedAt" = now()
WHERE EXISTS (
    SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e
    WHERE e->>'permission' IN ('tasks.rate', 'obligations.rate')
)
AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e
    WHERE e->>'permission' = 'employees.view_appraisal'
);

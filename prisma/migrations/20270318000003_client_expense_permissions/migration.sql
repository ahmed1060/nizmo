-- Record client expenses and Approve client expenses, permissions of their own
-- (LATER_CHANGES_PLAN.md §7.46). Each goes, for the whole company, to whoever
-- could do it before, so nobody gains or loses anything:
--   record:  Set charges, or Add own expenses with every client to see;
--   approve: Approve expenses and View charges, both for the whole company.
WITH given AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT g."roleId", 'client_expenses.record', 'COMPANY'
    FROM "RoleGrant" g
    WHERE g."permission" = 'charges.set'
       OR (g."permission" = 'expenses.add_own' AND EXISTS (
            SELECT 1 FROM "RoleGrant" c
            WHERE c."roleId" = g."roleId" AND c."permission" = 'clients.view' AND c."scope" = 'COMPANY'))
    GROUP BY g."roleId"
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
), approving AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT a."roleId", 'client_expenses.approve', 'COMPANY'
    FROM "RoleGrant" a
    JOIN "RoleGrant" v ON v."roleId" = a."roleId" AND v."permission" = 'charges.view' AND v."scope" = 'COMPANY'
    WHERE a."permission" = 'expenses.approve' AND a."scope" = 'COMPANY'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM given UNION SELECT "roleId" FROM approving);

-- The same for the Super Admin's role templates.
UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || jsonb_build_array(jsonb_build_object('permission', 'client_expenses.record', 'scope', 'COMPANY')),
    "updatedAt" = now()
WHERE (
    EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'charges.set')
    OR (EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'expenses.add_own')
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'clients.view' AND e->>'scope' = 'COMPANY'))
)
AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'client_expenses.record');

UPDATE "RoleTemplate" t
SET "grants" = t."grants"::jsonb || jsonb_build_array(jsonb_build_object('permission', 'client_expenses.approve', 'scope', 'COMPANY')),
    "updatedAt" = now()
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'expenses.approve' AND e->>'scope' = 'COMPANY')
AND EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'charges.view' AND e->>'scope' = 'COMPANY')
AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."grants"::jsonb) e WHERE e->>'permission' = 'client_expenses.approve');

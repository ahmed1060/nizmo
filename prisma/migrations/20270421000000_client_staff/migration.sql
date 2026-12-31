-- Who sees which clients (CLIENTS_PLAN.md §9.2). Only adds: an empty table,
-- and a permission for the built-in Admin. No client, person or other role
-- changes.

-- Whoever works on a client beside its responsible accountant.
CREATE TABLE "ClientStaff" (
    "clientId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientStaff_pkey" PRIMARY KEY ("clientId", "userId")
);

CREATE INDEX "ClientStaff_userId_idx" ON "ClientStaff"("userId");

ALTER TABLE "ClientStaff" ADD CONSTRAINT "ClientStaff_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClientStaff" ADD CONSTRAINT "ClientStaff_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Closed to the public API, as every table is (0_init).
ALTER TABLE "ClientStaff" ENABLE ROW LEVEL SECURITY;

-- See all clients: the built-in Admin role only. Everyone else sees the
-- clients they're on until the owner gives it to their role.
WITH given AS (
    INSERT INTO "RoleGrant" ("roleId", "permission", "scope")
    SELECT r."id", 'clients.view_all', 'COMPANY'
    FROM "Role" r
    WHERE r."builtIn" = 'ADMIN'
    ON CONFLICT ("roleId", "permission") DO NOTHING
    RETURNING "roleId"
)
-- The holders of a role given it reload their grants.
UPDATE "Role" SET "version" = "version" + 1, "updatedAt" = now()
WHERE "id" IN (SELECT "roleId" FROM given);

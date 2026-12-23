-- The audit log's base (LATER_CHANGES_PLAN.md §7.66, PR 4). Only adds: five
-- columns, all empty, and their two indexes. No entry already there changes,
-- and the code live while this runs, which knows none of them, still works.
--
-- companyId names the company an entry is about, with no foreign key: the
-- entry outlives a company that's deleted, as it does its own item.
-- rollbackOfId is the entry a rollback undid: unique, so none is undone
-- twice, and with no foreign key, as the one it undid is pruned first.
ALTER TABLE "AuditLog"
    ADD COLUMN "companyId" TEXT,
    ADD COLUMN "before" JSONB,
    ADD COLUMN "after" JSONB,
    ADD COLUMN "links" JSONB,
    ADD COLUMN "rollbackOfId" TEXT;

CREATE INDEX "AuditLog_companyId_createdAt_idx" ON "AuditLog"("companyId", "createdAt");
CREATE UNIQUE INDEX "AuditLog_rollbackOfId_key" ON "AuditLog"("rollbackOfId");

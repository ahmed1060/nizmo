-- Renewing an expired record (LATER_CHANGES_PLAN.md §7.62): a task request
-- linked to the record, the task made from it linked too, and the record
-- left awaiting issue when its task is handed in before the document is.
ALTER TABLE "ClientNote" ADD COLUMN "awaitingIssueAt" TIMESTAMP(3);
-- The files a renewal replaced, kept with the record.
ALTER TABLE "ClientNote" ADD COLUMN "earlierFiles" TEXT;

ALTER TABLE "TaskRequest" ADD COLUMN "recordId" TEXT REFERENCES "ClientNote"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "TaskRequest_recordId_idx" ON "TaskRequest"("recordId");

ALTER TABLE "Task" ADD COLUMN "recordId" TEXT REFERENCES "ClientNote"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Task" ADD COLUMN "renewalSettledAt" TIMESTAMP(3);
CREATE INDEX "Task_recordId_idx" ON "Task"("recordId");

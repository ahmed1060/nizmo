CREATE TYPE "TaskRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

ALTER TABLE "Task"
    ADD COLUMN "fees" DECIMAL(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN "expectedCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    ADD CONSTRAINT "Task_reference_amounts" CHECK ("fees" >= 0 AND "expectedCost" >= 0);

CREATE TABLE "TaskRequest" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "status" "TaskRequestStatus" NOT NULL DEFAULT 'PENDING',
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "clientId" TEXT,
    "fees" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "expectedCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "original" JSONB NOT NULL,
    "clientName" TEXT,
    "clientNameAr" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "rejectionReason" TEXT,
    "createdTaskId" TEXT,
    "taskCreatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TaskRequest_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TaskRequest_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TaskRequest_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "TaskRequest_createdTaskId_fkey" FOREIGN KEY ("createdTaskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "TaskRequest_amounts" CHECK ("fees" >= 0 AND "expectedCost" >= 0),
    CONSTRAINT "TaskRequest_decision" CHECK (
        (("status" = 'PENDING') = ("decidedAt" IS NULL))
        AND (("status" = 'REJECTED') = ("rejectionReason" IS NOT NULL))
        AND ("rejectionReason" IS NULL OR length(trim("rejectionReason")) > 0)
        AND ("taskCreatedAt" IS NULL OR "status" = 'APPROVED')
        AND ("createdTaskId" IS NULL OR "taskCreatedAt" IS NOT NULL)
    )
);
CREATE UNIQUE INDEX "TaskRequest_createdTaskId_key" ON "TaskRequest"("createdTaskId");
CREATE INDEX "TaskRequest_companyId_status_createdAt_idx" ON "TaskRequest"("companyId", "status", "createdAt");
CREATE INDEX "TaskRequest_requesterId_createdAt_idx" ON "TaskRequest"("requesterId", "createdAt");
CREATE INDEX "TaskRequest_clientId_idx" ON "TaskRequest"("clientId");

ALTER TABLE "TaskRequest" ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER "live_requests_inserted" AFTER INSERT ON "TaskRequest"
    REFERENCING NEW TABLE AS live_new FOR EACH STATEMENT EXECUTE FUNCTION live_requests_changed();
CREATE TRIGGER "live_requests_updated" AFTER UPDATE ON "TaskRequest"
    REFERENCING OLD TABLE AS live_old NEW TABLE AS live_new FOR EACH STATEMENT EXECUTE FUNCTION live_requests_changed();
CREATE TRIGGER "live_requests_deleted" AFTER DELETE ON "TaskRequest"
    REFERENCING OLD TABLE AS live_old FOR EACH STATEMENT EXECUTE FUNCTION live_requests_changed();

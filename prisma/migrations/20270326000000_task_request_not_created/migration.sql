-- §7.50, the approved mockup (canvas KwRyaaZ6ZfZ7yeWRRX5TAf): an approved
-- task request nobody will make a task for can be closed as Not created,
-- with a reason, by whoever may make its task.
ALTER TABLE "TaskRequest"
    ADD COLUMN "closedAt" TIMESTAMP(3),
    ADD COLUMN "closedById" TEXT,
    ADD COLUMN "closeReason" TEXT,
    ADD CONSTRAINT "TaskRequest_closed_check"
        CHECK ("closedAt" IS NULL OR ("status" = 'APPROVED' AND "taskCreatedAt" IS NULL AND "closeReason" IS NOT NULL));

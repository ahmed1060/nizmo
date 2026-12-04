-- Asking for more time (LATER_CHANGES_PLAN.md §7.34, 34b): its person asks
-- for days on their own obligation, or task (34b-2), once its deadline has
-- passed; whoever may extend it decides. Only adds: a table and its status,
-- empty until someone asks.
CREATE TYPE "DeadlineRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

CREATE TABLE "DeadlineRequest" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "obligationId" TEXT,
    "taskId" TEXT,
    "days" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "DeadlineRequestStatus" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "extendedTo" TIMESTAMP(3),
    "withdrawnAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeadlineRequest_pkey" PRIMARY KEY ("id")
);

-- The company's by status, as the Requests page reads them; a person's.
CREATE INDEX "DeadlineRequest_companyId_status_idx" ON "DeadlineRequest"("companyId", "status");
CREATE INDEX "DeadlineRequest_userId_status_idx" ON "DeadlineRequest"("userId", "status");
CREATE INDEX "DeadlineRequest_obligationId_idx" ON "DeadlineRequest"("obligationId");
CREATE INDEX "DeadlineRequest_taskId_idx" ON "DeadlineRequest"("taskId");
-- One waiting at a time, for each person on each piece of work, even asked twice at once.
CREATE UNIQUE INDEX "DeadlineRequest_one_waiting_obligation" ON "DeadlineRequest"("userId", "obligationId") WHERE "status" = 'PENDING' AND "obligationId" IS NOT NULL;
CREATE UNIQUE INDEX "DeadlineRequest_one_waiting_task" ON "DeadlineRequest"("userId", "taskId") WHERE "status" = 'PENDING' AND "taskId" IS NOT NULL;

-- Gone with the person, the company, or the work; whoever decided it, once
-- deleted, leaves it decided.
ALTER TABLE "DeadlineRequest" ADD CONSTRAINT "DeadlineRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DeadlineRequest" ADD CONSTRAINT "DeadlineRequest_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DeadlineRequest" ADD CONSTRAINT "DeadlineRequest_obligationId_fkey" FOREIGN KEY ("obligationId") REFERENCES "Obligation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DeadlineRequest" ADD CONSTRAINT "DeadlineRequest_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DeadlineRequest" ADD CONSTRAINT "DeadlineRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- What the schema can't say: for exactly one piece of work, 1 to 30 days, a
-- reason of 1 to 500 characters, and withdrawn exactly when it's withdrawn.
ALTER TABLE "DeadlineRequest" ADD CONSTRAINT "DeadlineRequest_figures" CHECK (
    (("obligationId" IS NULL) <> ("taskId" IS NULL))
    AND "days" BETWEEN 1 AND 30
    AND length("reason") BETWEEN 1 AND 500
    AND (("status" = 'WITHDRAWN') = ("withdrawnAt" IS NOT NULL))
);

-- Every table has Row Level Security on (DATABASE_SETUP.md).
ALTER TABLE "DeadlineRequest" ENABLE ROW LEVEL SECURITY;

-- The Requests page and the count on Requests in the side bar draw
-- themselves again when one is asked for, withdrawn or decided, as for every
-- other kind (prisma/migrations/20261210000000_live_requests).
CREATE TRIGGER "live_requests_inserted" AFTER INSERT ON "DeadlineRequest"
    REFERENCING NEW TABLE AS live_new FOR EACH STATEMENT EXECUTE FUNCTION live_requests_changed();
CREATE TRIGGER "live_requests_updated" AFTER UPDATE ON "DeadlineRequest"
    REFERENCING OLD TABLE AS live_old NEW TABLE AS live_new FOR EACH STATEMENT EXECUTE FUNCTION live_requests_changed();
CREATE TRIGGER "live_requests_deleted" AFTER DELETE ON "DeadlineRequest"
    REFERENCING OLD TABLE AS live_old FOR EACH STATEMENT EXECUTE FUNCTION live_requests_changed();

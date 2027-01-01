-- The signs of a fake location sent from a task (LATER_CHANGES_PLAN.md
-- §7.83), a trial that only watches. Only adds: an empty table, and two
-- switches of the Super Admin's: Google's and Apple's check, on, and showing
-- the signs on a task's page, off. No task, location or attendance changes.
CREATE TABLE "TaskLocationSign" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "platform" "PhonePlatform",
    "mocked" BOOLEAN,
    "verified" BOOLEAN,
    "proofReason" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "accuracyMeters" DOUBLE PRECISION,
    "ip" TEXT,
    "browserSigns" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskLocationSign_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TaskLocationSign_taskId_userId_sentAt_key" ON "TaskLocationSign"("taskId", "userId", "sentAt");
CREATE INDEX "TaskLocationSign_companyId_sentAt_idx" ON "TaskLocationSign"("companyId", "sentAt");
CREATE INDEX "TaskLocationSign_userId_idx" ON "TaskLocationSign"("userId");

ALTER TABLE "TaskLocationSign" ADD CONSTRAINT "TaskLocationSign_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaskLocationSign" ADD CONSTRAINT "TaskLocationSign_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaskLocationSign" ADD CONSTRAINT "TaskLocationSign_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Closed to the public API, as every table is (0_init).
ALTER TABLE "TaskLocationSign" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "SystemSettings" ADD COLUMN "taskLocationAppCheck" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SystemSettings" ADD COLUMN "showTaskLocationSigns" BOOLEAN NOT NULL DEFAULT false;

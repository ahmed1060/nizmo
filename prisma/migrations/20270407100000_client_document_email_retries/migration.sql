BEGIN;
CREATE TABLE "DocumentReminderEmail" (
    "id" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "sharedAt" TIMESTAMP(3) NOT NULL,
    "expiryDate" TIMESTAMP(3) NOT NULL,
    "reminderDays" INTEGER NOT NULL,
    "claimedAt" TIMESTAMP(3),
    CONSTRAINT "DocumentReminderEmail_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DocumentReminderEmail_recordId_fkey"
        FOREIGN KEY ("recordId") REFERENCES "ClientNote" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DocumentReminderEmail_clientAccountId_fkey"
        FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "DocumentReminderEmail_recordId_clientAccountId_key"
    ON "DocumentReminderEmail" ("recordId", "clientAccountId");
CREATE INDEX "DocumentReminderEmail_clientAccountId_idx" ON "DocumentReminderEmail" ("clientAccountId");
CREATE INDEX "DocumentReminderEmail_expiryDate_id_idx" ON "DocumentReminderEmail" ("expiryDate", "id");
ALTER TABLE "DocumentReminderEmail" ENABLE ROW LEVEL SECURITY;
COMMIT;

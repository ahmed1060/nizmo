BEGIN;

ALTER TABLE "ClientAccount"
  ADD COLUMN "emailNotifications" BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE "Notification"
  ADD COLUMN "clientAccountId" TEXT REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Environments may already have the old two-recipient constraint. Install
-- the same three-recipient invariant for all of them and validate old data.
ALTER TABLE "Notification"
  DROP CONSTRAINT IF EXISTS "Notification_recipient_exactly_one",
  ADD CONSTRAINT "Notification_recipient_exactly_one"
    CHECK (num_nonnulls("userId", "superAdminId", "clientAccountId") = 1);

CREATE INDEX "Notification_clientAccountId_read_idx"
  ON "Notification" ("clientAccountId", "read");

COMMIT;

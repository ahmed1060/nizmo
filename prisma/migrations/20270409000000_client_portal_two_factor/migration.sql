BEGIN;
ALTER TABLE "ClientAccount"
    ADD COLUMN "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "mfaSecret" TEXT,
    ADD CONSTRAINT "ClientAccount_mfa_consistent" CHECK ("mfaEnabled" = ("mfaSecret" IS NOT NULL));
ALTER TABLE "Company" ADD COLUMN "clientMfaRequired" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TrustedDevice"
    ADD COLUMN "clientAccountId" TEXT REFERENCES "ClientAccount"(id) ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "TrustedDevice_client_owner_exclusive" CHECK (
        "clientAccountId" IS NULL OR ("userId" IS NULL AND "superAdminId" IS NULL)
    );
CREATE INDEX "TrustedDevice_clientAccountId_idx" ON "TrustedDevice"("clientAccountId");
COMMIT;

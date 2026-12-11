CREATE TYPE "CashAccountMovementKind" AS ENUM ('OPENING', 'TOP_UP', 'ADJUSTMENT', 'CUSTODY', 'REVERSAL');
ALTER TABLE "CashAdvanceEntry"
    ADD COLUMN "fundingKey" TEXT,
    ADD COLUMN "fundingSignature" TEXT,
    ADD COLUMN "fundingSource" TEXT,
    ADD COLUMN "transferTitle" TEXT,
    ADD COLUMN "fundingReversedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "CashAdvanceEntry_fundingKey_key" ON "CashAdvanceEntry" ("fundingKey");

CREATE TABLE "CashAccount" (
    "id" TEXT PRIMARY KEY,
    "companyId" TEXT NOT NULL REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "name" TEXT NOT NULL,
    "balance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "CashAccount_companyId_name_key" ON "CashAccount" ("companyId", "name");

CREATE TABLE "CashAccountRole" (
    "accountId" TEXT NOT NULL REFERENCES "CashAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "roleId" TEXT NOT NULL REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    PRIMARY KEY ("accountId", "roleId")
);
CREATE INDEX "CashAccountRole_roleId_idx" ON "CashAccountRole" ("roleId");

CREATE TABLE "CashAccountMovement" (
    "id" TEXT PRIMARY KEY,
    "sequence" SERIAL NOT NULL,
    "accountId" TEXT NOT NULL REFERENCES "CashAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "kind" "CashAccountMovementKind" NOT NULL,
    "title" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "balanceAfter" DECIMAL(12,2) NOT NULL,
    "recorderId" TEXT NOT NULL,
    "recorderName" TEXT,
    "recipientId" TEXT,
    "recipientName" TEXT,
    "custodyEntryId" TEXT,
    "reversesId" TEXT REFERENCES "CashAccountMovement"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CashAccountMovement_sign" CHECK (
        ("kind" <> 'TOP_UP' OR "amount" > 0)
        AND ("kind" <> 'CUSTODY' OR ("amount" < 0 AND "custodyEntryId" IS NOT NULL))
        AND ("kind" <> 'REVERSAL' OR ("amount" > 0 AND "reversesId" IS NOT NULL))
    )
);
CREATE UNIQUE INDEX "CashAccountMovement_custodyEntryId_key" ON "CashAccountMovement" ("custodyEntryId");
CREATE UNIQUE INDEX "CashAccountMovement_reversesId_key" ON "CashAccountMovement" ("reversesId");
CREATE UNIQUE INDEX "CashAccountMovement_sequence_key" ON "CashAccountMovement" ("sequence");
CREATE INDEX "CashAccountMovement_accountId_sequence_idx" ON "CashAccountMovement" ("accountId", "sequence");

ALTER TABLE "CashAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CashAccountRole" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CashAccountMovement" ENABLE ROW LEVEL SECURITY;

-- Reuse the custody signal. It carries no amounts, names, or account IDs.
CREATE TRIGGER live_cash_accounts_inserted AFTER INSERT ON "CashAccount"
    REFERENCING NEW TABLE AS live_new FOR EACH STATEMENT EXECUTE FUNCTION live_advances_changed();
CREATE TRIGGER live_cash_accounts_updated AFTER UPDATE ON "CashAccount"
    REFERENCING OLD TABLE AS live_old NEW TABLE AS live_new FOR EACH STATEMENT EXECUTE FUNCTION live_advances_changed();

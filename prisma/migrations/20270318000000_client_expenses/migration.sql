ALTER TABLE "Company" ADD COLUMN "clientExpenseCorrections" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "ClientExpense" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "companyId" TEXT NOT NULL REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "clientId" TEXT NOT NULL REFERENCES "Client"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    "recordedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "amount" DECIMAL(12,2) NOT NULL CHECK ("amount" > 0),
    "fee" DECIMAL(12,2) NOT NULL CHECK ("fee" >= 0),
    "spentOn" DATE NOT NULL,
    "purpose" TEXT NOT NULL,
    "nameEntryId" TEXT REFERENCES "ListEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "details" TEXT,
    "receiptUrl" TEXT,
    "approvedAt" TIMESTAMP(3),
    "collectedAt" TIMESTAMP(3),
    "issuedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ClientExpense_issue_requires_approval" CHECK ("issuedAt" IS NULL OR "approvedAt" IS NOT NULL)
);
CREATE UNIQUE INDEX "ClientExpense_receiptUrl_key" ON "ClientExpense"("receiptUrl");
CREATE INDEX "ClientExpense_clientId_approvedAt_idx" ON "ClientExpense"("clientId", "approvedAt");
CREATE INDEX "ClientExpense_companyId_createdAt_idx" ON "ClientExpense"("companyId", "createdAt");
CREATE INDEX "ClientExpense_recordedById_idx" ON "ClientExpense"("recordedById");

CREATE TABLE "IssuedClientStatement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "clientId" TEXT NOT NULL REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "statement" JSONB NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "receiptUrls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]
);
CREATE INDEX "IssuedClientStatement_receiptUrls_idx" ON "IssuedClientStatement" USING GIN ("receiptUrls");
CREATE UNIQUE INDEX "IssuedClientStatement_clientId_fingerprint_key" ON "IssuedClientStatement"("clientId", "fingerprint");
CREATE INDEX "IssuedClientStatement_clientId_issuedAt_idx" ON "IssuedClientStatement"("clientId", "issuedAt");

ALTER TABLE "ClientExpense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "IssuedClientStatement" ENABLE ROW LEVEL SECURITY;

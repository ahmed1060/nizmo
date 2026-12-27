-- What the office's tax server sent, client by client
-- (TAX_SERVER_BUILD_PLAN.md, Tasks 6 and 7). Only adds: two tables nothing
-- writes until a company's server is set up.
CREATE TYPE "TaxSection" AS ENUM ('CLAIMS', 'LETTERS', 'ALERTS', 'BELL');

-- One for each tax number the server sends, whether or not a client has it.
CREATE TABLE "TaxServerClient" (
    "companyId" TEXT NOT NULL,
    "taxNumberKey" TEXT NOT NULL,
    "taxNumber" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "lastRunId" TEXT NOT NULL,
    "lastSentAt" TIMESTAMP(3) NOT NULL,
    "problems" JSONB NOT NULL DEFAULT '[]',
    "passwordRefusedAt" TIMESTAMP(3),
    "notMatchedToldAt" TIMESTAMP(3),

    CONSTRAINT "TaxServerClient_pkey" PRIMARY KEY ("companyId", "taxNumberKey")
);
ALTER TABLE "TaxServerClient" ADD CONSTRAINT "TaxServerClient_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The day a client's section was last read whole. No row: it never was, so
-- its first arrival is quiet.
CREATE TABLE "ClientTaxSection" (
    "clientId" TEXT NOT NULL,
    "kind" "TaxSection" NOT NULL,
    "companyId" TEXT NOT NULL,
    "readOn" DATE NOT NULL,

    CONSTRAINT "ClientTaxSection_pkey" PRIMARY KEY ("clientId", "kind")
);
CREATE INDEX "ClientTaxSection_companyId_idx" ON "ClientTaxSection"("companyId");
ALTER TABLE "ClientTaxSection" ADD CONSTRAINT "ClientTaxSection_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClientTaxSection" ADD CONSTRAINT "ClientTaxSection_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Read and written by the server alone, as every table is.
ALTER TABLE "TaxServerClient" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientTaxSection" ENABLE ROW LEVEL SECURITY;

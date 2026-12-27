-- The office's tax server (TAX_SERVER_BUILD_PLAN.md, Task 2), and whether a
-- company's own people set it up. Only adds: a table nothing writes yet, and
-- a switch that starts off for every company.
ALTER TABLE "Company" ADD COLUMN "taxServerSetupByCompany" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "TaxServer" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "AgentStatus" NOT NULL DEFAULT 'PENDING',
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "tokenHash" TEXT,
    "hostname" TEXT,
    "version" TEXT,
    "enrolledAt" TIMESTAMP(3),
    "lastHeardAt" TIMESTAMP(3),
    "lastRunId" TEXT,
    "lastRunAt" TIMESTAMP(3),
    "lastRunFailed" INTEGER NOT NULL DEFAULT 0,
    "alertedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,

    CONSTRAINT "TaxServer_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TaxServer_codeHash_key" ON "TaxServer"("codeHash");
CREATE UNIQUE INDEX "TaxServer_tokenHash_key" ON "TaxServer"("tokenHash");
CREATE INDEX "TaxServer_companyId_idx" ON "TaxServer"("companyId");
-- One at a time in a company: revoked ones stay, for the audit log.
CREATE UNIQUE INDEX "TaxServer_one_per_company" ON "TaxServer"("companyId") WHERE "revokedAt" IS NULL;

ALTER TABLE "TaxServer" ADD CONSTRAINT "TaxServer_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Read and written by the server alone, as every table is.
ALTER TABLE "TaxServer" ENABLE ROW LEVEL SECURITY;

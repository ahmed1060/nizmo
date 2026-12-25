-- The Tax Authority's letters, alerts and bell notifications, as the office's
-- tax server sent them (TAX_SERVER_BUILD_PLAN.md, Task 11). Only adds: a table
-- nothing writes until a company chooses its server, and an empty column.
CREATE TABLE "TaxNotice" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "kind" "TaxSection" NOT NULL,
    "number" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "text" TEXT,
    "importance" TEXT,
    "day" DATE,
    "fileReady" BOOLEAN NOT NULL DEFAULT false,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "visibleAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaxNotice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TaxNotice_clientId_kind_number_key" ON "TaxNotice"("clientId", "kind", "number");
CREATE INDEX "TaxNotice_clientId_day_idx" ON "TaxNotice"("clientId", "day");
CREATE INDEX "TaxNotice_companyId_idx" ON "TaxNotice"("companyId");
ALTER TABLE "TaxNotice" ADD CONSTRAINT "TaxNotice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaxNotice" ADD CONSTRAINT "TaxNotice_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Read and written by the server alone, as every table is.
ALTER TABLE "TaxNotice" ENABLE ROW LEVEL SECURITY;

-- The claim staff were told couldn't be read, so they're told of it once.
ALTER TABLE "TaxServerClient" ADD COLUMN "claimTold" TEXT;

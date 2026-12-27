-- Company reports, the base (LATER_CHANGES_PLAN.md §7.73, PR 2). Only adds:
-- two switches with their defaults, and one empty table. No company, person or
-- role changes, and the code live while this runs, which knows none of them,
-- still works. Both switches' defaults are constants, so no row is rewritten.
--
-- The company's switch is off to start, so no report goes to anyone until it's
-- turned on. A person's own is on, and stops the email alone.
ALTER TABLE "Company" ADD COLUMN "companyReportsOn" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "companyReportEmails" BOOLEAN NOT NULL DEFAULT true;

CREATE TYPE "CompanyReportKind" AS ENUM ('WEEKLY', 'MONTHLY');

-- One person's copy of one report: that it went out, by email or not, and
-- whether they've opened it. Never what it said.
CREATE TABLE "CompanyReportCopy" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "CompanyReportKind" NOT NULL,
    "periodStart" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "emailClaimedAt" TIMESTAMP(3),
    "emailedAt" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3),

    CONSTRAINT "CompanyReportCopy_pkey" PRIMARY KEY ("id")
);

-- Once for each person, however often the job runs.
CREATE UNIQUE INDEX "CompanyReportCopy_companyId_userId_kind_periodStart_key" ON "CompanyReportCopy"("companyId", "userId", "kind", "periodStart");
CREATE INDEX "CompanyReportCopy_userId_idx" ON "CompanyReportCopy"("userId");

ALTER TABLE "CompanyReportCopy" ADD CONSTRAINT "CompanyReportCopy_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CompanyReportCopy" ADD CONSTRAINT "CompanyReportCopy_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Closed to the public API, as every table is (0_init).
ALTER TABLE "CompanyReportCopy" ENABLE ROW LEVEL SECURITY;

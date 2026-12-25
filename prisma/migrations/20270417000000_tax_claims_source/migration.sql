-- Where a company's clients' tax claims come from (TAX_SERVER_BUILD_PLAN.md,
-- Task 4). Only adds: every company stays on the bookmark's file.
CREATE TYPE "TaxClaimsSource" AS ENUM ('BOOKMARK', 'OFFICE_SERVER');
ALTER TABLE "Company" ADD COLUMN "taxClaimsSource" "TaxClaimsSource" NOT NULL DEFAULT 'BOOKMARK';

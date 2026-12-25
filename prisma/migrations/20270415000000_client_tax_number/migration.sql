-- A client's number on the tax portal (TAX_SERVER_BUILD_PLAN.md, Task 1), so
-- what the office's tax server sends finds its client. Only adds two empty
-- columns: no row changes, and the code live while this runs, which knows
-- neither, still works.
ALTER TABLE "Client" ADD COLUMN "taxNumber" TEXT, ADD COLUMN "taxNumberKey" TEXT;

-- One client's in a company. Clients without one are never alike to it.
CREATE UNIQUE INDEX "Client_companyId_taxNumberKey_key" ON "Client"("companyId", "taxNumberKey");

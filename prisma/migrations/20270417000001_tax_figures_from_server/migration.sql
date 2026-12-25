-- Whether a client's figures were sent by the office's tax server
-- (TAX_SERVER_BUILD_PLAN.md, Task 5). Only adds: all there now were uploaded.
ALTER TABLE "ClientTaxPosition" ADD COLUMN "fromServer" BOOLEAN NOT NULL DEFAULT false;

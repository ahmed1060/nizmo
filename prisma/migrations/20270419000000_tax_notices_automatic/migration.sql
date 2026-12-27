-- Whether what the Tax Authority sends reaches a client's people by itself, a
-- choice for each kind (TAX_SERVER_BUILD_PLAN.md, Task 14). Only adds, and
-- what's kept already stays as it is: staff only until someone shows it.
ALTER TABLE "Company" ADD COLUMN "taxLettersAutomatic" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Company" ADD COLUMN "taxAlertsAutomatic" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Company" ADD COLUMN "taxBellAutomatic" BOOLEAN NOT NULL DEFAULT true;

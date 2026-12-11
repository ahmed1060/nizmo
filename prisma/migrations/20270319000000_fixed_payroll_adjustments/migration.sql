ALTER TABLE "SalaryAdjustment"
    ADD COLUMN "unit" TEXT NOT NULL DEFAULT 'DAYS',
    ADD CONSTRAINT "SalaryAdjustment_supported_unit" CHECK ("unit" = 'DAYS' OR ("unit" = 'EGP' AND "source" = 'MANUAL'));

ALTER TABLE "SalaryRecord"
    ADD COLUMN "fixedBonus" DECIMAL(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN "fixedDeduction" DECIMAL(12, 2) NOT NULL DEFAULT 0;

ALTER TABLE "PayslipLine" ADD COLUMN "adjustmentDays" DECIMAL(12, 2);

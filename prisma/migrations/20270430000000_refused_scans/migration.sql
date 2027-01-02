-- The scans refused from an office's agent, each with why, for the agent's
-- card (ATTENDANCE_PLAN.md §17.15). Only adds: an empty table. No scan
-- stored, and nothing that counts in attendance or pay, changes.
CREATE TABLE "AttendanceRefusedScan" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "deviceId" TEXT,
    "scanKey" TEXT NOT NULL,
    "serialNumber" TEXT,
    "userNumber" TEXT,
    "punchAtLocal" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "lockedMonth" TEXT,
    "sent" TEXT,
    "firstAt" TIMESTAMP(3) NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceRefusedScan_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AttendanceRefusedScan_companyId_scanKey_key" ON "AttendanceRefusedScan"("companyId", "scanKey");
CREATE INDEX "AttendanceRefusedScan_agentId_lastAt_idx" ON "AttendanceRefusedScan"("agentId", "lastAt");
CREATE INDEX "AttendanceRefusedScan_deviceId_idx" ON "AttendanceRefusedScan"("deviceId");
CREATE INDEX "AttendanceRefusedScan_lastAt_idx" ON "AttendanceRefusedScan"("lastAt");

ALTER TABLE "AttendanceRefusedScan" ADD CONSTRAINT "AttendanceRefusedScan_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceRefusedScan" ADD CONSTRAINT "AttendanceRefusedScan_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AttendanceAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceRefusedScan" ADD CONSTRAINT "AttendanceRefusedScan_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "AttendanceDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Closed to the public API, as every table is (0_init).
ALTER TABLE "AttendanceRefusedScan" ENABLE ROW LEVEL SECURITY;

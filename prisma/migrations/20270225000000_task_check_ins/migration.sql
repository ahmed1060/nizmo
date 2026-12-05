-- A task's check-in as attendance (LATER_CHANGES_PLAN.md §7.24, 24a). Additive:
-- a punch source of its own, the task a punch came from, and the company's
-- switch, off unless turned on.
ALTER TYPE "PunchSource" ADD VALUE IF NOT EXISTS 'TASK';

ALTER TABLE "AttendancePunch" ADD COLUMN "taskId" TEXT;
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_taskId_fkey"
    FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "AttendancePunch_taskId_idx" ON "AttendancePunch"("taskId");

ALTER TABLE "Company" ADD COLUMN "taskCheckInsCount" BOOLEAN NOT NULL DEFAULT false;

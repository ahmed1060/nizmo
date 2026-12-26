-- Device notifications, the base (LATER_CHANGES_PLAN.md §7.76, PR 1). Only
-- adds: a company's switch with its default, and two empty tables. No
-- company, person or role changes, and the code live while this runs, which
-- knows none of them, still works. The default is a constant, so no row is
-- rewritten.
--
-- Off to start, so nothing reaches a device until a company turns it on.
ALTER TABLE "Company" ADD COLUMN "deviceNoticesOn" BOOLEAN NOT NULL DEFAULT false;

-- A browser somebody turned notifications on in: theirs alone, while the
-- session they turned it on from lasts.
CREATE TABLE "NoticeDevice" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "superAdminId" TEXT,
    "clientAccountId" TEXT,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "label" TEXT,
    "sid" TEXT NOT NULL,
    "sessionVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NoticeDevice_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "NoticeDevice_owner_exactly_one" CHECK (num_nonnulls("userId", "superAdminId", "clientAccountId") = 1)
);

-- A browser is one person's at a time: whoever turns it on there next takes it.
CREATE UNIQUE INDEX "NoticeDevice_endpoint_key" ON "NoticeDevice"("endpoint");
CREATE INDEX "NoticeDevice_userId_idx" ON "NoticeDevice"("userId");
CREATE INDEX "NoticeDevice_superAdminId_idx" ON "NoticeDevice"("superAdminId");
CREATE INDEX "NoticeDevice_clientAccountId_idx" ON "NoticeDevice"("clientAccountId");

ALTER TABLE "NoticeDevice" ADD CONSTRAINT "NoticeDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NoticeDevice" ADD CONSTRAINT "NoticeDevice_superAdminId_fkey" FOREIGN KEY ("superAdminId") REFERENCES "SuperAdmin"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NoticeDevice" ADD CONSTRAINT "NoticeDevice_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What somebody chose for all their devices. No row is the defaults: every
-- kind, and quiet from 10 PM to 8 AM. In minutes from midnight.
CREATE TABLE "NoticeChoice" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "superAdminId" TEXT,
    "kindsOff" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "quietOn" BOOLEAN NOT NULL DEFAULT true,
    "quietFrom" INTEGER NOT NULL DEFAULT 1320,
    "quietTo" INTEGER NOT NULL DEFAULT 480,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NoticeChoice_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "NoticeChoice_owner_exactly_one" CHECK (num_nonnulls("userId", "superAdminId") = 1),
    CONSTRAINT "NoticeChoice_quiet_in_a_day" CHECK ("quietFrom" BETWEEN 0 AND 1439 AND "quietTo" BETWEEN 0 AND 1439)
);

CREATE UNIQUE INDEX "NoticeChoice_userId_key" ON "NoticeChoice"("userId");
CREATE UNIQUE INDEX "NoticeChoice_superAdminId_key" ON "NoticeChoice"("superAdminId");

ALTER TABLE "NoticeChoice" ADD CONSTRAINT "NoticeChoice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NoticeChoice" ADD CONSTRAINT "NoticeChoice_superAdminId_fkey" FOREIGN KEY ("superAdminId") REFERENCES "SuperAdmin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Closed to the public API, as every table is (0_init).
ALTER TABLE "NoticeDevice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "NoticeChoice" ENABLE ROW LEVEL SECURITY;

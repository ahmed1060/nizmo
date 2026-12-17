-- A task request's fees and expected cost may be left empty while it waits
-- (product owner, 2026-12-14): the boxes show 0 only as a placeholder, and a
-- real 0 is written when the request is approved. Existing rows keep their
-- amounts; the TaskRequest_amounts check still holds, as NULL passes it.
ALTER TABLE "TaskRequest"
    ALTER COLUMN "fees" DROP NOT NULL,
    ALTER COLUMN "fees" DROP DEFAULT,
    ALTER COLUMN "expectedCost" DROP NOT NULL,
    ALTER COLUMN "expectedCost" DROP DEFAULT;

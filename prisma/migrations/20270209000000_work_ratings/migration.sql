-- Rating finished work (LATER_CHANGES_PLAN.md §7.6; DESIGN.md §5.5): once a
-- task or an obligation is done, each person on it is given 1 to 10 points for
-- their part, with tags and a note. Only adds: a status, two columns false on
-- every task and obligation already there, so work approved before finishes as
-- it did, a company setting, and two tables, empty until someone's rated.

-- Between approved or paid and Completed. An obligation's status is text.
ALTER TYPE "TaskStatus" ADD VALUE IF NOT EXISTS 'AWAITING_RATING';

-- Work approved from now on is rated: its points come from the ratings.
ALTER TABLE "Task" ADD COLUMN "ratingDue" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Obligation" ADD COLUMN "ratingDue" BOOLEAN NOT NULL DEFAULT false;

-- What people see of their own ratings: their points, with the tags and the
-- note, unless the company changes it.
ALTER TABLE "Company" ADD COLUMN "ratingDetailsShown" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "WorkRating" (
    "id" TEXT NOT NULL,
    "taskId" TEXT,
    "obligationId" TEXT,
    "userId" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "note" TEXT,
    "ratedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkRating_pkey" PRIMARY KEY ("id")
);

-- One for each person on a piece of work; a person's own, by when.
CREATE UNIQUE INDEX "WorkRating_taskId_userId_key" ON "WorkRating"("taskId", "userId");
CREATE UNIQUE INDEX "WorkRating_obligationId_userId_key" ON "WorkRating"("obligationId", "userId");
CREATE INDEX "WorkRating_userId_createdAt_idx" ON "WorkRating"("userId", "createdAt");

-- Gone with the work and with the person; kept when whoever rated is deleted.
ALTER TABLE "WorkRating" ADD CONSTRAINT "WorkRating_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkRating" ADD CONSTRAINT "WorkRating_obligationId_fkey" FOREIGN KEY ("obligationId") REFERENCES "Obligation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkRating" ADD CONSTRAINT "WorkRating_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkRating" ADD CONSTRAINT "WorkRating_ratedById_fkey" FOREIGN KEY ("ratedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- What the schema can't say, as lib/rating.ts checks it: a task's or an
-- obligation's, never both; 1 to 10 points; a note for 4 or fewer, and none
-- longer than 1,000; the tags that go with the points.
ALTER TABLE "WorkRating" ADD CONSTRAINT "WorkRating_one_work" CHECK (("taskId" IS NULL) <> ("obligationId" IS NULL));
ALTER TABLE "WorkRating" ADD CONSTRAINT "WorkRating_points" CHECK ("points" BETWEEN 1 AND 10);
ALTER TABLE "WorkRating" ADD CONSTRAINT "WorkRating_note" CHECK (
    ("note" IS NULL OR char_length("note") BETWEEN 1 AND 1000)
    AND ("points" > 4 OR "note" IS NOT NULL)
);
ALTER TABLE "WorkRating" ADD CONSTRAINT "WorkRating_tags" CHECK (
    ("points" >= 7 AND "tags" <@ ARRAY['ON_TIME', 'ACCURATE', 'CLEAR_NOTES', 'GOOD_WITH_CLIENT']::TEXT[])
    OR ("points" < 7 AND "tags" <@ ARRAY['LATE', 'NEEDED_FIXES', 'MISSING_NOTES', 'UNCLEAR_TO_CLIENT']::TEXT[])
);

-- Rate later: who chose it, for which work, for the next morning's reminder.
CREATE TABLE "RatingLater" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "taskId" TEXT,
    "obligationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RatingLater_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RatingLater_userId_taskId_key" ON "RatingLater"("userId", "taskId");
CREATE UNIQUE INDEX "RatingLater_userId_obligationId_key" ON "RatingLater"("userId", "obligationId");

ALTER TABLE "RatingLater" ADD CONSTRAINT "RatingLater_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RatingLater" ADD CONSTRAINT "RatingLater_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RatingLater" ADD CONSTRAINT "RatingLater_obligationId_fkey" FOREIGN KEY ("obligationId") REFERENCES "Obligation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RatingLater" ADD CONSTRAINT "RatingLater_one_work" CHECK (("taskId" IS NULL) <> ("obligationId" IS NULL));

-- Every table has Row Level Security on (DATABASE_SETUP.md).
ALTER TABLE "WorkRating" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RatingLater" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "Company"
    ADD COLUMN "taskRatingOptional" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "obligationRatingOptional" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Task"
    ADD COLUMN "ratingOptional" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "completedUnratedAt" TIMESTAMP(3);

ALTER TABLE "Obligation"
    ADD COLUMN "completedUnratedAt" TIMESTAMP(3);

ALTER TABLE "WorkRating"
    ADD COLUMN "workCompletedAt" TIMESTAMP(3);

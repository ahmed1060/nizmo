ALTER TABLE "Task"
    ADD COLUMN "nestedUnderTaskId" TEXT,
    ADD COLUMN "nestedFinishedAt" TIMESTAMP(3),
    ADD CONSTRAINT "Task_nestedUnderTaskId_fkey"
        FOREIGN KEY ("nestedUnderTaskId") REFERENCES "Task"("id")
        ON DELETE NO ACTION ON UPDATE CASCADE,
    ADD CONSTRAINT "Task_nested_group_root_check"
        CHECK ("nestedUnderTaskId" IS NULL OR ("nestedUnderTaskId" <> "id" AND "nestedFinishedAt" IS NULL));

CREATE INDEX "Task_nestedUnderTaskId_idx" ON "Task"("nestedUnderTaskId");

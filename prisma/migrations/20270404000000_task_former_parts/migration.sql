-- Task transfer in place, part 2: whoever a transfer takes off a task hands
-- in their part (their costs and check-ins on it), a reviewer approves it,
-- and their costs are paid then. Kept by person on the task. Only adds an
-- empty column, so no task changes.
ALTER TABLE "Task" ADD COLUMN "formerParts" JSONB;

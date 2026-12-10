-- A task's comments searched by what they contain (LATER_CHANGES_PLAN.md §7.24,
-- after #487): the Payroll page finds the task check-ins still waiting for a
-- reviewer among a company's tasks without reading every task's comments.
CREATE INDEX IF NOT EXISTS "Task_comments_idx" ON "Task" USING GIN ("comments" jsonb_path_ops);

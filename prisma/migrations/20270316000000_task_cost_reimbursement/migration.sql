ALTER TABLE "Expense" ADD COLUMN "taskCostId" TEXT;
CREATE UNIQUE INDEX "Expense_taskCostId_key" ON "Expense"("taskCostId");
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_taskCostId_fkey"
    FOREIGN KEY ("taskCostId") REFERENCES "TaskCost"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Reimbursing a single cost can leave the task's status and shares untouched.
-- Use the existing company and Super Admin costs signals, without changing
-- the task's updated date or broadcasting payment details.
CREATE FUNCTION live_task_reimbursements_changed() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    companies text[];
BEGIN
    SELECT array_agg(DISTINCT "companyId") INTO companies
    FROM live_new WHERE "taskCostId" IS NOT NULL;
    IF companies IS NOT NULL THEN
        PERFORM live_company_signal('costs', companies);
    END IF;
    RETURN NULL;
END
$$;

CREATE TRIGGER live_task_reimbursements_inserted AFTER INSERT ON "Expense"
    REFERENCING NEW TABLE AS live_new FOR EACH STATEMENT EXECUTE FUNCTION live_task_reimbursements_changed();
CREATE TRIGGER live_task_reimbursements_updated AFTER UPDATE ON "Expense"
    REFERENCING NEW TABLE AS live_new FOR EACH STATEMENT EXECUTE FUNCTION live_task_reimbursements_changed();

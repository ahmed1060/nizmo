-- Task transfer in place: a transfer moves the task itself to its new people,
-- with no copy. Whoever it takes off the task is kept here, so their costs
-- and check-ins stay on it under their names, they're paid for them, and
-- they're rated with everyone else when it's done. Only adds an empty table,
-- so no task changes.
CREATE TABLE "_FormerAssignees" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_FormerAssignees_AB_pkey" PRIMARY KEY ("A","B")
);

CREATE INDEX "_FormerAssignees_B_index" ON "_FormerAssignees"("B");

ALTER TABLE "_FormerAssignees" ADD CONSTRAINT "_FormerAssignees_A_fkey" FOREIGN KEY ("A") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "_FormerAssignees" ADD CONSTRAINT "_FormerAssignees_B_fkey" FOREIGN KEY ("B") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Closed to the public API, as every table is (0_init).
ALTER TABLE "_FormerAssignees" ENABLE ROW LEVEL SECURITY;

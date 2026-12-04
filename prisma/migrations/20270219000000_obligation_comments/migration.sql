-- Comments on an obligation (LATER_CHANGES_PLAN.md §7.33, 33d-1), by anyone
-- who may open it. Only adds: a table, empty until someone comments.
CREATE TABLE "ObligationComment" (
    "id" TEXT NOT NULL,
    "obligationId" TEXT NOT NULL,
    "authorId" TEXT,
    "authorSuperAdminId" TEXT,
    "authorName" TEXT NOT NULL,
    "authorNameAr" TEXT,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ObligationComment_pkey" PRIMARY KEY ("id")
);

-- An obligation's, oldest to newest, as its page reads them.
CREATE INDEX "ObligationComment_obligationId_createdAt_idx" ON "ObligationComment"("obligationId", "createdAt");

-- Gone with the obligation; its writer may go and leave it, their name kept.
ALTER TABLE "ObligationComment" ADD CONSTRAINT "ObligationComment_obligationId_fkey" FOREIGN KEY ("obligationId") REFERENCES "Obligation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ObligationComment" ADD CONSTRAINT "ObligationComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- A Super Admin is kept in their own table, so their comment keeps them here (review on PR 474).
ALTER TABLE "ObligationComment" ADD CONSTRAINT "ObligationComment_authorSuperAdminId_fkey" FOREIGN KEY ("authorSuperAdminId") REFERENCES "SuperAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- What the schema can't say: words, trimmed, 1 to 1000 characters.
ALTER TABLE "ObligationComment" ADD CONSTRAINT "ObligationComment_text_check" CHECK (length(btrim("text")) BETWEEN 1 AND 1000);

-- Every table has Row Level Security on (DATABASE_SETUP.md).
ALTER TABLE "ObligationComment" ENABLE ROW LEVEL SECURITY;

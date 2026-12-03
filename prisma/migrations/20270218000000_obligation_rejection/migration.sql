-- Why an obligation was last rejected, when and by whom (LATER_CHANGES_PLAN.md
-- §7.33, 33c-2): kept on the obligation and shown to its people, who do it
-- again before its deadline; cleared once it's approved. Additive: three
-- empty columns, and the person's key set to null if they're deleted.
ALTER TABLE "Obligation" ADD COLUMN "rejectionReason" TEXT;
ALTER TABLE "Obligation" ADD COLUMN "rejectedAt" TIMESTAMP(3);
ALTER TABLE "Obligation" ADD COLUMN "rejectedById" TEXT;
ALTER TABLE "Obligation" ADD CONSTRAINT "Obligation_rejectedById_fkey" FOREIGN KEY ("rejectedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

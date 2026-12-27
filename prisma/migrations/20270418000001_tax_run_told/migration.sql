-- What staff were told of a client in a run, so a run that sends it in several
-- requests tells them once (TAX_SERVER_PLAN.md §7). Only adds: an empty column.
ALTER TABLE "TaxServerClient" ADD COLUMN "runTold" JSONB;

-- The version label (LATER_CHANGES_PLAN.md §7.27): each release of Nizmo that
-- ran in production, recorded the first time it runs, so the number after the
-- dot counts them by itself. A new table, so nothing already there changes.
-- Row Level Security on, with no policy: only the app reads or writes it.
CREATE TABLE "Release" (
    "seq" SERIAL NOT NULL,
    "sha" TEXT NOT NULL,
    "major" INTEGER NOT NULL,
    "builtAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Release_pkey" PRIMARY KEY ("seq")
);

CREATE UNIQUE INDEX "Release_sha_key" ON "Release"("sha");
CREATE INDEX "Release_major_seq_idx" ON "Release"("major", "seq");

ALTER TABLE "Release" ENABLE ROW LEVEL SECURITY;

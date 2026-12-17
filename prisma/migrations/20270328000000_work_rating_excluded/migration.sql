-- §7.57, the approved mockup "Nizmo: استبعاد التقييم": whoever rates a
-- piece of work may exclude one person's rating. It's kept as 0 of 0, with
-- no tags and no note, and left out of their performance. A rating that
-- isn't excluded keeps its rules: 1 to 10 points, a note for 4 or fewer.
ALTER TABLE "WorkRating" ADD COLUMN "excluded" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "WorkRating" DROP CONSTRAINT "WorkRating_points";
ALTER TABLE "WorkRating" ADD CONSTRAINT "WorkRating_points" CHECK (
    ("excluded" = false AND "points" BETWEEN 1 AND 10)
    OR ("excluded" = true AND "points" = 0 AND cardinality("tags") = 0 AND "note" IS NULL)
);

ALTER TABLE "WorkRating" DROP CONSTRAINT "WorkRating_note";
ALTER TABLE "WorkRating" ADD CONSTRAINT "WorkRating_note" CHECK (
    ("note" IS NULL OR char_length("note") BETWEEN 1 AND 1000)
    AND ("excluded" OR "points" > 4 OR "note" IS NOT NULL)
);

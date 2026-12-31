-- What a section of a client's records holds (CLIENTS_PLAN.md §9.1): documents,
-- each with at least one file, or text records, which have none. Only adds:
-- every section there now holds documents, and its records, their files and
-- their renewals stay as they are.
CREATE TYPE "RecordSectionKind" AS ENUM ('DOCUMENTS', 'TEXT');
ALTER TABLE "ClientSection" ADD COLUMN "kind" "RecordSectionKind" NOT NULL DEFAULT 'DOCUMENTS';

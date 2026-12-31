/**
 * What a section of a client's records holds (CLIENTS_PLAN.md §9.1), as
 * Prisma's RecordSectionKind: documents, each with at least one file, such as
 * licences and contracts, or text records, which have none, such as notes.
 */
export const RECORD_SECTION_KINDS = ["DOCUMENTS", "TEXT"] as const
export type RecordSectionKind = (typeof RECORD_SECTION_KINDS)[number]

/**
 * What a record is saved, moved or renewed with, against the section it's
 * in: a document's at least one file, and a text record's none. A section
 * keeps its kind while it has records (RecordService.renameSection).
 */
export function checkRecordFiles(kind: RecordSectionKind, files: readonly unknown[]) {
    if (kind === "DOCUMENTS" && !files.length) throw new Error("RECORD_FILE_REQUIRED")
    if (kind === "TEXT" && files.length) throw new Error("RECORD_TEXT_NO_FILES")
}

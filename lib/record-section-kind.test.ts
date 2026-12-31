import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { withGrants } from "./permissions/test-actors"

/**
 * What a section of a client's records holds (CLIENTS_PLAN.md §9.1; the owner
 * on 31 December 2026): documents, never saved or renewed without a file, or
 * text records, which have none. Its kind changes only while it's empty.
 * RecordService runs for real on made-up rows; its locks are
 * lib/records.db.test.ts's.
 */

type Section = { id: string; title: string; kind: "DOCUMENTS" | "TEXT"; clientId: string }
type Note = { id: string; content: string; sectionId: string; attachment: string | null; earlierFiles: string | null; expiryDate: Date | null; reminderDays: number | null; awaitingIssueAt: Date | null; createdAt: Date; lastEditedAt: Date | null }

const { db, prisma } = vi.hoisted(() => {
    const db = { sections: [] as Section[], records: [] as Note[], audit: [] as { action: string; opts: any }[] }
    const client = { id: "k1", companyId: "c1", archivedAt: null }
    const section = (id: string) => {
        const found = db.sections.find(s => s.id === id)
        return found ? { ...found, client, sharedWithClientAt: null } : null
    }
    const record = (id: string) => {
        const found = db.records.find(r => r.id === id)
        return found ? { ...found, section: section(found.sectionId) } : null
    }
    const prisma: any = {
        client: { findUnique: async () => client },
        recordSection: {
            findUnique: async ({ where }: any) => section(where.id),
            create: async ({ data }: any) => { const made = { id: `s${db.sections.length + 1}`, ...data }; db.sections.push(made); return made },
            update: async ({ where, data }: any) => Object.assign(db.sections.find(s => s.id === where.id)!, data),
        },
        clientRecord: {
            findUnique: async ({ where }: any) => record(where.id),
            findUniqueOrThrow: async ({ where }: any) => record(where.id),
            count: async ({ where }: any) => db.records.filter(r => r.sectionId === where.sectionId).length,
            create: async ({ data }: any) => {
                const made = { earlierFiles: null, awaitingIssueAt: null, lastEditedAt: null, createdAt: new Date(), ...data, id: `r${db.records.length + 1}` }
                db.records.push(made)
                return record(made.id)
            },
            update: async ({ where, data }: any) => { Object.assign(db.records.find(r => r.id === where.id)!, data); return record(where.id) },
        },
        removedRecordFile: { count: async () => 0 },
        $queryRaw: async (sql: TemplateStringsArray, ...values: any[]) => {
            const text = sql.join("?")
            if (text.includes("pg_advisory")) return [{}]
            if (text.includes('FROM "Client"')) return [{ id: "k1", archived: false }]
            if (text.includes('FROM "ClientSection" WHERE id')) return db.sections.filter(s => s.id === values[0]).map(s => ({ ...s }))
            if (text.includes('FROM "ClientSection" WHERE "clientId"')) return db.sections.filter(s => s.title === values[1]).map(s => ({ ...s }))
            if (text.includes('FROM "ClientNote"')) return db.records.filter(r => r.id === values[0])
            throw new Error(`Not expected: ${text}`)
        },
        $transaction: async (run: any) => run(prisma),
    }
    return { db, prisma }
})
vi.mock("@/lib/prisma", () => ({ prisma }))
vi.mock("@/lib/storage", () => ({ supabase: null }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async (action: string, _entity: string, _id: string, opts: any) => { db.audit.push({ action, opts }) } } }))
vi.mock("@/lib/services/portal-documents.service", () => ({ notifyDocumentChange: async () => {}, addDocumentReminder: async () => {}, remindOfMovedRecord: async () => {} }))

const { RecordService } = await import("./services/record.service")
const admin = { user: withGrants({ id: "a1", role: "ADMIN", companyId: "c1" }) } as any
const url = (name: string) => `https://abc.supabase.co/storage/v1/object/public/app-assets/c1/records/${name}`
const file = (name: string) => ({ url: url(name), name, size: 10 })
const none = { expiryDate: null, reminderDays: null }
const note = (id: string, sectionId: string, more: Partial<Note> = {}) => {
    db.records.push({ id, content: id, sectionId, attachment: null, earlierFiles: null, expiryDate: null, reminderDays: null, awaitingIssueAt: null, createdAt: new Date(), lastEditedAt: null, ...more })
}
const stored = (id: string) => db.records.find(r => r.id === id)!
const kindOf = (id: string) => db.sections.find(s => s.id === id)!.kind

beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://abc.supabase.co"
    db.sections = [
        { id: "licences", title: "Licences", kind: "DOCUMENTS", clientId: "k1" },
        { id: "contracts", title: "Contracts", kind: "DOCUMENTS", clientId: "k1" },
        { id: "notes", title: "Notes", kind: "TEXT", clientId: "k1" },
    ]
    db.records = []
    db.audit = []
})

describe("a new record", () => {
    it("among documents needs a file, and among text records takes none", async () => {
        await expect(RecordService.create(admin, { content: "Licence", files: [], ...none, sectionId: "licences" })).rejects.toThrow("RECORD_FILE_REQUIRED")
        await expect(RecordService.create(admin, { content: "Note", files: [file("a.pdf")], ...none, sectionId: "notes" })).rejects.toThrow("RECORD_TEXT_NO_FILES")
        expect(db.records).toEqual([])
        await RecordService.create(admin, { content: "Licence", files: [file("a.pdf")], ...none, sectionId: "licences" })
        await RecordService.create(admin, { content: "Note", files: [], ...none, sectionId: "notes" })
        expect(db.records.map(r => r.content)).toEqual(["Licence", "Note"])
    })

    it("starts a section of the kind picked with it, or goes by the one of that name already there", async () => {
        await RecordService.create(admin, { content: "Call first", files: [], ...none, clientId: "k1", sectionTitle: "Calls", sectionKind: "TEXT" })
        expect(db.sections.at(-1)).toMatchObject({ title: "Calls", kind: "TEXT" })
        await expect(RecordService.create(admin, { content: "x", files: [], ...none, clientId: "k1", sectionTitle: "Permits" })).rejects.toThrow("RECORD_FILE_REQUIRED")
        await expect(RecordService.create(admin, { content: "x", files: [], ...none, clientId: "k1", sectionTitle: "Licences", sectionKind: "TEXT" })).rejects.toThrow("RECORD_FILE_REQUIRED")
    })
})

describe("an edited record", () => {
    const attachment = JSON.stringify([file("a.pdf")])

    it("among documents keeps at least one file", async () => {
        note("r1", "licences", { attachment })
        await expect(RecordService.update(admin, { id: "r1", content: "Licence", files: [], filesBefore: [url("a.pdf")], ...none })).rejects.toThrow("RECORD_FILE_REQUIRED")
        await RecordService.update(admin, { id: "r1", content: "Licence 2", files: [file("a.pdf")], filesBefore: [url("a.pdf")], ...none })
        expect(stored("r1")).toMatchObject({ content: "Licence 2", attachment })
    })

    it("from before sections had kinds, with no file, stays, and asks for one when it's edited", async () => {
        note("old", "licences")
        await expect(RecordService.update(admin, { id: "old", content: "Old licence", files: [], filesBefore: [], ...none })).rejects.toThrow("RECORD_FILE_REQUIRED")
        await RecordService.update(admin, { id: "old", content: "Old licence", files: [file("b.pdf")], filesBefore: [], ...none })
        expect(stored("old").attachment).toContain("b.pdf")
    })

    it("moves among text records only while no file would be lost", async () => {
        note("r1", "licences", { attachment })
        note("renewed", "licences", { earlierFiles: JSON.stringify([{ ...file("c.pdf"), replacedAt: "2026-11-01T00:00:00Z" }]) })
        note("old", "licences")
        await expect(RecordService.update(admin, { id: "r1", content: "x", files: [], filesBefore: [url("a.pdf")], ...none, sectionId: "notes" })).rejects.toThrow("RECORD_TEXT_NO_FILES")
        await expect(RecordService.update(admin, { id: "renewed", content: "x", files: [], filesBefore: [], ...none, sectionId: "notes" })).rejects.toThrow("RECORD_TEXT_NO_FILES")
        await RecordService.update(admin, { id: "old", content: "x", files: [], filesBefore: [], ...none, sectionId: "notes" })
        expect(stored("old").sectionId).toBe("notes")
        // And back among documents, with a file.
        await expect(RecordService.update(admin, { id: "old", content: "x", files: [], filesBefore: [], ...none, sectionId: "contracts" })).rejects.toThrow("RECORD_FILE_REQUIRED")
    })
})

describe("a renewed record", () => {
    const expiryDate = "2027-12-31"

    it("among documents has a new file, the one before kept, and its text as it was", async () => {
        note("r1", "licences", { attachment: JSON.stringify([file("a.pdf")]), awaitingIssueAt: new Date() })
        await expect(RecordService.completeRenewal(admin, { id: "r1", expiryDate, files: [] })).rejects.toThrow("RECORD_FILE_REQUIRED")
        await RecordService.completeRenewal(admin, { id: "r1", expiryDate, files: [file("b.pdf")], content: "Not this" })
        expect(stored("r1")).toMatchObject({ content: "r1", awaitingIssueAt: null })
        expect(stored("r1").attachment).toContain("b.pdf")
        expect(stored("r1").earlierFiles).toContain("a.pdf")
    })

    it("among text records has its new date and what it reads now, and no file", async () => {
        note("r1", "notes", { awaitingIssueAt: new Date() })
        note("r2", "notes", { awaitingIssueAt: new Date() })
        await expect(RecordService.completeRenewal(admin, { id: "r1", expiryDate, files: [file("b.pdf")] })).rejects.toThrow("RECORD_TEXT_NO_FILES")
        await RecordService.completeRenewal(admin, { id: "r1", expiryDate, files: [], content: "Renewed until 2027" })
        expect(stored("r1")).toMatchObject({ content: "Renewed until 2027", attachment: null, earlierFiles: null, awaitingIssueAt: null })
        expect(db.audit.at(-1)).toMatchObject({ action: "RENEW_NOTE", opts: { before: { content: "r1" }, after: { content: "Renewed until 2027" } } })
        // Its text left as it is.
        await RecordService.completeRenewal(admin, { id: "r2", expiryDate, files: [] })
        expect(stored("r2").content).toBe("r2")
    })
})

describe("a section's kind", () => {
    it("changes while it's empty, and stays once it has a record", async () => {
        await RecordService.renameSection(admin, { id: "contracts", title: "Contracts", kind: "TEXT" })
        expect(kindOf("contracts")).toBe("TEXT")
        expect(db.audit.at(-1)).toMatchObject({ opts: { details: { before: { sectionKind: "DOCUMENTS" }, after: { sectionKind: "TEXT" } } } })
        note("r1", "contracts")
        await expect(RecordService.renameSection(admin, { id: "contracts", title: "Contracts", kind: "DOCUMENTS" })).rejects.toThrow("RECORD_SECTION_KIND_LOCKED")
        expect(kindOf("contracts")).toBe("TEXT")
    })

    it("doesn't stand in the way of renaming one with records", async () => {
        note("r1", "licences", { attachment: JSON.stringify([file("a.pdf")]) })
        await RecordService.renameSection(admin, { id: "licences", title: "Permits" })
        await RecordService.renameSection(admin, { id: "licences", title: "Permits and licences", kind: "DOCUMENTS" })
        expect(db.sections[0]).toMatchObject({ title: "Permits and licences", kind: "DOCUMENTS" })
    })

    it("is documents unless a new one says text", async () => {
        await RecordService.createSection(admin, { clientId: "k1", title: "Leases" })
        await RecordService.createSection(admin, { clientId: "k1", title: "Calls", kind: "TEXT" })
        expect(db.sections.slice(-2).map(s => s.kind)).toEqual(["DOCUMENTS", "TEXT"])
        // And every one there before is documents.
        expect(readFileSync("prisma/migrations/20270420000000_record_section_kind/migration.sql", "utf8")).toContain(`"RecordSectionKind" NOT NULL DEFAULT 'DOCUMENTS'`)
    })
})

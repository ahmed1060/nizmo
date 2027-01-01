import { hasModule, resolveBundles } from "@/lib/features/bundles"
import { companyHasModule, PACKAGE_FACTS } from "./company-package"
import { andSeenClient, ofSeenClients, seenClients, seersOf, seesClient } from "./client-visibility"
import { addDocumentReminder, notifyDocumentChange, remindOfMovedRecord } from "./portal-documents.service"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { noticeRow } from "@/lib/notice-row"
import { clientParam } from "@/lib/notice-names"
import { supabase } from "@/lib/storage"
import { calendarDateStr, endOfDayIn } from "@/lib/time"
import { resolveTimeZone } from "@/lib/timezone"
import { can } from "@/lib/permissions/can"
import { holdersOf } from "@/lib/permissions/holders"
import { changesOf } from "@/lib/audit-changes"
import { mayOpenWaitingTaskRequest, type TaskRequestViewer } from "@/lib/task-request-access"
import type { Permission } from "@/lib/permissions/catalogue"
import { addDays, daysBetween, EXPIRES_SOON_DAYS, expiryDay, expiryRange, expiryState, parseExpiryDay, type ExpiryState, type RecordsFilter } from "@/lib/record-expiry"
import { ownFilePath, parseEarlierFiles, parseRecordFiles, storeEarlierFiles, storeRecordFiles, type EarlierRecordFile, type RecordFile } from "@/lib/record-files"
import type { CreateRecordInput, CreateSectionInput, RenameSectionInput, RenewalInput, UpdateRecordInput } from "@/lib/validations/record.schema"
import type { PersonNames } from "@/lib/names"
import { periodDays } from "@/lib/appraisal-period"
import { lockNotAvailable } from "@/lib/postgres-lock"
import { checkRecordFiles, type RecordSectionKind } from "@/lib/record-sections"

/**
 * A client's records (CLIENTS_PLAN.md §0.2): sections of records, each with
 * text, files, and an optional expiry date with a reminder before it. A
 * section holds documents, each with at least one file, or text records,
 * which have none (§9.1).
 *
 * Records are the company's, not any one person's, so every check is
 * company-wide: see them with records.view; add a section or a record, and
 * edit any record, with records.contribute; rename a section with
 * records.edit; delete with records.delete, which the route confirms with a
 * code first.
 *
 * They're the clients' the person sees (client-visibility.ts), listed,
 * counted, searched and opened. Another company's record, or one of a client
 * they aren't on, is "not found", never "not allowed", so its existence isn't
 * confirmed to anyone who doesn't see it.
 */

type Session = { user: { id: string; role: string; companyId?: string | null; [key: string]: unknown } }

/** "Today" in a company's own time zone: what its records' expiry is measured against. */
export const recordsToday = (timeZone?: string | null) => calendarDateStr(new Date(), resolveTimeZone(timeZone))

/** Each time zone companies are in, as stored, with its "today". */
async function companyDays() {
    const zones = await prisma.company.findMany({ distinct: ["timezone"], select: { timezone: true } })
    return zones.map(z => ({ timezone: z.timezone, today: recordsToday(z.timezone) }))
}

async function companyZone(companyId: string) {
    return (await prisma.company.findUnique({ where: { id: companyId }, select: { timezone: true } }))?.timezone ?? null
}

async function companyToday(companyId: string) {
    return recordsToday(await companyZone(companyId))
}

/**
 * When the first of these zones' days ends, as an instant: a list's expiry
 * badges and filter are of its day, so a page open past it reloads then.
 */
function dayEndsAt(zones: readonly (string | null)[]) {
    const now = new Date()
    const ends = (zones.length ? zones : [null]).map(z => endOfDayIn(now, resolveTimeZone(z)).getTime() + 1)
    return new Date(Math.min(...ends)).toISOString()
}

/** How many clients the Add record picker lists at once; a search by name finds the rest. */
export const CLIENTS_SHOWN = 50

// Each name in Arabic too, shown in the page's language (PR 416).
const PERSON = { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } as const

/**
 * A renewal under way (LATER_CHANGES_PLAN.md §7.62): its request waiting for
 * review, or approved and its task not made yet, or made and not yet handed
 * in. One rejected, closed as Not created, or whose task was deleted is over.
 */
export const OPEN_RENEWAL: Prisma.TaskRequestWhereInput = {
    OR: [
        { status: "PENDING" },
        { status: "APPROVED", closedAt: null, taskCreatedAt: null },
        { status: "APPROVED", closedAt: null, task: { is: { renewalSettledAt: null } } },
    ],
}

/**
 * A renewal's task not yet handed in, counted on its own: its request can be
 * gone with its requester while the task goes on (Codex on PR 558).
 */
export const OPEN_RENEWAL_TASK: Prisma.TaskWhereInput = { renewalSettledAt: null }

/** Where a record's renewal stands, as its list shows it beside the date. */
export type RenewalState = "waiting" | "in_progress" | "awaiting_issue"

const ROW = (withCompany: boolean) => ({
    id: true, content: true, attachment: true, expiryDate: true, reminderDays: true,
    createdAt: true, lastEditedAt: true, awaitingIssueAt: true, earlierFiles: true,
    renewalRequests: { where: OPEN_RENEWAL, select: { id: true, status: true, companyId: true, requesterId: true, requester: { select: { teamLeaderId: true } } }, orderBy: [{ createdAt: "desc" as const }, { id: "asc" as const }], take: 1 },
    renewalTasks: { where: OPEN_RENEWAL_TASK, select: { id: true }, take: 1 },
    createdBy: PERSON, lastEditedBy: PERSON, createdBySuperAdmin: true, lastEditedBySuperAdmin: true,
    section: {
        select: {
            id: true, title: true, kind: true,
            client: { select: { id: true, name: true, nameAr: true, archivedAt: true, ...(withCompany ? { company: { select: { name: true, nameAr: true, timezone: true } } } : {}) } },
        },
    },
}) satisfies Prisma.ClientRecordSelect

type Row = Prisma.ClientRecordGetPayload<{ select: ReturnType<typeof ROW> }>

export type RecordRow = {
    id: string
    content: string
    files: RecordFile[]
    /** Those a renewal replaced, newest first (§7.62). */
    earlierFiles: EarlierRecordFile[]
    renewal: RenewalState | null
    /** Its renewal request waiting for review, for one who may open it; null otherwise. */
    renewalRequestId: string | null
    /** Its client is archived, so no renewal can be asked for it. */
    clientArchived: boolean
    expiryDate: string | null
    expiry: ExpiryState | null
    daysToExpiry?: number
    reminderDays: number | null
    createdAt: Date
    lastEditedAt: Date | null
    createdBy: PersonNames | null
    lastEditedBy: PersonNames | null
    /** Whoever's missing above was a Super Admin; otherwise a user since deleted. */
    createdBySuperAdmin: boolean
    lastEditedBySuperAdmin: boolean
    section: { id: string; title: string; kind: RecordSectionKind }
    client: { id: string; name: string; nameAr: string | null; company?: string }
}

function shape(r: Row, today: string, viewer: TaskRequestViewer): RecordRow {
    const client = r.section.client!
    const request = r.renewalRequests[0]
    return {
        id: r.id,
        content: r.content,
        files: parseRecordFiles(r.attachment),
        earlierFiles: parseEarlierFiles(r.earlierFiles),
        renewal: r.awaitingIssueAt ? "awaiting_issue"
            : r.renewalRequests[0] ? (r.renewalRequests[0].status === "PENDING" ? "waiting" : "in_progress")
                : r.renewalTasks.length ? "in_progress" : null,
        // The badge opens the request for whoever its page lets in (the user's word, PR 558).
        renewalRequestId: !r.awaitingIssueAt && request?.status === "PENDING" && mayOpenWaitingTaskRequest(viewer, request) ? request.id : null,
        clientArchived: client.archivedAt != null,
        expiryDate: r.expiryDate ? expiryDay(r.expiryDate) : null,
        expiry: expiryState(r.expiryDate, today),
        reminderDays: r.reminderDays,
        createdAt: r.createdAt,
        lastEditedAt: r.lastEditedAt,
        createdBy: r.createdBy,
        lastEditedBy: r.lastEditedBy,
        createdBySuperAdmin: r.createdBySuperAdmin,
        lastEditedBySuperAdmin: r.lastEditedBySuperAdmin,
        section: { id: r.section.id, title: r.section.title, kind: r.section.kind },
        client: { id: client.id, name: client.name, nameAr: client.nameAr, ...("company" in client && client.company ? { company: (client.company as { name: string }).name, companyAr: (client.company as { nameAr: string | null }).nameAr } : {}) },
    }
}

const isSuperAdmin = (session: Session) => session.user.role === "SUPER_ADMIN"

/** Who wrote it, for the row's own columns and for the audit log. */
function actor(session: Session) {
    const sa = isSuperAdmin(session)
    return {
        // The columns' foreign keys point at User; a Super Admin isn't one.
        byUser: sa ? null : session.user.id,
        audit: { userId: sa ? null : session.user.id, superAdminId: sa ? session.user.id : null },
    }
}

/**
 * The client a record or section belongs to, checked against the person:
 * another company's is not found, one in their own company without the
 * permission is refused, and one they don't see isn't found either.
 */
async function allow(session: Session, permission: Permission, of: { companyId: string; clientId: string }, notFound: string) {
    if (!isSuperAdmin(session) && session.user.companyId !== of.companyId) throw new Error(notFound)
    if (!can(session.user, permission, { companyId: of.companyId })) throw new Error("RECORD_FORBIDDEN")
    if (!await seesClient(session.user, of)) throw new Error(notFound)
}

/**
 * Each file must be one uploaded here for this company (lib/record-files.ts).
 * A Super Admin's own uploads, under "platform", are given to a record only
 * by a Super Admin: anyone else who had one's address could put it on their
 * own company's records. One a record already has stays, whoever edits it.
 */
function checkFiles(session: Session, files: readonly RecordFile[], companyId: string, had: ReadonlySet<string> = new Set()) {
    for (const f of files) {
        const path = ownFilePath(f.url, companyId)
        if (!path) throw new Error("RECORD_FILE_INVALID")
        if (path.startsWith("platform/") && !isSuperAdmin(session) && !had.has(f.url)) throw new Error("RECORD_FILE_INVALID")
    }
}

/**
 * Each file a record is newly given is in storage. An address of the right
 * shape needn't be one that was uploaded: one made up, or for a file since
 * removed, would be kept as a file nobody can open. One removed after this
 * is refused when it's claimed (claimFiles), as its removal is noted first.
 */
async function checkStored(files: readonly RecordFile[], companyId: string) {
    const paths = [...new Set(files.map(f => ownFilePath(f.url, companyId)).filter((p): p is string => !!p))]
    if (!paths.length || !supabase) return
    const storage = supabase.storage.from("app-assets")
    const stored = await Promise.all(paths.map(async path => (await storage.exists(path)).data))
    if (stored.some(found => !found)) throw new Error("RECORD_FILE_INVALID")
}

/** The lock on one file, between its removal and a record being given it. */
const fileLock = (path: string) => `record-file:${path}`

/**
 * Files a record is being given, inside the transaction that writes it:
 * held against their removal (removeFiles) until it's saved, and refused if
 * one has been removed, as its object is gone.
 */
async function claimFiles(tx: Prisma.TransactionClient, files: readonly RecordFile[], companyId: string) {
    const paths = [...new Set(files.map(f => ownFilePath(f.url, companyId)).filter((p): p is string => !!p))].sort()
    if (!paths.length) return
    for (const path of paths) await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${fileLock(path)}, 0))::text`
    if (await tx.removedRecordFile.count({ where: { path: { in: paths } } })) throw new Error("RECORD_FILE_INVALID")
}

/** How many files one call to storage removes: it caps the keys per call (as MaintenanceService's sweep does). */
const REMOVE_CHUNK = 100

/**
 * Removes files from storage once no record refers to them: a file can be
 * on two records, when someone attached one record's file to another. Called
 * once the record no longer refers to them itself. Each file is held while
 * it's checked and noted as removed, and that note is committed before
 * storage is asked, so no record is given it meanwhile or afterwards
 * (claimFiles), even should the database fail once storage has it gone. In
 * as many calls as storage takes them, each on its own, so one refused
 * leaves the rest removed. Best effort: a file storage refuses stays noted as
 * removed, and the orphan sweep removes it.
 */
async function removeFiles(files: readonly RecordFile[], companyId: string) {
    const unique = [...new Set(files.map(f => ownFilePath(f.url, companyId)).filter((p): p is string => !!p))].sort()
    if (!unique.length || !supabase) return
    const storage = supabase
    for (let i = 0; i < unique.length; i += REMOVE_CHUNK) {
        const chunk = unique.slice(i, i + REMOVE_CHUNK)
        try {
            const paths = await prisma.$transaction(async tx => {
                for (const path of chunk) await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${fileLock(path)}, 0))::text`
                const names = chunk.map(p => p.slice(p.lastIndexOf("/") + 1))
                // A file a renewal replaced is still the record's (§7.62).
                const others = await tx.clientRecord.findMany({
                    where: { OR: names.flatMap(name => [{ attachment: { contains: name } }, { earlierFiles: { contains: name } }]) },
                    select: { attachment: true, earlierFiles: true },
                })
                const stillUsed = new Set(others.flatMap(r => [...parseRecordFiles(r.attachment), ...parseEarlierFiles(r.earlierFiles)].map(f => ownFilePath(f.url, companyId))))
                const paths = chunk.filter(p => !stillUsed.has(p))
                if (paths.length) await tx.removedRecordFile.createMany({ data: paths.map(path => ({ path })), skipDuplicates: true })
                return paths
            })
            if (!paths.length) continue
            // A refused removal comes back as an error, not thrown.
            const { error } = await storage.storage.from("app-assets").remove(paths)
            if (error) throw error
        } catch (error) {
            console.error("Failed to delete record files from storage:", error)
        }
    }
}

/**
 * Who a record's notices go to: everyone at work who sees its client and may
 * open its records, whoever added it (the owner, 31 December;
 * CLIENTS_PLAN.md §9.2). That's the client's responsible accountant, the
 * others who work on it, whoever has an open task or obligation for it, and
 * whoever sees every client; each once, however many ways they see it. Null
 * in a company whose package has no records: its people aren't owed one, as
 * its link opens for nobody there.
 */
async function toldOf(tx: Prisma.TransactionClient, clientId: string): Promise<string[] | null> {
    const client = await tx.client.findUnique({ where: { id: clientId }, select: { companyId: true } })
    if (!client || !await companyHasModule(client.companyId, "RECORDS", tx)) return null
    const people = await tx.user.findMany({
        where: { companyId: client.companyId, status: { in: ["ACTIVE", "OFFLINE"] }, AND: [seersOf(clientId), holdersOf("records.view")] },
        select: { id: true },
    })
    return people.map(person => person.id)
}

/**
 * A record's notice, in its own transaction, with the record held and
 * whoever it goes to held too, so they can't be deleted while it's sent.
 * The record is held first, as an edit and its company's deletion hold it
 * before the people its company deletes. A user's own deletion holds them
 * before their records, so they're asked for without waiting: one being
 * deleted means letting go, and going again once they are (Codex on #82).
 *
 * With nobody at work who sees the client, it isn't sent, and not marked as
 * sent either, nor is the client reminded yet: it's still owed, and goes once
 * somebody does, while its day lasts.
 */
async function withNotice(recordId: string, send: (tx: Prisma.TransactionClient, to: string[]) => Promise<void>) {
    for (let attempt = 1; ; attempt++) {
        try {
            return await prisma.$transaction(async tx => {
                const [held] = await tx.$queryRaw<{ clientId: string | null }[]>`SELECT (SELECT s."clientId" FROM "ClientSection" s WHERE s.id = "ClientNote"."sectionId") AS "clientId" FROM "ClientNote" WHERE id = ${recordId} FOR NO KEY UPDATE`
                if (!held?.clientId) return
                const people = await toldOf(tx, held.clientId)
                if (!people) return await send(tx, [])
                const there = people.length ? await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE id = ANY(${people}) ORDER BY id FOR KEY SHARE NOWAIT` : []
                if (there.length) await send(tx, there.map(person => person.id))
            })
        } catch (error) {
            if (attempt >= 5 || !lockNotAvailable(error)) throw error
            await new Promise(r => setTimeout(r, 100 * attempt))
        }
    }
}

/** Typed text as Prisma's contains matches it: its letters as they are, LIKE's own %, _ and backslash escaped. */
const likeText = (text: string) => text.replace(/[\\%_]/g, c => `\\${c}`)

const snippet = (text: string) => text.length > 50 ? `${text.slice(0, 50)}...` : text

/** A section, with the client and company it belongs to. A section of the old Clients section has no client and isn't found. */
async function sectionWithCompany(id: string) {
    const section = await prisma.recordSection.findUnique({
        where: { id },
        select: { id: true, title: true, clientId: true, client: { select: { companyId: true } } },
    })
    if (!section || !section.clientId || !section.client) throw new Error("RECORD_SECTION_NOT_FOUND")
    return { ...section, clientId: section.clientId, companyId: section.client.companyId }
}

async function recordWithCompany(id: string) {
    const record = await prisma.clientRecord.findUnique({
        where: { id },
        select: {
            id: true, content: true, attachment: true, expiryDate: true, reminderDays: true, sectionId: true,
            section: { select: { clientId: true, client: { select: { companyId: true } } } },
        },
    })
    if (!record || !record.section.clientId || !record.section.client) throw new Error("RECORD_NOT_FOUND")
    return { ...record, clientId: record.section.clientId, companyId: record.section.client.companyId }
}

const taken = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"

export type RecordListQuery = {
    /** A Super Admin's chosen company; ignored for anyone else, who sees their own. Unset for a Super Admin is every company. */
    companyId?: string | null
    clientId?: string | null
    sectionId?: string | null
    search?: string | null
    /** On one client's page, Expiring soon and Expired are that client's, archived or not. */
    expiry?: RecordsFilter | null
    /** With Expired, on every client's: only those whose date fell in this period (lib/appraisal-period.ts), as the month's report counts them (§7.73). */
    expiredIn?: string | null
    /** The latest added, edited or renewed first, as a client's page lists them (§9.1): one page of them, never filtered by expiry. */
    recent?: boolean
    page: number
    limit: number
}

/** Distances from each active client's local day, of the clients they see, shared by counts and linked lists. */
function expiryAlertRows(
    user: Session["user"],
    companyId: string | null,
    days: { timezone: string | null; today: string }[],
    query: Pick<RecordListQuery, "clientId" | "sectionId" | "search"> = {},
    within: { from: string; to: string } | null = null,
) {
    const localDays = Prisma.join(days.map(({ timezone, today }) => Prisma.sql`(${timezone}::text, ${today}::date)`))
    const search = query.search?.trim()
    const pattern = search ? `%${likeText(search)}%` : null
    return Prisma.sql`
        SELECT n.id, n."expiryDate", n."createdAt",
            n."expiryDate"::date - d.today AS "daysLeft",
            COALESCE(n."reminderDays", 0) AS "reminderDays"
        FROM "ClientNote" n
        JOIN "ClientSection" s ON s.id = n."sectionId"
        JOIN "Client" c ON c.id = s."clientId"
        JOIN "Company" co ON co.id = c."companyId"
        JOIN (VALUES ${localDays}) AS d(zone, today) ON (d.zone IS NULL OR co.timezone = d.zone)
        WHERE c."archivedAt" IS NULL AND n."expiryDate" IS NOT NULL
            ${companyId ? Prisma.sql`AND c."companyId" = ${companyId}` : Prisma.empty}
            ${andSeenClient(user)}
            ${query.clientId ? Prisma.sql`AND c.id = ${query.clientId}` : Prisma.empty}
            ${query.sectionId ? Prisma.sql`AND s.id = ${query.sectionId}` : Prisma.empty}
            ${pattern ? Prisma.sql`AND (n.content ILIKE ${pattern} OR s.title ILIKE ${pattern}
                OR c.name ILIKE ${pattern} OR c."nameAr" ILIKE ${pattern})` : Prisma.empty}
            ${within ? Prisma.sql`AND n."expiryDate"::date BETWEEN ${within.from}::date AND ${within.to}::date` : Prisma.empty}
    `
}

/** Which of those each filter shows: Expiring soon has the badge's days, whatever a record's reminder (the owner, 26 December). */
const EXPIRY_FILTERS = {
    soon: Prisma.sql`"daysLeft" BETWEEN 0 AND ${EXPIRES_SOON_DAYS}`,
    expired: Prisma.sql`"daysLeft" < 0`,
    "alert-soon": Prisma.sql`"daysLeft" BETWEEN 0 AND "reminderDays"`,
}

export class RecordService {
    /** How many active clients' records expire soon and have expired, for Home and the company reports. */
    static async expiryAlertCounts(session: Session, selectedCompany?: string | null) {
        const sa = isSuperAdmin(session)
        const companyId = (sa ? selectedCompany : session.user.companyId) ?? null
        if (!sa && (!companyId || !can(session.user, "records.view", { companyId }))) {
            throw new Error("RECORD_FORBIDDEN")
        }
        const days = companyId
            ? [{ timezone: null, today: await companyToday(companyId) }]
            : await companyDays()
        if (!days.length) return { soon: 0, expired: 0 }
        const [counts] = await prisma.$queryRaw<{ soon: number; expired: number }[]>`
            SELECT COUNT(*) FILTER (WHERE ${EXPIRY_FILTERS.soon})::int AS soon,
                COUNT(*) FILTER (WHERE ${EXPIRY_FILTERS.expired})::int AS expired
            FROM (${expiryAlertRows(session.user, companyId, days)}) AS records
        `
        return counts
    }

    /**
     * Records across the company's clients, or one client's: newest first, or
     * nearest to today when filtered by expiry. The search finds a record by
     * its text, its section's name or its client's name in either language.
     */
    static async list(session: Session, query: RecordListQuery) {
        const sa = isSuperAdmin(session)
        const companyId = sa ? query.companyId || null : session.user.companyId
        if (!sa && !companyId) return { data: [] as RecordRow[], total: 0, today: recordsToday(), dayEndsAt: dayEndsAt([]) }
        if (!sa && !can(session.user as any, "records.view", { companyId: companyId! })) throw new Error("RECORD_FORBIDDEN")

        // Every company's records by its own day, for a Super Admin looking at them all.
        const days = companyId ? null : await companyDays()
        const zone = companyId ? await companyZone(companyId) : null
        const today = companyId ? recordsToday(zone) : recordsToday()
        const expiry = query.recent ? null : query.expiry
        if (expiry && expiry !== "archived" && (expiry === "alert-soon" || !query.clientId)) {
            const localDays = days ?? [{ timezone: null, today }]
            const dayEnd = dayEndsAt(days ? days.map(d => d.timezone) : [zone])
            if (!localDays.length) return { data: [] as RecordRow[], total: 0, today, dayEndsAt: dayEnd }
            const expired = expiry === "expired"
            const [year, month] = today.split("-").map(Number)
            const within = expired && query.expiredIn ? periodDays(query.expiredIn, { year, month }) : null
            const order = expired ? Prisma.sql`DESC` : Prisma.sql`ASC`
            const result = await prisma.$transaction(async tx => {
                const [summary] = await tx.$queryRaw<{
                    total: number
                    page: { id: string; daysLeft: number }[]
                }[]>`
                    WITH matching AS (
                        SELECT * FROM (${expiryAlertRows(session.user, companyId ?? null, localDays, query, within)}) AS records
                        WHERE ${EXPIRY_FILTERS[expiry]}
                    )
                    SELECT (SELECT COUNT(*)::int FROM matching) AS total,
                        COALESCE((SELECT json_agg(p ORDER BY p."expiryDate" ${order}, p."createdAt" DESC, p.id)
                        FROM (
                            SELECT id, "daysLeft", "expiryDate", "createdAt" FROM matching
                            ORDER BY "expiryDate" ${order}, "createdAt" DESC, id
                            OFFSET ${(query.page - 1) * query.limit} LIMIT ${query.limit}
                        ) p), '[]'::json) AS page
                `
                const records = await tx.clientRecord.findMany({
                    where: { id: { in: summary.page.map(row => row.id) } },
                    select: ROW(sa && !companyId),
                })
                const byId = new Map(records.map(record => [record.id, record]))
                const data = summary.page.flatMap(({ id, daysLeft }) => {
                    const row = byId.get(id)
                    return row ? [{
                        ...shape(row, today, session.user as TaskRequestViewer),
                        expiry: expired ? "expired" as const : "soon" as const,
                        daysToExpiry: daysLeft,
                    }] : []
                })
                return { data, total: summary.total }
            }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
            return { ...result, today, dayEndsAt: dayEnd }
        }
        const trimmed = query.search?.trim()
        const search = trimmed ? likeText(trimmed) : ""
        const archived = expiry === "archived"
        const state = archived ? null : expiry as ExpiryState | null | undefined
        const where: Prisma.ClientRecordWhereInput = {
            section: {
                ...(query.clientId ? { clientId: query.clientId } : {}),
                ...(query.sectionId ? { id: query.sectionId } : {}),
                ...(companyId || archived ? { client: { ...(companyId ? { companyId } : {}), ...(archived ? { archivedAt: { not: null } } : {}), ...ofSeenClients(session.user).client } } : {}),
            },
            ...(state && !days ? { expiryDate: expiryRange(state, today) } : {}),
            ...(state && days ? {
                AND: [{ OR: days.map(d => ({ expiryDate: expiryRange(state, d.today), section: { client: { company: { timezone: d.timezone } } } })) }],
            } : {}),
            ...(search ? {
                OR: [
                    { content: { contains: search, mode: "insensitive" } },
                    { section: { title: { contains: search, mode: "insensitive" } } },
                    { section: { client: { name: { contains: search, mode: "insensitive" } } } },
                    { section: { client: { nameAr: { contains: search, mode: "insensitive" } } } },
                ],
            } : {}),
        }
        const [rows, total] = await Promise.all([
            query.recent ? RecordService.latest(where, ROW(sa && !companyId), query.limit) : prisma.clientRecord.findMany({
                where,
                select: ROW(sa && !companyId),
                // The id last, so a page never shows a row the next one does too.
                orderBy: state ? [{ expiryDate: "asc" }, { createdAt: "desc" }, { id: "asc" }] : [{ createdAt: "desc" }, { id: "asc" }],
                skip: (query.page - 1) * query.limit,
                take: query.limit,
            }),
            prisma.clientRecord.count({ where }),
        ])
        const dayOf = (r: Row) => {
            const zone = (r.section.client as { company?: { timezone: string } } | null)?.company?.timezone
            return days?.find(d => d.timezone === zone)?.today ?? today
        }
        return { data: rows.map(r => shape(r, dayOf(r), session.user as TaskRequestViewer)), total, today, dayEndsAt: dayEndsAt(days ? days.map(d => d.timezone) : [zone]) }
    }

    /**
     * The latest added, edited or renewed of these records (§9.1). The latest
     * by either date are among the latest added and the latest edited, a
     * renewal being an edit.
     */
    private static async latest(where: Prisma.ClientRecordWhereInput, select: ReturnType<typeof ROW>, take: number): Promise<Row[]> {
        const [added, edited] = await Promise.all([
            prisma.clientRecord.findMany({ where, select, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take }),
            prisma.clientRecord.findMany({ where: { AND: [where, { lastEditedAt: { not: null } }] }, select, orderBy: [{ lastEditedAt: "desc" }, { id: "asc" }], take }),
        ])
        const at = (r: Row) => Math.max(r.createdAt.getTime(), r.lastEditedAt?.getTime() ?? 0)
        const rows = [...new Map([...added, ...edited].map(r => [r.id, r])).values()]
        return rows.sort((a, b) => at(b) - at(a) || (a.id < b.id ? -1 : 1)).slice(0, take)
    }

    /** One record, for the link in its reminder. */
    static async get(session: Session, id: string) {
        const found = await recordWithCompany(id)
        await allow(session, "records.view", found, "RECORD_NOT_FOUND")
        // With its company for a Super Admin, who sees every company's: two
        // may have clients of the same name (Codex on #82).
        const row = await prisma.clientRecord.findUnique({ where: { id }, select: ROW(isSuperAdmin(session)) })
        // Deleted since its company was looked up.
        if (!row) throw new Error("RECORD_NOT_FOUND")
        return shape(row, await companyToday(found.companyId), session.user as TaskRequestViewer)
    }

    /**
     * The clients a record can be added to, by name, for adding one from the
     * Records page: someone who may add records but not see the clients
     * list, as an ordinary employee, otherwise has no way to reach a client
     * without records yet. A Super Admin's chosen company's, or every
     * company's, each named with its company. Each with its Arabic, found
     * by either language; the first an Arabic page lists are the first by
     * their Arabic, those with none after, as it shows them (PR 416).
     */
    static async clients(session: Session, companyId?: string | null, search?: string | null, locale?: string | null) {
        const sa = isSuperAdmin(session)
        const company = sa ? companyId || null : session.user.companyId
        if (!sa && !company) return { clients: [], more: false }
        if (!sa && !can(session.user as any, "records.contribute", { companyId: company! })) throw new Error("RECORD_FORBIDDEN")
        const trimmed = search?.trim()
        const name = trimmed ? likeText(trimmed) : ""
        const clients = await prisma.client.findMany({
            // An archived client isn't offered (CLIENTS_PLAN.md §4.3).
            where: {
                archivedAt: null,
                ...(company ? { companyId: company } : {}),
                // Those they see, beside the name's own OR.
                AND: [seenClients(session.user)],
                ...(name ? { OR: [{ name: { contains: name, mode: "insensitive" as const } }, { nameAr: { contains: name, mode: "insensitive" as const } }] } : {}),
            },
            select: { id: true, name: true, nameAr: true, ...(company ? {} : { company: { select: { name: true, nameAr: true } } }) },
            orderBy: locale === "ar" ? [{ nameAr: { sort: "asc", nulls: "last" } }, { name: "asc" }, { id: "asc" }] : [{ name: "asc" }, { id: "asc" }],
            // One past what's listed, to say there are more to search for.
            take: CLIENTS_SHOWN + 1,
        })
        return {
            clients: clients.slice(0, CLIENTS_SHOWN).map(v => ({ id: v.id, name: v.name, nameAr: v.nameAr, ...("company" in v && v.company ? { company: (v.company as { name: string }).name, companyAr: (v.company as { nameAr: string | null }).nameAr } : {}) })),
            more: clients.length > CLIENTS_SHOWN,
        }
    }

    /** A client's sections, with what each holds and how many records, and the client's name for the page, in both languages. */
    static async sectionsOf(session: Session, clientId: string) {
        const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, name: true, nameAr: true, companyId: true, archivedAt: true, company: { select: { package: PACKAGE_FACTS } } } })
        if (!client) throw new Error("CLIENT_NOT_FOUND")
        await allow(session, "records.view", { companyId: client.companyId, clientId: client.id }, "CLIENT_NOT_FOUND")
        const sharingEnabled = !!client.company?.package && hasModule(resolveBundles(client.company.package), "TAX_POSITION")
        const sections = await prisma.recordSection.findMany({
            where: { clientId },
            select: { id: true, title: true, kind: true, sharedWithClientAt: true, _count: { select: { records: true } } },
            orderBy: { title: "asc" },
        })
        return {
            // Archived, it takes nothing new (CLIENTS_PLAN.md §4.3), as its
            // page says to whoever may add records but not see clients.
            client: { id: client.id, name: client.name, nameAr: client.nameAr, archived: client.archivedAt !== null },
            ...(sharingEnabled ? { sharingEnabled } : {}),
            sections: sections.map(s => ({ id: s.id, title: s.title, kind: s.kind, records: s._count.records,
                ...(sharingEnabled ? { shared: !!s.sharedWithClientAt } : {}),
            })),
        }
    }

    /** A new section, of documents unless it says text records. */
    static async createSection(session: Session, input: CreateSectionInput) {
        const kind = input.kind ?? "DOCUMENTS"
        const client = await prisma.client.findUnique({ where: { id: input.clientId }, select: { companyId: true } })
        if (!client) throw new Error("CLIENT_NOT_FOUND")
        await allow(session, "records.contribute", { companyId: client.companyId, clientId: input.clientId }, "CLIENT_NOT_FOUND")
        const who = actor(session)
        try {
            return await prisma.$transaction(async tx => {
                // The client's lock a first record takes to start a section by
                // name (create), so the two don't both start one of a name.
                const locked = await tx.$queryRaw<{ id: string; archived: boolean }[]>`SELECT id, "archivedAt" IS NOT NULL AS archived FROM "Client" WHERE id = ${input.clientId} FOR NO KEY UPDATE`
                if (!locked.length) throw new Error("CLIENT_NOT_FOUND")
                // An archived client takes nothing new (CLIENTS_PLAN.md §4.3).
                if (locked[0].archived) throw new Error("CLIENT_ARCHIVED")
                const section = await tx.recordSection.create({
                    data: { title: input.title, kind, clientId: input.clientId, createdById: who.byUser },
                    select: { id: true, title: true, kind: true },
                })
                const { AuditLogService } = await import("./audit-log.service")
                await AuditLogService.log("CREATE_SECTION", "SECTION", section.id, { tx, ...who.audit, details: { title: input.title, sectionKind: kind, clientId: input.clientId } })
                return section
            })
        } catch (error) {
            if (taken(error)) throw new Error("RECORD_SECTION_TAKEN")
            throw error
        }
    }

    /**
     * A section's new name, and what it holds while it has no records: once
     * it has one its kind stays, so no document is left without a file and no
     * text record with one (§9.1, the owner on 31 December 2026).
     */
    static async renameSection(session: Session, input: RenameSectionInput) {
        const section = await sectionWithCompany(input.id)
        await allow(session, "records.edit", section, "RECORD_SECTION_NOT_FOUND")
        const who = actor(session)
        try {
            return await prisma.$transaction(async tx => {
                // As createSection: no first record starts a section of the new name meanwhile.
                const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Client" WHERE id = ${section.clientId} FOR NO KEY UPDATE`
                if (!locked.length) throw new Error("RECORD_SECTION_NOT_FOUND")
                // And the section, which may have been deleted since it was
                // found (deleteSection), or renamed: its title now is the one
                // this renames, and audits.
                const [held] = await tx.$queryRaw<{ id: string; title: string; kind: RecordSectionKind }[]>`SELECT id, title, kind FROM "ClientSection" WHERE id = ${input.id} FOR NO KEY UPDATE`
                if (!held) throw new Error("RECORD_SECTION_NOT_FOUND")
                // A record being added or moved here holds it first (create, update), so it's counted.
                const kind = input.kind ?? held.kind
                if (kind !== held.kind && await tx.clientRecord.count({ where: { sectionId: input.id } })) throw new Error("RECORD_SECTION_KIND_LOCKED")
                const renamed = await tx.recordSection.update({
                    where: { id: input.id },
                    data: { title: input.title, kind, lastEditedById: who.byUser },
                    select: { id: true, title: true, kind: true },
                })
                const { AuditLogService } = await import("./audit-log.service")
                await AuditLogService.log("UPDATE_SECTION", "SECTION", input.id, { tx, ...who.audit, details: {
                    before: { title: held.title, ...(kind !== held.kind && { sectionKind: held.kind }) },
                    after: { title: input.title, ...(kind !== held.kind && { sectionKind: kind }) },
                } })
                return renamed
            })
        } catch (error) {
            if (taken(error)) throw new Error("RECORD_SECTION_TAKEN")
            throw error
        }
    }

    /** A section and every record in it, with their files. */
    static async deleteSection(session: Session, id: string) {
        const section = await sectionWithCompany(id)
        await allow(session, "records.delete", section, "RECORD_SECTION_NOT_FOUND")
        const who = actor(session)
        const records = await prisma.$transaction(async tx => {
            // Its client held first, as adding a record, renaming a section and
            // deleting the company hold it before the section and its records.
            // Holding the section first, a company deletion holding the records
            // waited on it while it waited on them (Codex on #82).
            const client = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Client" WHERE id = ${section.clientId} FOR NO KEY UPDATE`
            if (!client.length) throw new Error("RECORD_SECTION_NOT_FOUND")
            // Then the section, so a record being added meanwhile (create) is
            // among those deleted here, with its files, or finds the section
            // gone. Its title now is the one audited: renamed since it was
            // found, the old one was (Codex on #82).
            const [locked] = await tx.$queryRaw<{ id: string; title: string }[]>`SELECT id, title FROM "ClientSection" WHERE id = ${id} FOR UPDATE`
            if (!locked) throw new Error("RECORD_SECTION_NOT_FOUND")
            // Its records too, so an edit of one's files (update) is listed
            // here as it's saved, rather than read from before it.
            await tx.$queryRaw`SELECT id FROM "ClientNote" WHERE "sectionId" = ${id} ORDER BY id FOR UPDATE`
            const records = await tx.clientRecord.findMany({ where: { sectionId: id }, orderBy: { createdAt: "asc" }, select: { attachment: true, earlierFiles: true, content: true, expiryDate: true } })
            await tx.recordSection.delete({ where: { id } })
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log("DELETE_SECTION", "SECTION", id, { tx, companyId: section.companyId, ...who.audit,
                // The records that went with it, each by how it begins.
                ...changesOf({ records: records.map(r => ({ contentPreview: snippet(r.content), expiryDate: r.expiryDate })) }, null),
                details: { title: locked.title, clientId: section.clientId, records: records.length },
            })
            return records
        })
        // With the files renewals replaced (§7.62; Codex on PR 558).
        await removeFiles(records.flatMap(r => [...parseRecordFiles(r.attachment), ...parseEarlierFiles(r.earlierFiles)]), section.companyId)
        return { id }
    }

    static async create(session: Session, input: CreateRecordInput) {
        const who = actor(session)
        let companyId: string
        let section: { id: string; clientId: string } | null = null
        if (input.sectionId) {
            const found = await sectionWithCompany(input.sectionId)
            companyId = found.companyId
            section = found
            await allow(session, "records.contribute", found, "RECORD_SECTION_NOT_FOUND")
        } else {
            const client = await prisma.client.findUnique({ where: { id: input.clientId! }, select: { companyId: true } })
            if (!client) throw new Error("CLIENT_NOT_FOUND")
            companyId = client.companyId
            await allow(session, "records.contribute", { companyId, clientId: input.clientId! }, "CLIENT_NOT_FOUND")
        }
        checkFiles(session, input.files, companyId)
        await checkStored(input.files, companyId)

        return prisma.$transaction(async tx => {
            const { AuditLogService } = await import("./audit-log.service")
            let sectionId: string
            let kind: RecordSectionKind
            if (section) {
                sectionId = section.id
                // Holds the client while the record is written, so it isn't
                // deleted meanwhile with the record in it (ClientService.delete).
                const locked = await tx.$queryRaw<{ id: string; archived: boolean }[]>`SELECT id, "archivedAt" IS NOT NULL AS archived FROM "Client" WHERE id = ${section.clientId} FOR SHARE`
                if (!locked.length) throw new Error("RECORD_SECTION_NOT_FOUND")
                // An archived client takes nothing new (CLIENTS_PLAN.md §4.3).
                if (locked[0].archived) throw new Error("CLIENT_ARCHIVED")
                // And the section, which isn't deleted meanwhile either (deleteSection).
                const [held] = await tx.$queryRaw<{ id: string; kind: RecordSectionKind }[]>`SELECT id, kind FROM "ClientSection" WHERE id = ${section.id} FOR SHARE`
                if (!held) throw new Error("RECORD_SECTION_NOT_FOUND")
                kind = held.kind
            } else {
                // One at a time per client, so two people naming the same new
                // section at once start it once: the second finds the first's.
                // It holds the client from being deleted meanwhile too.
                const locked = await tx.$queryRaw<{ id: string; archived: boolean }[]>`SELECT id, "archivedAt" IS NOT NULL AS archived FROM "Client" WHERE id = ${input.clientId!} FOR NO KEY UPDATE`
                if (!locked.length) throw new Error("CLIENT_NOT_FOUND")
                if (locked[0].archived) throw new Error("CLIENT_ARCHIVED")
                // A section of that name already there is the one meant, held as above.
                const [existing] = await tx.$queryRaw<{ id: string; kind: RecordSectionKind }[]>`SELECT id, kind FROM "ClientSection" WHERE "clientId" = ${input.clientId!} AND title = ${input.sectionTitle!} FOR SHARE`
                if (existing) {
                    sectionId = existing.id
                    kind = existing.kind
                } else {
                    kind = input.sectionKind ?? "DOCUMENTS"
                    const made = await tx.recordSection.create({ data: { title: input.sectionTitle!, kind, clientId: input.clientId!, createdById: who.byUser }, select: { id: true } })
                    await AuditLogService.log("CREATE_SECTION", "SECTION", made.id, { tx, ...who.audit, details: { title: input.sectionTitle, sectionKind: kind, clientId: input.clientId } })
                    sectionId = made.id
                }
            }
            checkRecordFiles(kind, input.files)
            await claimFiles(tx, input.files, companyId)
            const record = await tx.clientRecord.create({
                data: {
                    content: input.content,
                    sectionId,
                    createdById: who.byUser,
                    createdBySuperAdmin: isSuperAdmin(session),
                    // Who, for its reminders: they have no User row (Codex on #82).
                    createdBySuperAdminId: isSuperAdmin(session) ? session.user.id : null,
                    attachment: storeRecordFiles(input.files),
                    expiryDate: input.expiryDate ? parseExpiryDay(input.expiryDate) : null,
                    reminderDays: input.expiryDate ? input.reminderDays : null,
                },
                select: { id: true, sectionId: true, section: { select: { sharedWithClientAt: true } } },
            })
            await AuditLogService.log("CREATE_NOTE", "NOTE", record.id, {
                tx, ...who.audit,
                details: { sectionId, files: input.files.length, expiryDate: input.expiryDate, contentPreview: snippet(input.content) },
            })
            if (record.section?.sharedWithClientAt) await notifyDocumentChange(tx, sectionId, "record")
            return { id: record.id, sectionId: record.sectionId }
        })
    }

    static async update(session: Session, input: UpdateRecordInput) {
        const record = await recordWithCompany(input.id)
        await allow(session, "records.contribute", record, "RECORD_NOT_FOUND")
        if (input.sectionId && input.sectionId !== record.sectionId) {
            // Another of the same client's sections; never another client's.
            const target = await sectionWithCompany(input.sectionId)
            if (target.clientId !== record.clientId) throw new Error("RECORD_SECTION_NOT_FOUND")
        }
        // Those it didn't have as it was read are new; one added since is refused below (RECORD_CHANGED).
        const had = new Set(parseRecordFiles(record.attachment).map(f => f.url))
        checkFiles(session, input.files, record.companyId, had)
        await checkStored(input.files.filter(f => !had.has(f.url)), record.companyId)
        const who = actor(session)
        const expiryDate = input.expiryDate ? parseExpiryDay(input.expiryDate) : null
        const reminderDays = input.expiryDate ? input.reminderDays : null

        const { row: updated, before } = await prisma.$transaction(async tx => {
            // The record as it is now, held until this edit is written: another
            // edit just before may have added files this one replaces, or
            // changed the date it's compared with.
            const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "ClientNote" WHERE id = ${input.id} FOR UPDATE`
            if (!locked.length) throw new Error("RECORD_NOT_FOUND")
            const current = await tx.clientRecord.findUniqueOrThrow({ where: { id: input.id }, select: { content: true, attachment: true, earlierFiles: true, expiryDate: true, reminderDays: true, sectionId: true, section: { select: { kind: true } } } })
            // The section it moves to, held until it's there, so it isn't
            // deleted meanwhile (deleteSection) with nowhere for the record to
            // go. Not the one it's in: that deletion holds its section, then
            // waits for this record. Nor does its kind change with this record in it.
            let kind: RecordSectionKind = current.section.kind
            if (input.sectionId && input.sectionId !== current.sectionId) {
                const [held] = await tx.$queryRaw<{ id: string; kind: RecordSectionKind }[]>`SELECT id, kind FROM "ClientSection" WHERE id = ${input.sectionId} FOR SHARE`
                if (!held) throw new Error("RECORD_SECTION_NOT_FOUND")
                kind = held.kind
            }
            // Made from the record as it was before someone else changed its
            // files: refused, or a file they took off, and that's removed from
            // storage, could come back on the record from this older form.
            const now = new Set(parseRecordFiles(current.attachment).map(f => f.url))
            const seen = new Set(input.filesBefore)
            if (now.size !== seen.size || [...now].some(url => !seen.has(url))) throw new Error("RECORD_CHANGED")
            checkRecordFiles(kind, input.files)
            // Moved among text records, a document's files, those a renewal replaced too, would have nowhere to show.
            if (kind === "TEXT" && (now.size || parseEarlierFiles(current.earlierFiles).length)) throw new Error("RECORD_TEXT_NO_FILES")
            await claimFiles(tx, input.files.filter(f => !now.has(f.url)), record.companyId)
            // A new date or reminder is a new deadline: its reminders are owed again.
            const datesChanged = (current.expiryDate?.getTime() ?? null) !== (expiryDate?.getTime() ?? null) || current.reminderDays !== reminderDays
            // Whether the client could already see it, before a move (PR 576).
            const wasShared = !!(await tx.recordSection.findUnique({ where: { id: current.sectionId }, select: { sharedWithClientAt: true } }))?.sharedWithClientAt
            const row = await tx.clientRecord.update({
                where: { id: input.id },
                data: {
                    content: input.content,
                    ...(input.sectionId ? { sectionId: input.sectionId } : {}),
                    attachment: storeRecordFiles(input.files),
                    expiryDate,
                    reminderDays,
                    ...(datesChanged ? { notifiedOnExpiry: false, notifiedDaysBefore: false } : {}),
                    lastEditedById: who.byUser,
                    lastEditedBySuperAdmin: isSuperAdmin(session),
                    lastEditedAt: new Date(),
                },
                select: { id: true, sectionId: true, section: { select: { sharedWithClientAt: true } } },
            })
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log("UPDATE_NOTE", "NOTE", input.id, {
                tx, ...who.audit,
                ...changesOf(
                    { content: current.content, sectionId: current.sectionId, expiryDate: current.expiryDate, reminderDays: current.reminderDays, filenames: parseRecordFiles(current.attachment).map(f => f.name) },
                    { content: input.content, sectionId: row.sectionId, expiryDate, reminderDays, filenames: input.files.map(f => f.name) },
                ),
                details: { files: input.files.length, expiryDate: input.expiryDate, contentPreview: snippet(input.content) },
            })
            if (row.section?.sharedWithClientAt) {
                if (row.sectionId !== current.sectionId) {
                    await notifyDocumentChange(tx, row.sectionId, "record")
                    // Newly visible to the client: a deadline already underway reminds them now.
                    if (!wasShared) await remindOfMovedRecord(tx, row.id)
                    // Already visible: an expiry email still owed follows the record, unsent and unrepeated.
                    else await tx.documentReminderEmail.updateMany({
                        where: { recordId: row.id },
                        data: { sectionId: row.sectionId, sharedAt: row.section.sharedWithClientAt },
                    })
                }
                else if (input.files.some(file => !now.has(file.url))) await notifyDocumentChange(tx, row.sectionId, "file")
            }
            return { row: { id: row.id, sectionId: row.sectionId }, before: parseRecordFiles(current.attachment) }
        })
        const kept = new Set(input.files.map(f => f.url))
        await removeFiles(before.filter(f => !kept.has(f.url)), record.companyId)
        return updated
    }

    /**
     * Whether someone may record a renewed document (LATER_CHANGES_PLAN.md
     * §7.62): they add and edit their company's records, and see the client
     * it's of (CLIENTS_PLAN.md §9.2), as whoever has its task does while it's
     * open. One who doesn't hands it in as one who can't renew it does, and
     * the record waits. Never a Super Admin, who sends no renewal. A record
     * deleted since is left to renewIn.
     */
    static async mayRenew(session: Session, companyId: string | null | undefined, recordId: string, db: Prisma.TransactionClient = prisma) {
        if (isSuperAdmin(session) || !companyId || session.user.companyId !== companyId || !can(session.user, "records.contribute", { companyId })) return false
        const record = await db.clientRecord.findUnique({ where: { id: recordId }, select: { section: { select: { clientId: true } } } })
        return !record || seesClient(session.user, { clientId: record.section.clientId, companyId }, db)
    }

    /** A renewed record's files, checked before the transaction that saves them. */
    static async checkRenewal(session: Session, companyId: string, input: RenewalInput) {
        checkFiles(session, input.files, companyId)
        await checkStored(input.files, companyId)
    }

    /**
     * Saves a renewed record in the caller's transaction (§7.62): its new
     * date and file, the file it replaces kept as an earlier one and never
     * removed, its reminders owed again, and nothing awaiting issue. A text
     * record's has its new date, and its text as it reads now, and no file
     * (CLIENTS_PLAN.md §9.1). False when the record is gone.
     */
    static async renewIn(tx: Prisma.TransactionClient, session: Session, recordId: string, companyId: string, input: RenewalInput, opts: { awaiting?: boolean; taskId?: string } = {}) {
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "ClientNote" WHERE id = ${recordId} FOR UPDATE`
        if (!locked.length) return false
        const current = await tx.clientRecord.findUniqueOrThrow({ where: { id: recordId }, select: { content: true, attachment: true, earlierFiles: true, awaitingIssueAt: true, expiryDate: true, section: { select: { kind: true } } } })
        if (opts.awaiting && !current.awaitingIssueAt) throw new Error("RECORD_NOT_AWAITING_ISSUE")
        checkRecordFiles(current.section.kind, input.files)
        const content = current.section.kind === "TEXT" ? input.content ?? current.content : current.content
        await claimFiles(tx, input.files, companyId)
        const at = new Date()
        const who = actor(session)
        const renewed = await tx.clientRecord.update({
            where: { id: recordId },
            data: {
                content,
                attachment: storeRecordFiles(input.files),
                earlierFiles: storeEarlierFiles(parseRecordFiles(current.attachment), parseEarlierFiles(current.earlierFiles), at),
                expiryDate: parseExpiryDay(input.expiryDate),
                notifiedOnExpiry: false, notifiedDaysBefore: false,
                awaitingIssueAt: null,
                lastEditedById: who.byUser, lastEditedBySuperAdmin: false, lastEditedAt: at,
            },
            select: { sectionId: true, section: { select: { sharedWithClientAt: true } } },
        })
        if (renewed?.section?.sharedWithClientAt && input.files.length) await notifyDocumentChange(tx, renewed.sectionId, "file")
        const { AuditLogService } = await import("./audit-log.service")
        await AuditLogService.log("RENEW_NOTE", "NOTE", recordId, {
            tx, ...who.audit,
            ...changesOf(
                { content: current.content, expiryDate: current.expiryDate, filenames: parseRecordFiles(current.attachment).map(f => f.name) },
                { content, expiryDate: parseExpiryDay(input.expiryDate), filenames: input.files.map(f => f.name) },
            ),
            details: { files: input.files.length, ...(opts.taskId ? { taskId: opts.taskId } : {}) },
        })
        return true
    }

    /**
     * Completing a renewal whose document came after its task closed (§7.62):
     * someone who adds and edits records gives its new date and file.
     */
    static async completeRenewal(session: Session, input: RenewalInput & { id: string }) {
        const record = await recordWithCompany(input.id)
        await allow(session, "records.contribute", record, "RECORD_NOT_FOUND")
        if (!await RecordService.mayRenew(session, record.companyId, input.id)) throw new Error("RECORD_FORBIDDEN")
        await RecordService.checkRenewal(session, record.companyId, input)
        await prisma.$transaction(async tx => {
            if (!await RecordService.renewIn(tx, session, input.id, record.companyId, input, { awaiting: true })) throw new Error("RECORD_NOT_FOUND")
        })
        return { id: input.id }
    }

    static async delete(session: Session, id: string) {
        const record = await recordWithCompany(id)
        await allow(session, "records.delete", record, "RECORD_NOT_FOUND")
        const who = actor(session)
        const files = await prisma.$transaction(async tx => {
            // The record as it's deleted: an edit just before may have added files.
            const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "ClientNote" WHERE id = ${id} FOR UPDATE`
            if (!locked.length) throw new Error("RECORD_NOT_FOUND")
            const gone = await tx.clientRecord.findUniqueOrThrow({ where: { id }, select: { content: true, sectionId: true, attachment: true, earlierFiles: true, expiryDate: true, reminderDays: true } })
            await tx.clientRecord.delete({ where: { id } })
            const files = parseRecordFiles(gone.attachment)
            // The files a renewal replaced go with it (§7.62).
            const earlier = parseEarlierFiles(gone.earlierFiles)
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log("DELETE_NOTE", "NOTE", id, {
                tx, companyId: record.companyId, ...who.audit,
                ...changesOf({ content: gone.content, expiryDate: gone.expiryDate, reminderDays: gone.reminderDays, filenames: files.map(f => f.name) }, null),
                details: { clientId: record.clientId, sectionId: gone.sectionId, contentPreview: snippet(gone.content), files: files.length },
            })
            return [...files, ...earlier]
        })
        await removeFiles(files, record.companyId)
        return { id }
    }

    /**
     * Every file of a company's records, read inside the transaction that
     * deletes the company with them (CompanyService.delete), to remove once
     * it's done.
     */
    static async filesOfCompany(tx: Prisma.TransactionClient, companyId: string) {
        // Held first, as their own deletions hold them: the company, so no
        // client is added to it meanwhile; its clients, so no record is added
        // meanwhile (create); then their records, so an edit of one's files
        // (update) is listed as it's saved.
        await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR UPDATE`
        await tx.$queryRaw`SELECT id FROM "Client" WHERE "companyId" = ${companyId} ORDER BY id FOR UPDATE`
        await tx.$queryRaw`SELECT n.id FROM "ClientNote" n JOIN "ClientSection" s ON s.id = n."sectionId" JOIN "Client" c ON c.id = s."clientId" WHERE c."companyId" = ${companyId} ORDER BY n.id FOR UPDATE OF n`
        const rows = await tx.clientRecord.findMany({
            where: { OR: [{ attachment: { not: null } }, { earlierFiles: { not: null } }], section: { client: { companyId } } },
            select: { attachment: true, earlierFiles: true },
        })
        return rows.flatMap(r => [...parseRecordFiles(r.attachment), ...parseEarlierFiles(r.earlierFiles)])
    }

    /** Removes files no record has any more, as once their company is deleted. Best effort, like every removal here. */
    static async removeUnused(files: readonly RecordFile[], companyId: string) {
        await removeFiles(files, companyId)
    }

    /**
     * Files the person uploaded for a record that was never saved with them,
     * as when its form is closed or a save fails and they give up: removed
     * again. Only records' files in their own company's folder, or a Super
     * Admin's own, that no record has.
     */
    static async discardUploads(session: Session, urls: readonly string[]) {
        const folder = isSuperAdmin(session) ? "platform" : session.user.companyId
        if (!folder) throw new Error("RECORD_FORBIDDEN")
        if (!isSuperAdmin(session) && !can(session.user as any, "records.contribute", { companyId: folder })) throw new Error("RECORD_FORBIDDEN")
        const files = urls.filter(url => ownFilePath(url, folder)?.startsWith(`${folder}/`)).map(url => ({ url, name: "", size: 0 }))
        await removeFiles(files, folder)
        return { files: files.length }
    }

    /**
     * The daily reminder (vercel.json): everyone who sees a record's client and
     * its records (toldOf) hears about it the day it expires, and the chosen
     * number of days before, each day counted where the record's company is.
     * Each is sent once per deadline; changing the date owes them again.
     */
    static async checkExpiries() {
        let expiringToday = 0
        let reminded = 0
        // Each company's records on its own day.
        for (const { timezone, today } of await companyDays()) {
            const done = await RecordService.checkExpiriesOn(today, { client: { company: { timezone } } })
            expiringToday += done.expiringToday
            reminded += done.reminded
        }
        return { success: true, checkedAt: new Date().toISOString(), expiringToday, reminded }
    }

    /** The reminders owed today for the records in these sections: the companies whose day it is. */
    private static async checkExpiriesOn(today: string, section: Prisma.RecordSectionWhereInput) {
        const start = parseExpiryDay(today)!
        const tomorrow = parseExpiryDay(addDays(today, 1))!
        const include = { section: { select: { clientId: true, sharedWithClientAt: true, client: { select: { name: true, nameAr: true } } } } } as const
        const link = (id: string) => `/dashboard/records/${id}`

        const expiringToday = await prisma.clientRecord.findMany({
            where: { expiryDate: { gte: start, lt: tomorrow }, notifiedOnExpiry: false, section },
            include,
        })
        let expiring = 0
        for (const record of expiringToday) {
            await withNotice(record.id, async (tx, to) => {
                // Claimed on the deadline it was found for: an edit since then owes its own notice instead.
                const claimed = await tx.clientRecord.updateMany({ where: { id: record.id, expiryDate: record.expiryDate, notifiedOnExpiry: false }, data: { notifiedOnExpiry: true } })
                if (!claimed.count) return
                expiring++
                const notice = { type: "NOTE_EXPIRING", ...noticeRow({ key: "notice_note_expiring_today", params: { snippet: record.content.slice(0, 20), client: clientParam(record.section.client!) } }), relatedId: link(record.id) }
                await tx.notification.createMany({ data: to.map(userId => ({ userId, ...notice })) })
            })
        }

        const pending = await prisma.clientRecord.findMany({
            where: { expiryDate: { gte: tomorrow }, reminderDays: { gt: 0 }, notifiedDaysBefore: false, section },
            include,
        })
        let reminded = 0
        for (const record of pending) {
            const expires = expiryDay(record.expiryDate!)
            if (today < addDays(expires, -record.reminderDays!)) continue
            await withNotice(record.id, async (tx, to) => {
                const claimed = await tx.clientRecord.updateMany({
                    where: { id: record.id, expiryDate: record.expiryDate, reminderDays: record.reminderDays, notifiedDaysBefore: false },
                    data: { notifiedDaysBefore: true },
                })
                if (!claimed.count) return
                reminded++
                const notice = { type: "NOTE_REMINDER", ...noticeRow({ key: "notice_note_expiring", params: { snippet: record.content.slice(0, 20), client: clientParam(record.section.client!), days: daysBetween(today, expires) } }), relatedId: link(record.id) }
                await tx.notification.createMany({ data: to.map(userId => ({ userId, ...notice })) })
                // Not from the section as read above: the helper reads whether it's shared now. A share in
                // progress locks the section's records before its catch-up, so it waits for this claim, or
                // this waits for it (PR 576). No section lock here: deleting one locks it before its records.
                await addDocumentReminder(tx, record.id, daysBetween(today, expires))
            })
        }

        return { expiringToday: expiring, reminded }
    }
}

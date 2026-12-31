import { createHash } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { can, type Actor } from "@/lib/permissions/can"
import { calendarDateStr } from "@/lib/time"
import { resolveTimeZone } from "@/lib/timezone"
import { addDays, daysBetween, expiryDay, expiryState, parseExpiryDay } from "@/lib/record-expiry"
import { ownFilePath, parseRecordFiles } from "@/lib/record-files"
import { daysParam, documentNotices, type PortalDocumentSection } from "@/lib/portal-document"
import { statementsEnabled } from "./client-statement.service"
import { addPortalNotices, portalAccount, type ClientNoticeViewer } from "./client-notifications.service"
import { isPortalPreviewScope } from "./client-portal-preview.service"
import { seesClient } from "./client-visibility"
import { AuditLogService } from "./audit-log.service"

const fileKey = (url: string) => createHash("sha256").update(url).digest("hex")

function currentFiles(attachment: string | null, companyId: string) {
    return parseRecordFiles(attachment).filter(file => ownFilePath(file.url, companyId))
}

const sharedSections = (clientId: string, companyId: string): Prisma.RecordSectionWhereInput => ({
    clientId, sharedWithClientAt: { not: null }, client: { companyId, archivedAt: null },
})

export async function portalDocuments(viewer: ClientNoticeViewer): Promise<PortalDocumentSection[] | null> {
    const account = isPortalPreviewScope(viewer) ? viewer : await portalAccount(viewer)
    if (!account) return null
    const { clientId, companyId } = account
    const [sections, company] = await Promise.all([
        prisma.recordSection.findMany({
            where: sharedSections(clientId, companyId),
            select: {
                id: true, title: true,
                records: {
                    select: { id: true, content: true, attachment: true, expiryDate: true, awaitingIssueAt: true },
                    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
                },
            },
            orderBy: [{ title: "asc" }, { id: "asc" }],
        }),
        prisma.company.findUnique({ where: { id: companyId }, select: { timezone: true } }),
    ])
    const today = calendarDateStr(new Date(), resolveTimeZone(company?.timezone))
    return sections.map(section => ({
        id: section.id, title: section.title,
        records: section.records.map(record => ({
            id: record.id, content: record.content,
            expires: record.expiryDate ? expiryDay(record.expiryDate) : null,
            expiry: expiryState(record.expiryDate, today),
            awaitingIssue: !!record.awaitingIssueAt,
            files: currentFiles(record.attachment, companyId).map(file => ({
                name: file.name,
                href: `/api/portal/documents/${encodeURIComponent(record.id)}/${fileKey(file.url)}`,
            })),
        })),
    }))
}

export async function portalDocumentFile(viewer: ClientNoticeViewer, recordId: string, key: string) {
    if (!/^[a-f0-9]{64}$/.test(key)) return null
    const account = isPortalPreviewScope(viewer) ? viewer : await portalAccount(viewer)
    if (!account) return null
    const { clientId, companyId } = account
    const record = await prisma.clientRecord.findFirst({
        where: { id: recordId, section: sharedSections(clientId, companyId) },
        select: { attachment: true },
    })
    return record ? currentFiles(record.attachment, companyId).find(file => fileKey(file.url) === key) ?? null : null
}

export async function setDocumentSectionVisibility(actor: Actor & { id: string }, sectionId: string, shared: boolean) {
    return prisma.$transaction(async tx => {
        const initial = await tx.recordSection.findUnique({ where: { id: sectionId }, select: { clientId: true } })
        if (!initial) throw new Error("RECORD_SECTION_NOT_FOUND")
        // Use the same client-then-section lock order as section deletion and record creation.
        await tx.$queryRaw`SELECT id FROM "Client" WHERE id = ${initial.clientId} FOR SHARE`
        await tx.$queryRaw`SELECT id FROM "ClientSection" WHERE id = ${sectionId} FOR UPDATE`
        const section = await tx.recordSection.findUnique({
            where: { id: sectionId },
            select: { id: true, title: true, clientId: true, sharedWithClientAt: true,
                client: { select: { companyId: true, archivedAt: true, company: { select: { timezone: true } } } } },
        })
        if (!section || (actor.role !== "SUPER_ADMIN" && actor.companyId !== section.client.companyId)) {
            throw new Error("RECORD_SECTION_NOT_FOUND")
        }
        const { companyId, archivedAt } = section.client
        if (!await statementsEnabled(tx, companyId)) throw new Error("RECORD_SECTION_NOT_FOUND")
        if (!can(actor, "records.share", { companyId })) throw new Error("RECORD_FORBIDDEN")
        // One they aren't on isn't theirs to share (client-visibility.ts).
        if (!await seesClient(actor, { clientId: section.clientId, companyId }, tx)) throw new Error("RECORD_SECTION_NOT_FOUND")
        if (shared && archivedAt) throw new Error("CLIENT_ARCHIVED")
        if (!!section.sharedWithClientAt === shared) return { shared }
        await tx.recordSection.update({
            where: { id: sectionId },
            data: { sharedWithClientAt: shared ? new Date() : null, sharedById: shared ? actor.id : null },
        })
        if (shared) {
            const { type, key } = documentNotices.shared
            await addPortalNotices(tx, { clientId: section.clientId, companyId }, type, sectionId, { key, params: { section: section.title } })
            await remindOnSharing(tx, sectionId, section.client.company.timezone)
        }
        await AuditLogService.log(shared ? "SHARE_RECORD_SECTION" : "HIDE_RECORD_SECTION", "SECTION", sectionId, {
            tx, ...(actor.role === "SUPER_ADMIN" ? { superAdminId: actor.id } : { userId: actor.id }),
            details: { companyId, clientId: section.clientId, title: section.title },
        })
        return { shared }
    })
}

export async function notifyDocumentChange(tx: Prisma.TransactionClient, sectionId: string, event: "record" | "file") {
    const section = await tx.recordSection.findFirst({
        where: { id: sectionId, sharedWithClientAt: { not: null }, client: { archivedAt: null } },
        select: { title: true, clientId: true, client: { select: { companyId: true } } },
    })
    if (!section || !await statementsEnabled(tx, section.client.companyId)) return
    const { type, key } = documentNotices[event]
    await addPortalNotices(tx, { clientId: section.clientId, companyId: section.client.companyId }, type, sectionId, {
        key, params: { section: section.title },
    })
}

/**
 * Records the client starts seeing once their reminders have gone out to the
 * office (PR 576, Codex's review): their section is shared, or they're moved
 * into a shared one. The overnight job only reminds once a record's window
 * opens, and has already marked these, so each whose reminder window has
 * opened and whose deadline hasn't come reminds the client now. The office
 * isn't told again.
 */
async function remindOfDeadlinesUnderway(tx: Prisma.TransactionClient, which: { sectionId: string } | { id: string }, timeZone: string | null) {
    const today = calendarDateStr(new Date(), resolveTimeZone(timeZone))
    const records = await tx.clientRecord.findMany({
        where: { ...which, expiryDate: { gte: parseExpiryDay(addDays(today, 1))! }, reminderDays: { gt: 0 }, notifiedDaysBefore: true },
        select: { id: true, expiryDate: true, reminderDays: true },
    })
    for (const record of records) {
        const expires = expiryDay(record.expiryDate!)
        if (today < addDays(expires, -record.reminderDays!)) continue
        await addDocumentReminder(tx, record.id, daysBetween(today, expires))
    }
}

/**
 * The catch-up when a section is shared. Its records are locked first, after the section as when one is
 * deleted, so the overnight run reminding one of them finishes before this reads it, or waits for this
 * share to land and reminds the client itself: either way once (PR 576).
 */
export async function remindOnSharing(tx: Prisma.TransactionClient, sectionId: string, timeZone: string | null) {
    await tx.$queryRaw`SELECT id FROM "ClientNote" WHERE "sectionId" = ${sectionId} ORDER BY id FOR NO KEY UPDATE`
    await remindOfDeadlinesUnderway(tx, { sectionId }, timeZone)
}

/** A record moved from a hidden section into a shared one: its deadline, if already underway, reminds the client now. */
export async function remindOfMovedRecord(tx: Prisma.TransactionClient, recordId: string) {
    const record = await tx.clientRecord.findUnique({
        where: { id: recordId },
        select: { section: { select: { client: { select: { company: { select: { timezone: true } } } } } } },
    })
    if (record) await remindOfDeadlinesUnderway(tx, { id: recordId }, record.section.client.company.timezone)
}

export async function addDocumentReminder(tx: Prisma.TransactionClient, recordId: string, days: number) {
    const record = await tx.clientRecord.findFirst({
        where: { id: recordId, section: { sharedWithClientAt: { not: null }, client: { archivedAt: null } } },
        select: {
            content: true, expiryDate: true, reminderDays: true, sectionId: true,
            section: { select: {
                clientId: true, sharedWithClientAt: true,
                client: { select: { companyId: true, company: { select: { taxUpdateEmails: true } } } },
            } },
        },
    })
    if (!record?.expiryDate || !record.reminderDays || !record.section.sharedWithClientAt ||
        !await statementsEnabled(tx, record.section.client.companyId)) return
    const scope = { clientId: record.section.clientId, companyId: record.section.client.companyId }
    const { type, key } = documentNotices.expiry
    const recipientIds = await addPortalNotices(tx, scope, type, record.sectionId, {
        key, params: { record: record.content.trim().slice(0, 100), days: daysParam(days) },
    })
    // A new reminder for the record replaces work for its previous deadline.
    await tx.documentReminderEmail.deleteMany({ where: { recordId } })
    if (!recipientIds.length || !record.section.client.company.taxUpdateEmails || process.env.VERCEL_ENV === "preview") return
    const people = await tx.clientAccount.findMany({
        where: { id: { in: recipientIds }, ...scope, emailNotifications: true },
        select: { id: true },
    })
    const { expiryDate, reminderDays, sectionId } = record
    const sharedAt = record.section.sharedWithClientAt
    await tx.documentReminderEmail.createMany({
        data: people.map(({ id: clientAccountId }) => ({ recordId, clientAccountId, sectionId, sharedAt, expiryDate, reminderDays })),
    })
}

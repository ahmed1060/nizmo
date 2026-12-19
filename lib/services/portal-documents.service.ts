import { createHash } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { can, type Actor } from "@/lib/permissions/can"
import { calendarDateStr } from "@/lib/time"
import { resolveTimeZone } from "@/lib/timezone"
import { expiryDay, expiryState } from "@/lib/record-expiry"
import { ownFilePath, parseRecordFiles } from "@/lib/record-files"
import { documentNotices, type PortalDocumentSection } from "@/lib/portal-document"
import { statementsEnabled } from "./client-statement.service"
import { addPortalNotices, portalAccount, sendPortalNoticeEmails, type ClientNoticeViewer } from "./client-notifications.service"
import { AuditLogService } from "./audit-log.service"

const fileKey = (url: string) => createHash("sha256").update(url).digest("hex")

function currentFiles(attachment: string | null, companyId: string) {
    return parseRecordFiles(attachment).filter(file => ownFilePath(file.url, companyId))
}

const sharedSections = (clientId: string, companyId: string): Prisma.RecordSectionWhereInput => ({
    clientId, sharedWithClientAt: { not: null }, client: { companyId, archivedAt: null },
})

export async function portalDocuments(viewer: ClientNoticeViewer): Promise<PortalDocumentSection[] | null> {
    const account = await portalAccount(viewer)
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
    const account = await portalAccount(viewer)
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
                client: { select: { companyId: true, archivedAt: true } } },
        })
        if (!section || (actor.role !== "SUPER_ADMIN" && actor.companyId !== section.client.companyId)) {
            throw new Error("RECORD_SECTION_NOT_FOUND")
        }
        const { companyId, archivedAt } = section.client
        if (!await statementsEnabled(tx, companyId)) throw new Error("RECORD_SECTION_NOT_FOUND")
        if (!can(actor, "records.share", { companyId })) throw new Error("RECORD_FORBIDDEN")
        if (shared && archivedAt) throw new Error("CLIENT_ARCHIVED")
        if (!!section.sharedWithClientAt === shared) return { shared }
        await tx.recordSection.update({
            where: { id: sectionId },
            data: { sharedWithClientAt: shared ? new Date() : null, sharedById: shared ? actor.id : null },
        })
        if (shared) {
            const { type, key } = documentNotices.shared
            await addPortalNotices(tx, { clientId: section.clientId, companyId }, type, sectionId, { key, params: { section: section.title } })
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

export type DocumentReminder = {
    recordId: string
    sectionId: string
    clientId: string
    companyId: string
    expiryDate: Date
    reminderDays: number
    days: number
    recipientIds: string[]
}

export async function addDocumentReminder(tx: Prisma.TransactionClient, recordId: string, days: number): Promise<DocumentReminder | undefined> {
    const record = await tx.clientRecord.findFirst({
        where: { id: recordId, section: { sharedWithClientAt: { not: null }, client: { archivedAt: null } } },
        select: {
            content: true, expiryDate: true, reminderDays: true, sectionId: true,
            section: { select: { clientId: true, client: { select: { companyId: true } } } },
        },
    })
    if (!record?.expiryDate || !record.reminderDays || !await statementsEnabled(tx, record.section.client.companyId)) return
    const scope = { clientId: record.section.clientId, companyId: record.section.client.companyId }
    const { type, key } = documentNotices.expiry
    const recipientIds = await addPortalNotices(tx, scope, type, record.sectionId, {
        key, params: { record: record.content.trim().slice(0, 100), days },
    })
    return { ...scope, recordId, sectionId: record.sectionId, expiryDate: record.expiryDate, reminderDays: record.reminderDays, days, recipientIds }
}

export async function sendDocumentReminderEmails(reminders: DocumentReminder[], origin: string) {
    const sendBy = Date.now() + 40_000
    for (const reminder of reminders) {
        if (Date.now() >= sendBy) break
        // Keep free-form record text out of email. Its details stay in the portal.
        await sendPortalNoticeEmails(reminder, {
            key: "notice_portal_document_email_expiring", params: { days: reminder.days },
        }, reminder.recipientIds, origin, async () => !!await prisma.clientRecord.findFirst({
            where: {
                id: reminder.recordId, expiryDate: reminder.expiryDate, reminderDays: reminder.reminderDays,
                section: { id: reminder.sectionId, ...sharedSections(reminder.clientId, reminder.companyId) },
            },
            select: { id: true },
        }), sendBy).catch(error => console.error("[document expiry email] delivery failed", error))
    }
}

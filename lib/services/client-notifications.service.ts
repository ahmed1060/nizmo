import { randomUUID } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { CLIENT_SESSION, clientPortalOpen } from "@/lib/client-sign-in"
import { documentNotices } from "@/lib/portal-document"
import type { PortalPreviewScope } from "./client-portal-preview.service"
import { CLIENT_STATEMENT_APPROVED } from "@/lib/client-statement-notice"
import { CLIENT_TAX_NOTICE, CLIENT_TAX_POSITION } from "@/lib/tax-notices"
import { noticeRow } from "@/lib/notice-row"
import { noticeDate, noticeNumber, renderNotice, type NoticeText } from "@/lib/notice"
import { ar } from "@/lib/translations/ar"
import { en } from "@/lib/translations/en"
import { button, coloursOf, escape, framed, oneLine, paragraph } from "@/lib/office-email"
import { sendOfficeEmail } from "@/lib/email"
import { defaultBrandColour } from "@/lib/page-brand-colour"
import { nameIn } from "@/lib/names"

export type ClientNoticeViewer = { id: string; clientId?: string | null; companyId?: string | null }

export async function portalAccount(viewer: ClientNoticeViewer) {
    if (!viewer.clientId || !viewer.companyId) return null
    const account = await prisma.clientAccount.findUnique({
        where: { id: viewer.id, clientId: viewer.clientId, companyId: viewer.companyId, activatedAt: { not: null } },
        select: { ...CLIENT_SESSION, emailNotifications: true },
    })
    return account && clientPortalOpen(account) ? account : null
}

async function noticeAccountId(viewer: ClientNoticeViewer) {
    const account = await portalAccount(viewer)
    if (!account) throw new Error("CLIENT_NOT_FOUND")
    return account.id
}

export async function clientNotifications(viewer: ClientNoticeViewer) {
    const clientAccountId = await noticeAccountId(viewer)
    const rows = await prisma.notification.findMany({
        where: { clientAccountId },
        select: {
            id: true, type: true, message: true, messageKey: true, messageParams: true,
            read: true, priority: true, relatedId: true, createdAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    })
    return rows.map(row => ({ ...row, userId: null, superAdminId: null }))
}

/** Shared events only. Current copies carry the same event ID in their params.
 * Older copies share their message and the transaction's database timestamp.
 */
export async function previewClientNotifications({ clientId, companyId }: PortalPreviewScope) {
    const types = [CLIENT_STATEMENT_APPROVED, CLIENT_TAX_NOTICE, CLIENT_TAX_POSITION, ...Object.values(documentNotices).map(event => event.type)]
    const rows = await prisma.$queryRaw<{
        id: string; type: string; message: string; messageKey: string | null; messageParams: unknown;
        relatedId: string | null; createdAt: Date
    }[]>`
        SELECT min(n.id) AS id, n.type, n.message, n."messageKey", n."messageParams", n."relatedId", n."createdAt"
        FROM "Notification" n
        JOIN "ClientAccount" a ON a.id = n."clientAccountId"
        WHERE a."clientId" = ${clientId} AND a."companyId" = ${companyId}
          AND n.type = ANY(${types}::text[])
        GROUP BY n.type, n.message, n."messageKey", n."messageParams", n."relatedId", n."createdAt"
        ORDER BY n."createdAt" DESC, id DESC
    `
    return rows.map(row => ({ ...row, read: true, priority: "NORMAL", userId: null, superAdminId: null }))
}

export async function readClientNotifications(viewer: ClientNoticeViewer, id?: string) {
    const clientAccountId = await noticeAccountId(viewer)
    await prisma.notification.updateMany({
        where: { clientAccountId, id, read: false },
        data: { read: true },
    })
}

export async function clientEmailPreference(viewer: ClientNoticeViewer) {
    return (await portalAccount(viewer))?.emailNotifications ?? null
}

export async function setClientEmailPreference(viewer: ClientNoticeViewer, on: boolean) {
    const id = await noticeAccountId(viewer)
    const result = await prisma.clientAccount.updateMany({
        where: { id, companyId: viewer.companyId!, clientId: viewer.clientId!, activatedAt: { not: null } },
        data: { emailNotifications: on },
    })
    if (!result.count) throw new Error("CLIENT_NOT_FOUND")
    return on
}

export type StatementNoticeDelivery = {
    statementId: string
    approvedAt: Date
    clientId: string
    companyId: string
    text: NoticeText
}

export async function addStatementApprovalNotices(tx: Prisma.TransactionClient, delivery: StatementNoticeDelivery) {
    return addPortalNotices(tx, delivery, CLIENT_STATEMENT_APPROVED, delivery.statementId, delivery.text)
}

export async function addPortalNotices(tx: Prisma.TransactionClient, scope: { clientId: string; companyId: string }, type: string, relatedId: string | null, notice: NoticeText, only: Prisma.ClientAccountWhereInput = {}) {
    const people = await tx.clientAccount.findMany({
        where: { ...only, clientId: scope.clientId, companyId: scope.companyId, activatedAt: { not: null } },
        select: { id: true },
    })
    if (people.length) {
        const row = noticeRow({ ...notice, params: { sharedEventId: randomUUID(), ...notice.params } })
        await tx.notification.createMany({ data: people.map(({ id }) => ({ ...row, clientAccountId: id, type, relatedId })) })
    }
    return people.map(({ id }) => id)
}

/**
 * Tells the client's people their tax position was updated
 * (CLIENT_PORTAL_ROUND_2_PLAN.md: What is sent), in the save that updates it:
 * whatever the company's switch for the email says, and whoever turned their
 * own off. One line for each `day`, the company's, as the email is one a day.
 * A later save that day that `changed` a claim puts it back on top, unread;
 * what went to a phone isn't sent twice. The client is held by whoever calls it.
 */
export async function tellPositionUpdated(tx: Prisma.TransactionClient, scope: { clientId: string; companyId: string }, day: string, now: Date, changed: boolean) {
    const sharedEventId = `tax-position:${scope.clientId}:${day}`
    const todays = { type: CLIENT_TAX_POSITION, messageParams: { path: ["sharedEventId"], equals: sharedEventId } }
    await addPortalNotices(tx, scope, CLIENT_TAX_POSITION, null, { key: "notice_portal_tax_position", params: { sharedEventId } }, { notifications: { none: todays } })
    // At the one time for all of them, so staff's preview shows it once.
    if (changed) await tx.notification.updateMany({ where: { ...todays, clientAccount: { clientId: scope.clientId } }, data: { createdAt: now, read: false } })
}

export async function removeStatementApprovalNotices(tx: Prisma.TransactionClient, statementId: string) {
    await tx.notification.deleteMany({
        where: { type: CLIENT_STATEMENT_APPROVED, relatedId: statementId, clientAccountId: { not: null } },
    })
}

/** Email follows the committed approval, with current visibility and opt-outs. */
export async function sendStatementApprovalEmails(delivery: StatementNoticeDelivery, origin: string) {
    if (process.env.VERCEL_ENV === "preview") return
    const { statementId, approvedAt, clientId, companyId, text } = delivery
    const lookup = {
        id: statementId, clientId, approvedAt,
        client: { companyId, archivedAt: null, company: { taxUpdateEmails: true } },
    }
    if (!await prisma.issuedClientStatement.findFirst({ where: lookup, select: { id: true } })) return
    const recipients = await prisma.notification.findMany({
        where: { type: CLIENT_STATEMENT_APPROVED, relatedId: statementId, clientAccountId: { not: null } },
        select: { clientAccountId: true },
    })
    const ids = recipients.flatMap(row => row.clientAccountId ? [row.clientAccountId] : [])
    await sendPortalNoticeEmails({ clientId, companyId }, text, ids, origin, async () =>
        !!await prisma.issuedClientStatement.findFirst({ where: lookup, select: { id: true } }))
}

/** Deliver an urgent notice using its own email-safe wording and current preferences. */
export async function sendPortalNoticeEmails(
    { clientId, companyId }: { clientId: string; companyId: string },
    text: NoticeText,
    ids: string[],
    origin: string,
    stillCurrent: () => Promise<boolean>,
    sendBy = Date.now() + 40_000,
) {
    if (!ids.length || process.env.VERCEL_ENV === "preview" || Date.now() >= sendBy) return
    const brand = await defaultBrandColour()
    for (let i = 0; i < ids.length && Date.now() < sendBy; i += 5) {
        if (!await stillCurrent()) break
        const people = await prisma.clientAccount.findMany({
            where: {
                id: { in: ids.slice(i, i + 5) }, clientId, companyId, activatedAt: { not: null }, emailNotifications: true,
                company: { taxUpdateEmails: true },
            },
            // The company's Arabic name too, for those who read Arabic.
            select: CLIENT_SESSION,
        })
        const batch = people.filter(account => clientPortalOpen(account))
        const sending = Promise.allSettled(batch.map(person => sendPortalNoticeEmail(person, text, origin, brand))).then(results => {
            const failures = results.filter(result => result.status === "rejected").length
            if (failures) console.error(`[client notification email] ${failures} messages couldn't be sent`)
        })
        let timer: ReturnType<typeof setTimeout> | undefined
        const deadline = new Promise<void>(resolve => { timer = setTimeout(resolve, Math.max(0, sendBy - Date.now())) })
        try {
            await Promise.race([sending, deadline])
        } finally {
            clearTimeout(timer)
        }
    }
}

// The caller checks the account's access and email preferences before sending.
export function sendPortalNoticeEmail(
    person: { name: string; email: string; language: string; company: { name: string; nameAr: string | null } },
    text: NoticeText,
    origin: string,
    brand: Awaited<ReturnType<typeof defaultBrandColour>>,
) {
    const signIn = `${origin}/login`
    const language = person.language === "en" ? "en" : "ar"
    const words = language === "ar" ? ar : en
    const subject = renderNotice(text, key => words[key], noticeDate(language), undefined, noticeNumber(language))
    // The office in its reader's language, as everywhere since step 7b.
    const office = oneLine(nameIn(language, { en: person.company.name, ar: person.company.nameAr }))
    const colours = coloursOf(brand)
    const sentBy = words.client_statement_email_sent_by.replace("{office}", () => office)
    return sendOfficeEmail({
        to: { name: person.name, address: person.email },
        fromName: office,
        replyTo: null,
        subject,
        text: [subject, "", words.sign_in, signIn, "", sentBy].join("\n"),
        html: framed({
            language, subject, office, colours,
            body: [paragraph(escape(subject)), button(escape(signIn), words.sign_in, colours)],
            sentBy: escape(sentBy),
            privacy: { href: `${origin}/privacy`, label: words.privacy_policy },
        }),
    })
}

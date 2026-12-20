import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { CLIENT_SESSION, clientPortalOpen } from "@/lib/client-sign-in"
import { CLIENT_STATEMENT_APPROVED } from "@/lib/client-statement-notice"
import { noticeRow } from "@/lib/notice-row"
import { noticeDate, noticeNumber, renderNotice, type NoticeText } from "@/lib/notice"
import { ar } from "@/lib/translations/ar"
import { en } from "@/lib/translations/en"
import { button, coloursOf, escape, framed, oneLine, paragraph } from "@/lib/office-email"
import { sendOfficeEmail } from "@/lib/email"
import { defaultBrandColour } from "@/lib/page-brand-colour"
import { nameIn } from "@/lib/names"

export type ClientNoticeViewer = { id: string; clientId?: string | null; companyId?: string | null }

async function portalAccount(viewer: ClientNoticeViewer) {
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
    const people = await tx.clientAccount.findMany({
        where: { clientId: delivery.clientId, companyId: delivery.companyId, activatedAt: { not: null } },
        select: { id: true },
    })
    if (people.length) {
        const row = noticeRow(delivery.text)
        await tx.notification.createMany({
            data: people.map(({ id }) => ({
                ...row, clientAccountId: id, type: CLIENT_STATEMENT_APPROVED, relatedId: delivery.statementId,
            })),
        })
    }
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
    if (!ids.length) return
    const brand = await defaultBrandColour()
    const signIn = `${origin}/login`
    const sendBy = Date.now() + 40_000
    for (let i = 0; i < ids.length && Date.now() < sendBy; i += 5) {
        // Recheck the approval and preferences for each batch.
        if (!await prisma.issuedClientStatement.findFirst({ where: lookup, select: { id: true } })) break
        const people = await prisma.clientAccount.findMany({
            where: {
                id: { in: ids.slice(i, i + 5) }, clientId, companyId, activatedAt: { not: null }, emailNotifications: true,
            },
            // The company's Arabic name too, for those who read Arabic.
            select: { ...CLIENT_SESSION, company: { select: { ...CLIENT_SESSION.company.select, nameAr: true } } },
        })
        const batch = people.filter(account => clientPortalOpen(account))
        const sending = Promise.allSettled(batch.map(person => {
            const language = person.language === "en" ? "en" : "ar"
            const words = language === "ar" ? ar : en
            const subject = renderNotice(text, key => words[key], noticeDate(language), undefined, noticeNumber(language))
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
        })).then(results => {
            const failures = results.filter(result => result.status === "rejected").length
            if (failures) console.error(`[statement approval email] ${failures} messages couldn't be sent`)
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

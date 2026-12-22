import type { DocumentReminderEmail } from "@prisma/client"
import { CLIENT_SESSION, clientPortalOpen } from "@/lib/client-sign-in"
import { defaultBrandColour } from "@/lib/page-brand-colour"
import { prisma } from "@/lib/prisma"
import { daysBetween, expiryDay } from "@/lib/record-expiry"
import { calendarDateStr } from "@/lib/time"
import { resolveTimeZone } from "@/lib/timezone"
import { sendPortalNoticeEmail } from "./client-notifications.service"
import { daysParam } from "@/lib/portal-document"

// Leave enough time for an in-flight SMTP call and the current invocation to end.
const CLAIM_MS = 15 * 60_000
const BATCH_SIZE = 5
const available = () => ({ OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(Date.now() - CLAIM_MS) } }] })

async function deliver(
    job: DocumentReminderEmail,
    origin: string,
    brand: Awaited<ReturnType<typeof defaultBrandColour>>,
    sendBy: number,
) {
    if (Date.now() >= sendBy) return
    const claimedAt = new Date()
    const { count } = await prisma.documentReminderEmail.updateMany({
        where: { id: job.id, ...available() },
        data: { claimedAt },
    })
    if (!count) return

    // Checked as it's queued now, not as the batch read it: a move between shared sections carries
    // it along (RecordService.update). The record is held meanwhile, so none lands between the two (PR 576).
    const current = await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "ClientNote" WHERE id = ${job.recordId} FOR SHARE`
        const queued = await tx.documentReminderEmail.findFirst({
            where: { id: job.id, claimedAt },
            select: { expiryDate: true, reminderDays: true, sectionId: true, sharedAt: true },
        })
        return queued && tx.documentReminderEmail.findFirst({
            where: {
                id: job.id, claimedAt,
                record: {
                    expiryDate: queued.expiryDate, reminderDays: queued.reminderDays, sectionId: queued.sectionId,
                    section: { sharedWithClientAt: queued.sharedAt, client: { archivedAt: null } },
                },
                clientAccount: { activatedAt: { not: null }, emailNotifications: true, company: { taxUpdateEmails: true } },
            },
            select: {
                expiryDate: true,
                // The company's Arabic name too, for those who read Arabic.
                clientAccount: { select: { ...CLIENT_SESSION, company: { select: { ...CLIENT_SESSION.company.select, nameAr: true } } } },
                record: { select: { section: { select: {
                    client: { select: { id: true, companyId: true, company: { select: { timezone: true } } } },
                } } } },
            },
        })
    })
    const person = current?.clientAccount
    const client = current?.record.section.client
    if (current && person && client && person.clientId === client.id && person.companyId === client.companyId && clientPortalOpen(person)) {
        const today = calendarDateStr(new Date(), resolveTimeZone(client.company.timezone))
        const days = daysBetween(today, expiryDay(current.expiryDate))
        if (days >= 0) {
            if (Date.now() >= sendBy) return
            // Keep record text out of email. Recalculate the days for a later retry.
            await sendPortalNoticeEmail(person, days === 0
                ? { key: "notice_portal_document_email_today" }
                : { key: "notice_portal_document_email_expiring", params: { days: daysParam(days) } }, origin, brand)
        }
    }
    // Delivered, permanently unroutable, expired or no longer eligible.
    await prisma.documentReminderEmail.deleteMany({ where: { id: job.id, claimedAt } })
}

/** Drain committed expiry emails, including any left behind by an earlier run. */
export async function sendDocumentReminderEmails(origin: string, budgetMs = 40_000) {
    if (process.env.VERCEL_ENV === "preview" || budgetMs <= 0) return
    const sendBy = Date.now() + budgetMs
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<void>(resolve => { timer = setTimeout(resolve, budgetMs) })
    try {
        let brand: Awaited<ReturnType<typeof defaultBrandColour>> | undefined
        while (Date.now() < sendBy) {
            const jobs = await prisma.documentReminderEmail.findMany({
                where: available(),
                orderBy: [{ expiryDate: "asc" }, { id: "asc" }],
                take: BATCH_SIZE,
            })
            if (!jobs.length || Date.now() >= sendBy) break
            const colour = (brand ??= await defaultBrandColour())
            const sending = Promise.all(jobs.map(job => deliver(job, origin, colour, sendBy).catch(error => {
                // Keep the row. Its claim lapses, so a later run can try it again.
                console.error("[document expiry email] delivery failed", error)
            }))).then(() => true)
            if (!await Promise.race([sending, deadline])) break
        }
    } finally {
        clearTimeout(timer)
    }
}

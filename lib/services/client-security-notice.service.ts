import { after } from "next/server"
import type { Prisma } from "@prisma/client"
import { appOrigin, PRODUCTION_ORIGIN } from "@/lib/app-origin"
import { noticeRow } from "@/lib/notice-row"
import { defaultBrandColour } from "@/lib/page-brand-colour"
import { sendPortalNoticeEmail } from "./client-notifications.service"

const securityNotices = {
    newBrowser: "notice_portal_security_new_browser",
    enabled: "notice_portal_security_enabled",
    disabled: "notice_portal_security_disabled",
    reset: "notice_portal_security_reset",
    password: "notice_portal_security_password",
} as const

export type ClientSecurityEvent = keyof typeof securityNotices
type Recipient = { id: string; name: string; email: string; language: string; company: { name: string; nameAr: string | null } }

export async function addClientSecurityNotice(db: Pick<Prisma.TransactionClient, "notification">, accountId: string, event: ClientSecurityEvent) {
    await db.notification.create({
        data: { clientAccountId: accountId, type: "CLIENT_PORTAL_SECURITY", ...noticeRow({ key: securityNotices[event] }) },
    })
}

export function sendClientSecurityNotice(person: Recipient, event: ClientSecurityEvent, requestUrl = PRODUCTION_ORIGIN) {
    if (process.env.VERCEL_ENV === "preview") return
    after(async () => {
        try {
            await sendPortalNoticeEmail(person, { key: securityNotices[event] }, appOrigin(requestUrl), await defaultBrandColour())
        } catch (error) {
            console.error("[client security email]", error)
        }
    })
}

import { prisma } from "@/lib/prisma"
import { renderNotice, noticeDate, noticeNumber, noticeTime, type NoticeKey, type NoticeParam } from "@/lib/notice"
import type { TranslationKey } from "@/lib/translations"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"
import { fcmAccount, sendFcm, type PushMessage, type PushOutcome } from "@/lib/push/fcm"
import { apnsAccount, sendApns } from "@/lib/push/apns"
// Where the bell opens a notice; the push opens the same page (review on #25).
import { attendanceNoticeTarget } from "@/lib/attendance-notice-target"
import { hasBundle, resolveBundles } from "@/lib/features/bundles"
import { CompanyService } from "./company.service"

/**
 * Notices pushed to the check-in app (ATTENDANCE_PLAN.md §13.4): what is
 * about the person's own attendance, sent to their phone as well as the bell.
 *
 * An outbox, not a send at the moment of writing: notices are written inside
 * transactions that may yet roll back, and a push can't be taken back. So a
 * notice is written as usual, and flush() later sends what is new and not
 * yet pushed — the reminder job calls it every few minutes. A notice older
 * than half an hour isn't pushed at all: a late push about a check-in is
 * noise.
 */

/** The notice types pushed: each is addressed to the person about their own attendance. */
export const PUSHED_TYPES = ["ATTENDANCE_CHECK_IN", "ATTENDANCE_DAY", "ATTENDANCE_PHONE", "ATTENDANCE_REQUEST", "ATTENDANCE_REMINDER", "ATTENDANCE_FACE"] as const

/**
 * Notices of those types that are about someone else: "a new phone is waiting
 * for your approval" goes to whoever decides phones, and is no news about
 * their own attendance (review on #25). So are permission hours, a mission, a
 * missing punch or overtime waiting for a decision.
 */
export const NOT_PUSHED_KEYS = [
    "notice_att_phone_requested", "notice_att_permission_requested", "notice_att_mission_requested", "notice_att_missing_reported",
    "notice_att_overtime_waiting", "notice_att_overtime_waiting_many",
] as const satisfies readonly NoticeKey[]

/** Whether a notice is the check-in app's to push: about the person's own attendance. */
export const isForTheApp = (n: { type: string; messageKey: string | null }): boolean =>
    (PUSHED_TYPES as readonly string[]).includes(n.type) && !(NOT_PUSHED_KEYS as readonly (string | null)[]).includes(n.messageKey)

const FRESH_FOR_MS = 30 * 60_000
/** A claim older than this was a run that died: the notice is free again. */
const CLAIM_LAPSES_MS = 2 * 60_000
const BATCH = 200
const LIVE = { status: { in: ["ACTIVE", "PENDING"] as ("ACTIVE" | "PENDING")[] } }
const TOKEN = { pushToken: { not: null } }
/**
 * The people whose pushTarget has a token, for the query: their phone waiting
 * for approval has one, or none waits and the one in use has. (One phone
 * waits at most: CheckInPhone_one_pending.) A notice for anyone else is left
 * out until their phone has a token: taken and put back each run, enough of
 * them filled every batch and kept newer notices from going (review on #49).
 */
const REACHABLE = {
    OR: [
        { checkInPhones: { some: { status: "PENDING" as const, ...TOKEN } } },
        { AND: [{ checkInPhones: { some: { status: "ACTIVE" as const, ...TOKEN } } }, { checkInPhones: { none: { status: "PENDING" as const } } }] },
    ],
}

/**
 * The phone a person's pushes go to: the one waiting for approval when there
 * is one — from the moment it was asked for, the old one can't check in and
 * may be lost (§9.3) — else the one in use. Neither, if that phone has no
 * token yet (review on #25).
 */
export function pushTarget<P extends { status: string; pushToken: string | null }>(phones: readonly P[]): P | null {
    const phone = phones.find(p => p.status === "PENDING") ?? phones.find(p => p.status === "ACTIVE") ?? null
    return phone?.pushToken ? phone : null
}

export type Platform = "ANDROID" | "IOS"
export type Sender = (platform: Platform, token: string, message: PushMessage) => Promise<PushOutcome | "NOT_CONFIGURED">

/** The senders the server is set up for (FCM_SERVICE_ACCOUNT, APNS_*); a platform without one is skipped. */
export function configuredSender(env: Record<string, string | undefined> = process.env): Sender | null {
    const fcm = fcmAccount(env), apns = apnsAccount(env)
    if (!fcm && !apns) return null
    return async (platform, token, message) => {
        if (platform === "ANDROID") return fcm ? sendFcm(fcm, token, message) : "NOT_CONFIGURED"
        return apns ? sendApns(apns, token, message) : "NOT_CONFIGURED"
    }
}

/** The kinds of phone the server can push to. */
export function configuredPlatforms(env: Record<string, string | undefined> = process.env): ReadonlySet<Platform> {
    return new Set<Platform>([...(fcmAccount(env) ? ["ANDROID" as const] : []), ...(apnsAccount(env) ? ["IOS" as const] : [])])
}

/**
 * Whether the check-in app takes a person's own attendance notices, so their
 * browsers don't: their phone is registered with it, their company still has
 * the add-on, and the server can send to that kind of phone.
 */
export function appTakes(user: {
    checkInPhones: readonly { status: string; platform: Platform; pushToken: string | null }[]
    company: { package: Parameters<typeof resolveBundles>[0] } | null
}, sendsTo: ReadonlySet<Platform>): boolean {
    if (sendsTo.size === 0 || !user.company || !hasBundle(resolveBundles(user.company.package), "ATTENDANCE_MOBILE")) return false
    const phone = pushTarget(user.checkInPhones)
    return !!phone && sendsTo.has(phone.platform)
}

const DICTS = { en, ar } as Record<string, Record<TranslationKey, string>>

/** The notice as its reader reads it in the bell, in their language. */
function textOf(n: { message: string; messageKey: string | null; messageParams: unknown }, language: string): string {
    if (!n.messageKey) return n.message
    const dict = DICTS[language] ?? en
    return renderNotice(
        { key: n.messageKey as TranslationKey, params: (n.messageParams ?? {}) as Record<string, NoticeParam> },
        key => dict[key] ?? (en as Record<TranslationKey, string>)[key] ?? key,
        noticeDate(language),
        noticeTime(language),
        noticeNumber(language),
    )
}

export class PushService {
    /**
     * Sends the new notices not yet pushed to the phones they belong on.
     * Each is claimed before it is sent, so two runs at once never send one
     * twice. A token the push service no longer knows is forgotten; a send
     * that failed for another reason is released, to try again next run
     * while the notice is still fresh.
     */
    static async flush(now = new Date(), sender: Sender | null = configuredSender(), sendsTo: ReadonlySet<Platform> = configuredPlatforms()) {
        if (!sender) return { sent: 0, skipped: "NOT_CONFIGURED" as const }
        const lapsed = new Date(now.getTime() - CLAIM_LAPSES_MS)
        // Those whose browsers get them instead (device-notice.service.ts) are
        // left out, not taken and put back: enough of theirs, waiting for
        // quiet hours to end, would fill every batch.
        const withBrowsers = await prisma.user.findMany({
            where: { AND: [REACHABLE, { noticeDevices: { some: {} } }] },
            select: {
                id: true, checkInPhones: { where: LIVE, select: { status: true, platform: true, pushToken: true } },
                company: { select: { package: { select: { hasCompanyManagement: true, hasHR: true, hasAttendanceTerminals: true, hasAttendanceMobile: true, hasClientPortal: true } } } },
            },
        })
        const toBrowsersAlone = withBrowsers.filter(user => !appTakes(user, sendsTo)).map(user => user.id)
        const due = await prisma.notification.findMany({
            where: {
                ...(toBrowsersAlone.length > 0 ? { userId: { notIn: toBrowsersAlone } } : {}),
                pushedAt: null, createdAt: { gte: new Date(now.getTime() - FRESH_FOR_MS) }, type: { in: [...PUSHED_TYPES] },
                AND: [
                    { OR: [{ messageKey: null }, { messageKey: { notIn: [...NOT_PUSHED_KEYS] } }] },
                    { OR: [{ pushClaimedAt: null }, { pushClaimedAt: { lt: lapsed } }] },
                ],
                user: REACHABLE,
            },
            select: {
                id: true, type: true, message: true, messageKey: true, messageParams: true, relatedId: true,
                user: { select: { language: true, companyId: true, noticeDevices: { take: 1, select: { id: true } }, checkInPhones: { where: LIVE, select: { id: true, status: true, platform: true, pushToken: true } } } },
            },
            orderBy: { createdAt: "asc" },
            take: BATCH,
        })
        // Only while the company still has the Mobile App add-on: phones and
        // their tokens outlive the package that paid for them (review on #25).
        const mobile = new Map<string, boolean>()
        for (const companyId of new Set(due.map(n => n.user?.companyId).filter((c): c is string => !!c))) {
            const company = await CompanyService.settingsExposure(companyId)
            mobile.set(companyId, !!company && hasBundle(resolveBundles(company.package), "ATTENDANCE_MOBILE"))
        }
        let sent = 0, forgotten = 0, failed = 0
        for (const n of due) {
            if (!n.user?.companyId || !mobile.get(n.user.companyId)) {
                // Turned on in a browser since the query: left for it.
                if (n.user?.noticeDevices.length) continue
                // Never to be pushed: marked, so it isn't looked at again.
                await prisma.notification.updateMany({ where: { id: n.id, pushedAt: null }, data: { pushedAt: now } })
                continue
            }
            // Claimed, not yet marked sent: if this run dies before the
            // answer, the claim lapses and a later run sends it. At the time
            // it is taken, not when the run began: a run minutes into its
            // batch made a claim another run saw as lapsed at once, and both
            // sent (review on #25).
            const claimedAt = new Date()
            const { count } = await prisma.notification.updateMany({
                where: { id: n.id, pushedAt: null, OR: [{ pushClaimedAt: null }, { pushClaimedAt: { lt: lapsed } }] },
                data: { pushClaimedAt: claimedAt },
            })
            if (count === 0) continue
            const language = n.user?.language ?? "en"
            const message: PushMessage = { title: (DICTS[language] ?? en).app_name, body: textOf(n, language), link: attendanceNoticeTarget(n.type, n.relatedId, n.messageKey) }
            let delivered = false, retry = false
            const phones = n.user?.checkInPhones ?? []
            const target = pushTarget(phones)
            // A new phone waiting for approval, its token not registered yet (asked for since the query): the
            // notice waits for it, while fresh, rather than being marked sent with nothing sent (review on #25).
            if (!target && phones.some(p => p.status === "PENDING" && !p.pushToken)) retry = true
            for (const phone of target ? [target] : []) {
                const outcome = await sender(phone.platform, phone.pushToken!, message)
                if (outcome === "SENT") delivered = true
                else if (outcome === "INVALID_TOKEN") {
                    await prisma.checkInPhone.updateMany({ where: { id: phone.id, pushToken: phone.pushToken }, data: { pushToken: null, pushTokenAt: null } })
                    forgotten++
                } else if (outcome === "FAILED") retry = true
            }
            if (delivered) sent++
            // Their phone didn't get it and won't, but their browsers may (device-notice.service.ts).
            const toBrowsers = !delivered && !retry && !!n.user?.noticeDevices.length
            if ((retry && !delivered) || toBrowsers) {
                if (target && retry) failed++
                await prisma.notification.updateMany({ where: { id: n.id, pushClaimedAt: claimedAt }, data: { pushClaimedAt: null } })
            } else {
                // Sent, or never to be: a dead token, no phone to send to, no service for its platform.
                await prisma.notification.updateMany({ where: { id: n.id, pushClaimedAt: claimedAt }, data: { pushedAt: now } })
            }
        }
        return { sent, forgotten, failed }
    }
}

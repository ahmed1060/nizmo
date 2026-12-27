import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"
import type { TranslationKey } from "@/lib/translations"
import { DEVICE_NOTICE_KEYS, deviceRule, deviceText, type DeviceKind } from "@/lib/device-notice"
import { batchesDue, GIVE_UP_AFTER_MS, type DeviceBatch } from "@/lib/device-timing"
import {
    clientRecipient, DEVICE_CLIENT, DEVICE_SUPER_ADMIN, DEVICE_USER, sessionStands, superAdminRecipient, userRecipient,
    type Recipient,
} from "@/lib/device-recipient"
import { CLIENT_AREA } from "@/lib/client-session"
import { openBell } from "@/lib/open-bell"
import { noticeTarget } from "@/lib/notice-target"
import type { PushOutcome } from "@/lib/push/fcm"
import { sendWebPush, webPushAccount, type WebPushDevice } from "@/lib/push/web"
import { AuditLogService } from "./audit-log.service"
import { appTakes, configuredPlatforms, isForTheApp, type Platform } from "./push.service"

/**
 * The bell's notices, sent to the browsers people turned them on in
 * (LATER_CHANGES_PLAN.md §7.76). The same outbox as the check-in app's
 * (push.service.ts), on the same five-minute job and the same two marks:
 * claimed while it's being sent, and pushed once it has gone, so a notice
 * goes one way, once. A notice nothing took stays as it was, in the bell.
 */

/** A claim older than this was a run that died: its notices are free again. */
const CLAIM_LAPSES_MS = 2 * 60_000
/** Longer than any notice waits: a day of quiet hours, and the hour it's held to go with others. */
const LOOK_BACK_MS = 26 * 60 * 60_000
/** Without Nizmo opened on it for this long, the sign-in has ended by itself. */
const UNUSED_FOR_MS = 30 * 24 * 60 * 60_000
/** How often the job is called (/api/cron/check-in-reminder). */
const RUNS_EVERY_MS = 5 * 60_000
/** People sent to at once, and when a run stops starting on more: the next is minutes away. */
const AT_ONCE = 10
const STOP_AFTER_MS = 40_000
/** How long a browser's service keeps a message for a device that's off, in seconds. */
const KEEP_FOR = 4 * 60 * 60
const KEEP_FOR_ITS_MOMENT = 30 * 60
/** A message holds about 4,000 bytes: ids past this many are left out, and only the clearing of old ones misses them. */
const IDS_IN_MESSAGE = 40

/** What the site's service worker is given to show. */
export type DeviceMessage = {
    title: string
    body: string
    language: "ar" | "en"
    /** The page a tap opens: what it's about, or the bell. */
    page: string
    /** Where a tap on one alone marks it read, or null for none to mark. */
    read: string | null
    /** The notices it's about, for marking them read on a tap and clearing it once they are. */
    notices: string[]
}

export type DeviceSender = (device: WebPushDevice, message: DeviceMessage, keepFor: number) => Promise<PushOutcome>

/** The sender the server is set up for (VAPID_*), or null without its keys. */
export function configuredDeviceSender(env: Record<string, string | undefined> = process.env): DeviceSender | null {
    const account = webPushAccount(env)
    return account && ((device, message, keepFor) => sendWebPush(account, device, message, keepFor))
}

const OWNERS = ["userId", "superAdminId", "clientAccountId"] as const
type OwnerField = (typeof OWNERS)[number]
type Owned = Record<OwnerField, string | null>
const ownerOf = (row: Owned): string => {
    const field = OWNERS.find(f => row[f])!
    return `${field}:${row[field]}`
}

const DEVICE = { id: true, userId: true, superAdminId: true, clientAccountId: true, endpoint: true, p256dh: true, auth: true, sid: true, sessionVersion: true, createdAt: true } as const
const NOTICE = { id: true, userId: true, superAdminId: true, clientAccountId: true, type: true, messageKey: true, messageParams: true, relatedId: true, createdAt: true } as const
type Device = Prisma.NoticeDeviceGetPayload<{ select: typeof DEVICE }>
type Notice = Prisma.NotificationGetPayload<{ select: typeof NOTICE }>
type Told = Pick<Notice, "type" | "messageKey">

const group = <T extends Owned>(rows: readonly T[]) => {
    const by = new Map<string, T[]>()
    for (const row of rows) {
        const owner = ownerOf(row)
        const kept = by.get(owner)
        if (kept) kept.push(row)
        else by.set(owner, [row])
    }
    return by
}

/** The message for the notices going together. */
export function deviceMessage(batch: DeviceBatch<Notice>, to: Pick<Recipient, "language" | "title">): DeviceMessage {
    const dict = (to.language === "ar" ? ar : en) as Record<TranslationKey, string>
    const [first] = batch.notices
    const client = first.clientAccountId !== null
    const alone = batch.notices.length === 1
    return {
        title: to.title,
        body: deviceText(batch.notices.map(n => n.messageKey ?? ""), key => dict[key], to.language, first.messageParams),
        language: to.language,
        page: (alone && noticeTarget(first)) || openBell(client ? CLIENT_AREA : "/dashboard"),
        // Several stay unread until they're seen in the bell.
        read: alone ? `/api${client ? "/portal" : ""}/notifications` : null,
        notices: batch.notices.slice(0, IDS_IN_MESSAGE).map(n => n.id),
    }
}

export class DeviceNoticeService {
    /** Sends what is due to go now. Run after the check-in app's own (PushService.flush), which has first call on what's its. */
    static async flush(now = new Date(), send: DeviceSender | null = configuredDeviceSender(), app: ReadonlySet<Platform> = configuredPlatforms()) {
        const result = { sent: 0, notices: 0, forgotten: 0, failed: 0 }
        if (!send) return { ...result, skipped: "NOT_CONFIGURED" as const }
        const startedAt = Date.now()

        result.forgotten += (await prisma.noticeDevice.deleteMany({ where: { lastUsedAt: { lt: new Date(now.getTime() - UNUSED_FOR_MS) } } })).count
        const devices = group(await prisma.noticeDevice.findMany({ select: DEVICE }))
        if (devices.size === 0) return result

        const ids = (field: OwnerField) => [...devices.values()].map(([d]) => d[field]).filter(id => id !== null)
        const theirs = { OR: [{ userId: { in: ids("userId") } }, { superAdminId: { in: ids("superAdminId") } }, { clientAccountId: { in: ids("clientAccountId") } }] } satisfies Prisma.NotificationWhereInput
        const free = this.free(now)
        const waiting = group(await prisma.notification.findMany({
            where: { AND: [theirs, free], messageKey: { in: DEVICE_NOTICE_KEYS }, createdAt: { gte: new Date(now.getTime() - LOOK_BACK_MS) } },
            select: NOTICE,
            orderBy: { createdAt: "asc" },
        }))
        if (waiting.size === 0) return result

        const [system, users, admins, clients, gone] = await Promise.all([
            prisma.systemSettings.findUnique({ where: { id: "default" }, select: { maintenanceMode: true, defaultTimezone: true } }),
            prisma.user.findMany({ where: { id: { in: this.waitingIds(waiting, "userId") } }, select: DEVICE_USER }),
            prisma.superAdmin.findMany({ where: { id: { in: this.waitingIds(waiting, "superAdminId") } }, select: DEVICE_SUPER_ADMIN }),
            prisma.clientAccount.findMany({ where: { id: { in: this.waitingIds(waiting, "clientAccountId") } }, select: DEVICE_CLIENT }),
            // What went before, for the ones after it to wait and go together. As far
            // back as the waiting ones: one held for the hour is late without it.
            prisma.notification.findMany({
                where: { ...theirs, messageKey: { in: DEVICE_NOTICE_KEYS }, pushedAt: { gte: new Date(now.getTime() - LOOK_BACK_MS) } },
                select: { userId: true, superAdminId: true, clientAccountId: true, type: true, messageKey: true, pushedAt: true },
                orderBy: { pushedAt: "asc" },
            }),
        ])
        const state = { maintenanceMode: system?.maintenanceMode ?? false, defaultTimezone: system?.defaultTimezone ?? null }
        const last = group(gone)
        const people: { owner: string; to: Recipient; notApps: (n: Told) => boolean }[] = [
            ...users.map(user => {
                const taken = appTakes(user, app)
                return { owner: `userId:${user.id}`, to: userRecipient(user, state, now), notApps: (n: Told) => !(taken && isForTheApp(n)) }
            }),
            ...admins.map(admin => ({ owner: `superAdminId:${admin.id}`, to: superAdminRecipient(admin, state), notApps: () => true })),
            ...clients.map(client => ({ owner: `clientAccountId:${client.id}`, to: clientRecipient(client, state, now), notApps: () => true })),
        ]

        const queue = this.fromTurn(people, now)
        const work = async () => {
            for (let person = queue.shift(); person && Date.now() - startedAt < STOP_AFTER_MS; person = queue.shift()) {
                const { owner, to, notApps } = person
                const standing: Device[] = []
                for (const device of devices.get(owner) ?? []) {
                    if (sessionStands(to, device)) standing.push(device)
                    // Its session was ended: signed out everywhere, or a new password.
                    else result.forgotten += await this.forget(device)
                }
                if (!to.open || standing.length === 0) continue
                // Not what was in the bell before they turned it on.
                const since = Math.min(...standing.map(d => d.createdAt.getTime()))
                const theirWaiting = (waiting.get(owner) ?? []).filter(n => n.createdAt.getTime() >= since && notApps(n))
                const lastOf = new Map<DeviceKind, Date>()
                for (const went of last.get(owner) ?? []) {
                    const rule = deviceRule(went.messageKey)
                    // What the check-in app pushed didn't go here, in quiet hours or out of them.
                    if (rule && !rule.atOnce && went.pushedAt && notApps(went)) lastOf.set(rule.kind, went.pushedAt)
                }
                for (const batch of batchesDue(theirWaiting, { now, timeZone: to.timeZone, choices: to.choices, last: lastOf })) {
                    await this.sendBatch(batch, to, standing, send, now, result)
                }
            }
        }
        await Promise.all(Array.from({ length: AT_ONCE }, work))

        // Nothing got through at all: the keys, or the services. One line for
        // the Super Admin, where every other failure of the server's is.
        if (result.failed > 0 && result.sent === 0) {
            await AuditLogService.logSystemError({ error: new Error(`Device notifications: none of ${result.failed} could be sent`), route: "/api/cron/check-in-reminder", method: "GET" })
        }
        return result
    }

    /**
     * Everybody, each run from further along: over the half hour a notice is
     * worth sending, its runs start at even steps through them all. So where
     * a service doesn't answer and a run's time is spent waiting on it,
     * nobody is always among those it didn't get to.
     */
    private static fromTurn<P extends { owner: string }>(people: readonly P[], now: Date): P[] {
        const turns = GIVE_UP_AFTER_MS / RUNS_EVERY_MS
        const from = Math.floor(people.length * (Math.floor(now.getTime() / RUNS_EVERY_MS) % turns) / turns)
        const inOrder = [...people].sort((a, b) => (a.owner < b.owner ? -1 : 1))
        return [...inOrder.slice(from), ...inOrder.slice(0, from)]
    }

    /** Not sent, not read, and not being sent by another run. */
    private static free(now: Date) {
        return {
            pushedAt: null, read: false,
            OR: [{ pushClaimedAt: null }, { pushClaimedAt: { lt: new Date(now.getTime() - CLAIM_LAPSES_MS) } }],
        } satisfies Prisma.NotificationWhereInput
    }

    private static waitingIds(waiting: ReadonlyMap<string, Notice[]>, field: OwnerField): string[] {
        return [...waiting.values()].map(([n]) => n[field]).filter(id => id !== null)
    }

    private static async forget(device: Pick<Device, "id" | "endpoint">): Promise<number> {
        return (await prisma.noticeDevice.deleteMany({ where: { id: device.id, endpoint: device.endpoint } })).count
    }

    private static async sendBatch(batch: DeviceBatch<Notice>, to: Recipient, devices: readonly Device[], send: DeviceSender, now: Date, result: { sent: number; notices: number; forgotten: number; failed: number }) {
        // Taken first, so two runs at once never send one twice; what another
        // run took, or was read meanwhile, isn't in the message.
        const claimedAt = new Date()
        const taken = await prisma.notification.updateManyAndReturn({ where: { id: { in: batch.notices.map(n => n.id) }, ...this.free(now) }, data: { pushClaimedAt: claimedAt }, select: { id: true } })
        const mine = new Set(taken.map(n => n.id))
        const notices = batch.notices.filter(n => mine.has(n.id))
        if (notices.length === 0) return

        const atOnce = deviceRule(notices[0].messageKey)?.atOnce
        const message = deviceMessage({ ...batch, notices }, to)
        const outcomes = await Promise.all(devices.map(async device => {
            const outcome = await send(device, message, atOnce ? KEEP_FOR_ITS_MOMENT : KEEP_FOR)
            if (outcome === "INVALID_TOKEN") result.forgotten += await this.forget(device)
            return outcome
        }))
        const claimed = { id: { in: notices.map(n => n.id) }, pushClaimedAt: claimedAt }
        if (outcomes.includes("SENT")) {
            result.sent++
            result.notices += notices.length
            await prisma.notification.updateMany({ where: claimed, data: { pushedAt: now } })
        } else {
            // Tried again by the next runs while it's in time (GIVE_UP_AFTER_MS), and then in the bell alone.
            if (outcomes.includes("FAILED")) result.failed++
            await prisma.notification.updateMany({ where: claimed, data: { pushClaimedAt: null } })
        }
    }
}

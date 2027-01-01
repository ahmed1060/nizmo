import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { isClientAccount, loggedAs } from "@/lib/client-session"
import { DEFAULT_CHOICES, type DeviceChoices } from "@/lib/device-timing"
import type { DeviceSession } from "@/lib/device-recipient"
import type { PushOutcome } from "@/lib/push/fcm"
import { arePushKeys, isPushService, webPushAccount, type WebPushDevice } from "@/lib/push/web"
import { CompanyReportService } from "./company-report.service"
import { configuredDeviceSender, type DeviceMessage, type DeviceSender } from "./device-notice.service"
import { sniffDeviceLabel } from "./trusted-device.service"

/**
 * The browsers somebody turned notifications on in, and what they chose for
 * them (LATER_CHANGES_PLAN.md §7.76). Always the signed-in person's own:
 * every read and write here names its owner.
 */

/** Whose devices: one of the company's people, a Super Admin, or one of a client's people. */
export type DeviceOwner = { userId: string } | { superAdminId: string } | { clientAccountId: string }
type SignedIn = { id?: unknown; role?: unknown; preview?: unknown; companyId?: string | null }

/** More than anyone uses: past it, the one longest unused goes. */
const MOST_DEVICES = 10
/** A test is wanted now or not at all, in seconds. */
const KEEP_TEST_FOR = 60

/** A Super Admin previewing a role is still the Super Admin, as in the audit log. */
export function deviceOwner(who: SignedIn): DeviceOwner | null {
    if (isClientAccount(who)) return typeof who.id === "string" ? { clientAccountId: who.id } : null
    const { userId, superAdminId } = loggedAs(who)
    return superAdminId ? { superAdminId } : userId ? { userId } : null
}

export class NoticeDeviceService {
    /** Whether they're offered it at all: the server has its keys, and their company turned it on. */
    static async offered(who: SignedIn): Promise<boolean> {
        if (!webPushAccount()) return false
        const owner = deviceOwner(who)
        if (!owner) return false
        if ("superAdminId" in owner) return true
        if (!who.companyId) return false
        const company = await prisma.company.findUnique({ where: { id: who.companyId }, select: { deviceNoticesOn: true } })
        return !!company?.deviceNoticesOn
    }

    /** What their settings page shows. The addresses themselves stay on the server. */
    static async settings(who: SignedIn) {
        const owner = deviceOwner(who)
        const offered = await this.offered(who)
        if (!owner || !offered) return { offered: false as const }
        const [devices, choices, payslips, reports] = await Promise.all([
            prisma.noticeDevice.findMany({ where: owner, orderBy: { lastUsedAt: "desc" }, select: { id: true, label: true, lastUsedAt: true } }),
            this.choices(owner),
            // Two more kinds to turn off: their payslips, where the company shows them (§7.85),
            "userId" in owner && !!who.companyId && prisma.company.findUnique({ where: { id: who.companyId }, select: { payslipsVisible: true } }).then(c => !!c?.payslipsVisible),
            // and for whoever the company reports go to (§7.73).
            "userId" in owner && CompanyReportService.reads(who as { id?: string; role?: string; companyId?: string | null }),
        ])
        return { offered: true as const, publicKey: webPushAccount()!.publicKey, devices, choices, payslips, reports }
    }

    private static async choices(owner: DeviceOwner): Promise<DeviceChoices> {
        const select = { kindsOff: true, quietOn: true, quietFrom: true, quietTo: true } as const
        // A client's people choose on or off alone, for each device.
        const row = "clientAccountId" in owner ? null : await prisma.noticeChoice.findFirst({ where: owner, select })
        return row ?? DEFAULT_CHOICES
    }

    /** Turned on in this browser, by them, from this session: taken from whoever had it on there before. */
    static async turnOn(who: SignedIn, session: DeviceSession, device: WebPushDevice, userAgent: string | null): Promise<{ id: string }> {
        const owner = deviceOwner(who)
        if (!owner || !(await this.offered(who))) throw new Error("DEVICE_NOTICES_OFF")
        if (!isPushService(device.endpoint) || !arePushKeys(device)) throw new Error("DEVICE_NOT_SUPPORTED")
        const now = new Date()
        const theirs = {
            userId: null, superAdminId: null, clientAccountId: null, ...owner,
            p256dh: device.p256dh, auth: device.auth, label: sniffDeviceLabel(userAgent) ?? null,
            sid: session.sid, sessionVersion: session.sessionVersion, createdAt: now, lastUsedAt: now,
        }
        const kept = await prisma.noticeDevice.upsert({
            where: { endpoint: device.endpoint }, create: { endpoint: device.endpoint, ...theirs }, update: theirs, select: { id: true },
        })
        const extra = await prisma.noticeDevice.findMany({ where: { ...owner, id: { not: kept.id } }, orderBy: { lastUsedAt: "desc" }, skip: MOST_DEVICES - 1, select: { id: true } })
        if (extra.length) await prisma.noticeDevice.deleteMany({ where: { ...owner, id: { in: extra.map(d => d.id) } } })
        return kept
    }

    /**
     * Nizmo opened in a browser with it on: used now, by the session it's
     * opened in, so it lasts as long as that one does. Null where it isn't
     * theirs, or was turned off meanwhile: the browser then shows it as off.
     * Somebody else's, whose session ran out here without signing out, stops:
     * their notices aren't for whoever uses the browser now.
     */
    static async seen(who: SignedIn, session: DeviceSession, endpoint: string, now = new Date()): Promise<{ id: string } | null> {
        const owner = deviceOwner(who)
        if (!owner) return null
        const device = await prisma.noticeDevice.findFirst({ where: { endpoint }, select: { id: true, userId: true, superAdminId: true, clientAccountId: true } })
        if (!device) return null
        if (!Object.entries(owner).every(([field, id]) => device[field as "userId" | "superAdminId" | "clientAccountId"] === id)) {
            await prisma.noticeDevice.deleteMany({ where: { id: device.id, endpoint } })
            return null
        }
        if (!(await this.offered(who))) return null
        const { count } = await prisma.noticeDevice.updateMany({ where: { ...owner, id: device.id, endpoint }, data: { lastUsedAt: now, sid: session.sid, sessionVersion: session.sessionVersion } })
        return count ? { id: device.id } : null
    }

    static async remove(who: SignedIn, id: string): Promise<boolean> {
        const owner = deviceOwner(who)
        return !!owner && (await prisma.noticeDevice.deleteMany({ where: { ...owner, id } })).count > 0
    }

    /** Signed out of: every browser turned on from that session stops at once. */
    static async signedOut(who: SignedIn, sid: string): Promise<void> {
        const owner = deviceOwner(who)
        if (owner) await prisma.noticeDevice.deleteMany({ where: { ...owner, sid } })
    }

    /** One sent now to one of their devices, so they see it work. */
    static async test(who: SignedIn, id: string, message: Omit<DeviceMessage, "notices" | "read">, send: DeviceSender | null = configuredDeviceSender()): Promise<PushOutcome | "NOT_FOUND"> {
        const owner = deviceOwner(who)
        const device = owner && await this.offered(who) && await prisma.noticeDevice.findFirst({ where: { ...owner, id }, select: { id: true, endpoint: true, p256dh: true, auth: true } })
        if (!device || !send) return "NOT_FOUND"
        const outcome = await send(device, { ...message, notices: [], read: null }, KEEP_TEST_FOR)
        if (outcome === "INVALID_TOKEN") await this.remove(who, id)
        return outcome
    }

    static async choose(who: SignedIn, choices: DeviceChoices): Promise<void> {
        const owner = deviceOwner(who)
        if (!owner || "clientAccountId" in owner) throw new Error("DEVICE_NOTICES_OFF")
        const data = { ...choices, kindsOff: [...choices.kindsOff] } satisfies Prisma.NoticeChoiceUncheckedUpdateInput
        await prisma.noticeChoice.upsert({ where: owner as Prisma.NoticeChoiceWhereUniqueInput, create: { ...owner, ...data }, update: data })
    }
}

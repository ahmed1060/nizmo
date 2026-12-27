import type { Prisma } from "@prisma/client"
import { accountRefusal } from "@/lib/account-refusal"
import { summarizeSubscription } from "@/lib/billing/summary"
import { CLIENT_SESSION, clientPortalOpen } from "@/lib/client-sign-in"
import { companyNameIn } from "@/lib/company-name"
import { DEFAULT_CHOICES, type DeviceChoices } from "@/lib/device-timing"
import { isKept } from "@/lib/session-kept"
import { resolveTimeZone } from "@/lib/timezone"

/**
 * Who a device's notices are for, as they are now: whether they may still get
 * any, in which language and time zone, under what name, and with what they
 * chose (LATER_CHANGES_PLAN.md §7.76). Read when sending, not when the device
 * was turned on, so somebody suspended gets nothing from that moment.
 */

/** Whose session a device was turned on from. */
export type DeviceSession = { sid: string; sessionVersion: number }
type Account = { sessionVersion: number; keptSession: string | null }

/** Whether that session still stands, as the minute's check of it would find (lib/auth.ts). */
export function sessionStands(account: Account, device: DeviceSession): boolean {
    return device.sessionVersion === account.sessionVersion || isKept(account, { sid: device.sid })
}

export type Recipient = Account & {
    id: string
    language: "ar" | "en"
    timeZone: string
    /** Over the text: their company's name in their language, a client's people included, or Nizmo for a Super Admin, who has no company. */
    title: string
    choices: DeviceChoices
    /** Whether any may be sent at all: their account, their company and its switch, and maintenance. */
    open: boolean
}

export type SystemState = { maintenanceMode: boolean; defaultTimezone: string | null }

const languageOf = (kept: string): "ar" | "en" => (kept === "ar" ? "ar" : "en")
const choicesOf = (row: DeviceChoices | null): DeviceChoices => row ?? DEFAULT_CHOICES
const CHOICE = { select: { kindsOff: true, quietOn: true, quietFrom: true, quietTo: true } } as const
const NO_COMPANY = "Nizmo"

export const DEVICE_USER = {
    id: true, language: true, role: true, status: true, sessionVersion: true, keptSession: true,
    noticeChoice: CHOICE,
    checkInPhones: { where: { status: { in: ["ACTIVE", "PENDING"] } }, select: { status: true, platform: true, pushToken: true } },
    company: {
        select: {
            name: true, nameAr: true, timezone: true, deviceNoticesOn: true, isBanned: true, createdAt: true, trialPreset: true, trialExtensionDays: true,
            package: { select: { hasCompanyManagement: true, hasHR: true, hasAttendanceTerminals: true, hasAttendanceMobile: true, hasClientPortal: true } },
            payments: { where: { status: "PAID" }, orderBy: { endDate: "desc" }, take: 1, select: { endDate: true, graceExtensionHours: true } },
        },
    },
} satisfies Prisma.UserSelect
export type DeviceUser = Prisma.UserGetPayload<{ select: typeof DEVICE_USER }>

export function userRecipient(user: DeviceUser, system: SystemState, now: Date): Recipient {
    const subscription = summarizeSubscription(user.company, now)
    const language = languageOf(user.language)
    return {
        id: user.id, sessionVersion: user.sessionVersion, keptSession: user.keptSession,
        language, timeZone: resolveTimeZone(user.company?.timezone, system.defaultTimezone),
        title: user.company ? companyNameIn(language, user.company) : NO_COMPANY,
        choices: choicesOf(user.noticeChoice),
        // A locked company's Admin can still sign in, to renew it, and is
        // told so there; no device of theirs is.
        open: !!user.company?.deviceNoticesOn && subscription?.state !== "LOCKED"
            && accountRefusal({ role: user.role, userStatus: user.status, companyBanned: user.company.isBanned, maintenanceMode: system.maintenanceMode, subscription }) === null,
    }
}

export const DEVICE_SUPER_ADMIN = { id: true, language: true, sessionVersion: true, keptSession: true, noticeChoice: CHOICE } satisfies Prisma.SuperAdminSelect
export type DeviceSuperAdmin = Prisma.SuperAdminGetPayload<{ select: typeof DEVICE_SUPER_ADMIN }>

/** Maintenance doesn't hold a Super Admin, here as anywhere. */
export function superAdminRecipient(admin: DeviceSuperAdmin, system: SystemState): Recipient {
    return {
        id: admin.id, sessionVersion: admin.sessionVersion, keptSession: admin.keptSession,
        language: languageOf(admin.language), timeZone: resolveTimeZone(null, system.defaultTimezone), title: NO_COMPANY,
        choices: choicesOf(admin.noticeChoice), open: true,
    }
}

export const DEVICE_CLIENT = {
    ...CLIENT_SESSION, activatedAt: true,
    company: { select: { ...CLIENT_SESSION.company.select, timezone: true, deviceNoticesOn: true } },
} satisfies Prisma.ClientAccountSelect
export type DeviceClient = Prisma.ClientAccountGetPayload<{ select: typeof DEVICE_CLIENT }>

export function clientRecipient(account: DeviceClient, system: SystemState, now: Date): Recipient {
    const language = account.language === "en" ? "en" : "ar"
    return {
        id: account.id, sessionVersion: account.sessionVersion, keptSession: account.keptSession,
        language, timeZone: resolveTimeZone(account.company.timezone, system.defaultTimezone), title: companyNameIn(language, account.company),
        choices: DEFAULT_CHOICES,
        open: account.company.deviceNoticesOn && account.activatedAt !== null && !system.maintenanceMode && clientPortalOpen(account, now),
    }
}

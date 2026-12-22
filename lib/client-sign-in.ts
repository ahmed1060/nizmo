import type { JWT } from "next-auth/jwt"
import { prisma } from "@/lib/prisma"
import { CLIENT_ACCOUNT_ROLE } from "@/lib/client-session"
import { portalOpen, type PortalCompany } from "@/lib/client-invitation"
import { isKept } from "@/lib/session-kept"

/**
 * Signing in as one of a client's people (CLIENT_PORTAL_PLAN.md §5.3, §12
 * step 7b; PR 332): what's read of their account, what their session holds,
 * and the minute's check that ends it. lib/auth.ts finds the account and
 * checks its password as it does a person's.
 *
 * Where the office's portal isn't open to its client's people, the same rule
 * the invitation's page holds them to decides (portalOpen, PR 324).
 */

/** What authorize() throws where the office's portal isn't open, once the password is right (lib/login-errors.ts says it). */
export const CLIENT_PORTAL_CLOSED = "CLIENT_PORTAL_CLOSED"

/** A client account as its session is checked: who it is, its client and its company, as far as the portal needs. */
export const CLIENT_SESSION = {
    // keptSession: the session its password was last changed from (PR 335).
    id: true, name: true, email: true, language: true, mfaEnabled: true, sessionVersion: true, keptSession: true, companyId: true, clientId: true,
    client: { select: { id: true, name: true, nameAr: true, archivedAt: true } },
    company: {
        select: {
            // nameAr: its emails name the office in the reader's language.
            name: true, nameAr: true, clientMfaRequired: true, createdAt: true, trialPreset: true, trialExtensionDays: true, isBanned: true,
            package: { select: { hasCompanyManagement: true, hasHR: true, hasClientPortal: true } },
            // The furthest-reaching confirmed period, as a person's sign-in reads it.
            payments: { where: { status: "PAID" }, orderBy: { endDate: "desc" }, take: 1, select: { endDate: true, graceExtensionHours: true } },
        },
    },
} as const

/** The same at sign-in, with the password to check. Never read after. */
export const CLIENT_SIGN_IN = { ...CLIENT_SESSION, password: true, mfaSecret: true } as const

type ClientAccountRead = {
    id: string
    name: string
    email: string
    language: string
    mfaEnabled?: boolean
    sessionVersion: number
    keptSession: string | null
    companyId: string
    clientId: string
    client: { id: string; name: string; nameAr?: string | null; archivedAt: Date | null }
    company: PortalCompany & { name: string; nameAr?: string | null; clientMfaRequired?: boolean }
}

/** Whether the office's portal is open to this account's client (§5.3). */
export const clientPortalOpen = (account: ClientAccountRead, now: Date = new Date()) => portalOpen(account.client, account.company, now)

/** The language a client account is in: Arabic or English, which the database holds it to. */
const languageOf = (kept: string) => (kept === "en" ? "en" : "ar")

/**
 * Who authorize() gives next-auth for one of a client's people signed in: a
 * client account, for its client and company. Nothing of a person's: no
 * staff grants or package details.
 */
export function clientAccountUser(account: ClientAccountRead, remember: boolean, mfaConfirmedAt?: number) {
    return {
        id: account.id,
        role: CLIENT_ACCOUNT_ROLE,
        name: account.name,
        email: account.email,
        clientId: account.clientId,
        clientName: account.client.name,
        // For the page's language, as every other name in the area.
        clientNameAr: account.client.nameAr ?? null,
        companyId: account.companyId,
        companyName: account.company.name,
        language: languageOf(account.language),
        sessionVersion: account.sessionVersion,
        remember,
        ...(account.mfaEnabled || account.company.clientMfaRequired ? { mfaEnabled: !!account.mfaEnabled, clientMfaRequired: !!account.company.clientMfaRequired } : {}),
        ...(mfaConfirmedAt ? { clientMfaConfirmedAt: mfaConfirmedAt } : {}),
    }
}

type ClientUser = ReturnType<typeof clientAccountUser>

/** A client account's token, at sign-in: what its session says, and when it was last checked. */
export function clientToken(user: ClientUser): Partial<JWT> {
    return {
        role: CLIENT_ACCOUNT_ROLE,
        clientId: user.clientId,
        clientName: user.clientName,
        clientNameAr: user.clientNameAr,
        companyId: user.companyId,
        companyName: user.companyName,
        language: user.language,
        sessionVersion: user.sessionVersion,
        checkedAt: Date.now(),
        mfaEnabled: user.mfaEnabled,
        clientMfaRequired: user.clientMfaRequired,
        clientMfaConfirmedAt: user.clientMfaConfirmedAt,
    }
}

/**
 * Recheck a client account's session before granting portal access. It
 * doesn't where the account is removed, the office's portal has closed to
 * its client, or its sessions were ended since, but for the one its password
 * was changed from, which is kept at the version that ended the others
 * (lib/session-kept.ts; PR 335), as a person's is. Where it stands, its
 * client's and company's names and the person's language are caught up. A check that can't be made
 * throws, and the caller ends the session, as a person's is.
 */
export async function clientSessionStands(token: JWT, now: Date = new Date()): Promise<boolean> {
    const account = await prisma.clientAccount.findUnique({ where: { id: token.sub as string }, select: CLIENT_SESSION }) as ClientAccountRead | null
    if (!account) return false
    if (!clientPortalOpen(account, now)) return false
    if (account.sessionVersion > Number(token.sessionVersion ?? 0)) {
        if (!isKept(account, token)) return false
        token.sessionVersion = account.sessionVersion
        delete token.clientMfaConfirmedAt
    }
    token.mfaEnabled = !!account.mfaEnabled
    token.clientMfaRequired = !!account.company.clientMfaRequired
    token.language = languageOf(account.language)
    token.clientName = account.client.name
    token.clientNameAr = account.client.nameAr ?? null
    token.companyName = account.company.name
    token.checkedAt = now.getTime()
    return true
}

/** A recovery code belongs to this account and the security state that issued it. */
export function clientRecoveryScope(account: { id: string; sessionVersion: number }): string {
    return `client:${account.id}:${account.sessionVersion}`
}

import { randomBytes, createHash } from 'crypto'
import type { JWT } from 'next-auth/jwt'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AuditLogService } from './audit-log.service'

export const TRUSTED_DEVICE_COOKIE = 'mfa_td'
export const clientTrustedDeviceCookie = (id: string) => `${TRUSTED_DEVICE_COOKIE}_${hashToken(id).slice(0, 24)}`
const TRUSTED_DEVICE_TTL_DAYS = 30

/** How long after a two-factor code its sign-in may still trust the browser. */
const TRUST_AFTER_CODE_MS = 2 * 60_000

/** Whether a sign-in's code was taken just now, as trusting the browser needs. */
export function codeJustTaken(at: unknown, now = Date.now()): boolean {
    return typeof at === 'number' && at <= now && now - at <= TRUST_AFTER_CODE_MS
}

function hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex')
}

// authorize() gets a raw Cookie header string, not a parsed cookie jar —
// NextAuth v4's credentials provider genuinely doesn't hand one over (only
// query/body/headers/method reach it; confirmed against next-auth's own
// call site, not assumed from its .d.ts). This is a plain a=b; c=d parser
// for that one string, not a general-purpose cookie library.
function readCookie(header: string | null | undefined, name: string): string | undefined {
    if (!header) return undefined
    for (const part of header.split(';')) {
        const idx = part.indexOf('=')
        if (idx === -1) continue
        if (part.slice(0, idx).trim() === name) {
            try { return decodeURIComponent(part.slice(idx + 1).trim()) } catch { return undefined }
        }
    }
    return undefined
}

type Owner = { userId?: string; superAdminId?: string; clientAccountId?: string }

// A light heuristic, not a UA-parsing library — just enough to tell two
// entries in the trusted-devices list apart at a glance ("Chrome on
// Windows" vs "Safari on iPhone"). Wrong or missing on an unusual
// User-Agent is fine; nothing security-relevant reads this field.
export function sniffDeviceLabel(userAgent: string | null): string | undefined {
    if (!userAgent) return undefined
    const browser = /Edg\//.test(userAgent) ? 'Edge'
        : /Chrome\//.test(userAgent) ? 'Chrome'
        : /Firefox\//.test(userAgent) ? 'Firefox'
        : /Safari\//.test(userAgent) ? 'Safari'
        : 'Browser'
    const os = /iPhone|iPad/.test(userAgent) ? 'iOS'
        : /Android/.test(userAgent) ? 'Android'
        : /Mac OS X/.test(userAgent) ? 'macOS'
        : /Windows/.test(userAgent) ? 'Windows'
        : /Linux/.test(userAgent) ? 'Linux'
        : undefined
    return os ? `${browser} on ${os}` : browser
}

/**
 * F-27, Phase 5: lets an MFA-enabled account skip the code prompt on a
 * browser it's already completed the challenge on once. The cookie alone
 * never grants login — authorize() only ever consults this *after* the
 * password already checked out, so stealing just this cookie is useless
 * without the password too.
 */
/**
 * For the write that sets an account's password or turns its two-factor off,
 * under `trustedDevices`: every browser it trusted stops being, with that
 * write or not at all, and is asked for a code again (PR 580).
 */
export const noBrowserTrusted = () => ({ updateMany: { where: { revokedAt: null }, data: { revokedAt: new Date() } } })

export class TrustedDeviceService {
    /** Read-only — called from authorize(), which can't set response
     * cookies itself. Touches lastUsedAt on a hit; the token in the
     * cookie is never persisted anywhere, only its hash. */
    static async isTrusted(cookieHeader: string | null | undefined, owner: Owner): Promise<boolean> {
        const token = readCookie(cookieHeader, owner.clientAccountId ? clientTrustedDeviceCookie(owner.clientAccountId) : TRUSTED_DEVICE_COOKIE)
        if (!token) return false

        const record = await prisma.trustedDevice.findFirst({
            where: {
                tokenHash: hashToken(token),
                revokedAt: null,
                expiresAt: { gt: new Date() },
                userId: owner.userId ?? undefined,
                superAdminId: owner.superAdminId ?? undefined,
                clientAccountId: owner.clientAccountId ?? undefined,
            }
        })
        if (!record) return false

        await prisma.trustedDevice.update({ where: { id: record.id }, data: { lastUsedAt: new Date() } })
        return true
    }

    /**
     * Trusts the browser of a member of staff or a Super Admin whose sign-in
     * took a two-factor code just now, as a client account's does
     * (client-mfa.service.ts). Null, trusting nothing, for any other session:
     * one signed in without a code, or a while ago, or before the account's
     * password changed or its two-factor was turned off. The account is held
     * meanwhile, so either of those lands before this or ends it (PR 581).
     */
    static async trustAfterCode(token: JWT | null, userAgent?: string | null): Promise<string | null> {
        const id = token?.sub
        if (!id || !codeJustTaken(token.mfaConfirmedAt)) return null
        const superAdmin = token.role === 'SUPER_ADMIN'
        return prisma.$transaction(async tx => {
            const [account] = superAdmin
                ? await tx.$queryRaw<{ mfaEnabled: boolean; sessionVersion: number }[]>`SELECT "mfaEnabled", "sessionVersion" FROM "SuperAdmin" WHERE id = ${id} FOR UPDATE`
                : await tx.$queryRaw<{ mfaEnabled: boolean; sessionVersion: number }[]>`SELECT "mfaEnabled", "sessionVersion" FROM "User" WHERE id = ${id} FOR UPDATE`
            if (!account?.mfaEnabled || account.sessionVersion !== token.sessionVersion) return null
            const issued = await TrustedDeviceService.issue(superAdmin ? { superAdminId: id } : { userId: id }, userAgent, tx)
            await AuditLogService.log('TRUST_DEVICE', superAdmin ? 'SUPER_ADMIN' : 'USER', id, {
                tx, userId: superAdmin ? null : id, superAdminId: superAdmin ? id : null, details: { device: sniffDeviceLabel(userAgent ?? null) },
            })
            return issued
        })
    }

    /**
     * Stops trusting one of an account's browsers, or all of them: each is
     * asked for a code again at its next sign-in. The rows stay, marked
     * revoked. Returns those it took off, so an entry in the audit log names
     * them, and none is written where nothing was trusted.
     */
    static async revoke(tx: Prisma.TransactionClient, owner: Owner, id?: string): Promise<{ id: string; label: string | null }[]> {
        // A filter left undefined matches everyone's.
        if (!owner.userId && !owner.superAdminId && !owner.clientAccountId) throw new Error('TRUSTED_DEVICE_OWNER_MISSING')
        return tx.trustedDevice.updateManyAndReturn({
            where: { id, revokedAt: null, userId: owner.userId, superAdminId: owner.superAdminId, clientAccountId: owner.clientAccountId },
            data: { revokedAt: new Date() },
            select: { id: true, label: true },
        })
    }

    /** By the account's own person, one of the staff or a Super Admin, from Security. */
    static async revokeOwn(who: { id: string; role?: string | null }, id?: string): Promise<number> {
        const superAdmin = who.role === 'SUPER_ADMIN'
        const owner = superAdmin ? { superAdminId: who.id } : { userId: who.id }
        return prisma.$transaction(async tx => {
            const revoked = await TrustedDeviceService.revoke(tx, owner, id)
            if (revoked.length > 0) await AuditLogService.log('REMOVE_TRUSTED_DEVICE', superAdmin ? 'SUPER_ADMIN' : 'USER', who.id, {
                tx, userId: superAdmin ? null : who.id, superAdminId: superAdmin ? who.id : null, details: { devices: revoked.map(device => device.label) },
            })
            return revoked.length
        })
    }

    /** Called from a normal authenticated route, right after a login that
     * actually completed an MFA challenge, when the user checked "remember
     * this device". Returns the raw token — the caller is the one that can
     * actually set the response cookie. */
    static async issue(owner: Owner, userAgent?: string | null, db: Pick<typeof prisma, "trustedDevice"> = prisma): Promise<string> {
        const token = randomBytes(32).toString('base64url')
        const expiresAt = new Date(Date.now() + TRUSTED_DEVICE_TTL_DAYS * 24 * 60 * 60 * 1000)

        await db.trustedDevice.create({
            data: {
                tokenHash: hashToken(token),
                expiresAt,
                label: sniffDeviceLabel(userAgent ?? null),
                userId: owner.userId,
                superAdminId: owner.superAdminId,
                clientAccountId: owner.clientAccountId,
            }
        })

        return token
    }
}

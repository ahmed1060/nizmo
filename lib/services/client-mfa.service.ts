import { getToken, type JWT } from "next-auth/jwt"
import type { NextRequest } from "next/server"
import type { Prisma } from "@prisma/client"
import { CLIENT_SIGN_IN, clientPortalOpen } from "@/lib/client-sign-in"
import { isClientAccount } from "@/lib/client-session"
import { encryptMfaSecret } from "@/lib/mfa-crypto"
import { ownPasswordMatches } from "@/lib/own-password"
import { prisma } from "@/lib/prisma"
import { isKept, keepAfterChange } from "@/lib/session-kept"
import { addClientSecurityNotice, sendClientSecurityNotice } from "./client-security-notice.service"
import { MfaService } from "./mfa.service"
import { codeJustTaken, sniffDeviceLabel, TrustedDeviceService } from "./trusted-device.service"
import { AuditLogService } from "./audit-log.service"
import { seesClient } from "./client-visibility"

type Account = Prisma.ClientAccountGetPayload<{ select: typeof CLIENT_SIGN_IN }>
type Viewer = { id: string; role: string; companyId?: string | null }

export const clientMfaToken = (req: Request) => getToken({ req: req as NextRequest, secret: process.env.NEXTAUTH_SECRET })

async function activeAccount(db: Prisma.TransactionClient, id: string): Promise<Account> {
    const account = await db.clientAccount.findUnique({ where: { id, activatedAt: { not: null } }, select: CLIENT_SIGN_IN })
    if (!account?.password || !clientPortalOpen(account)) throw new Error("CLIENT_PERSON_NOT_FOUND")
    return account
}

function ownsSession(account: Account, token: JWT | null): boolean {
    return !!token && isClientAccount(token) && token.sub === account.id
        && (token.sessionVersion === account.sessionVersion || isKept(account, token))
}

async function holdAccount(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM "ClientAccount" WHERE id = ${id} FOR UPDATE`
    return activeAccount(tx, id)
}

export async function enrollClientMfa(id: string) {
    const account = await activeAccount(prisma, id)
    if (account.mfaEnabled) throw new Error("CLIENT_MFA_ALREADY_ENABLED")
    return MfaService.startEnrollment(account.email)
}

export async function confirmClientMfa(id: string, from: JWT | null, secret: string, code: string, url: string) {
    if (!await MfaService.verifyCode(secret, code)) throw new Error("INVALID_CODE")
    const encrypted = encryptMfaSecret(secret)
    const person = await prisma.$transaction(async tx => {
        const account = await holdAccount(tx, id)
        if (!ownsSession(account, from)) throw new Error("CLIENT_MFA_SESSION_ENDED")
        if (account.mfaEnabled) throw new Error("CLIENT_MFA_ALREADY_ENABLED")
        await tx.clientAccount.update({
            where: { id },
            data: { mfaEnabled: true, mfaSecret: encrypted, sessionVersion: { increment: 1 }, keptSession: keepAfterChange(account, from) },
        })
        await addClientSecurityNotice(tx, id, "enabled")
        await AuditLogService.log("CLIENT_MFA_ENABLED", "VENDOR", account.clientId, { tx, details: ofAccount(account) })
        return account
    })
    sendClientSecurityNotice(person, "enabled", url)
}

/** What an entry says of a client account that did something to its own sign-in: under its client, as its sign-ins are (PR 332). */
const ofAccount = (account: Account) => ({ name: account.client.name, person: account.name, email: account.email, account: account.id })

/** One of a client account's trusted browsers taken off, or all of them, by its own person. How many it took off. */
export async function removeClientTrustedDevices(id: string, device?: string): Promise<number> {
    return prisma.$transaction(async tx => {
        const account = await activeAccount(tx, id)
        const revoked = await TrustedDeviceService.revoke(tx, { clientAccountId: id }, device)
        if (revoked.length > 0) await AuditLogService.log("CLIENT_REMOVE_TRUSTED_DEVICE", "VENDOR", account.clientId, {
            tx, details: { ...ofAccount(account), devices: revoked.map(one => one.label) },
        })
        return revoked.length
    })
}

async function clearMfa(tx: Prisma.TransactionClient, account: Account, from?: JWT | null) {
    await tx.clientAccount.update({
        where: { id: account.id },
        data: { mfaEnabled: false, mfaSecret: null, sessionVersion: { increment: 1 }, keptSession: keepAfterChange(account, from) },
    })
    await TrustedDeviceService.revoke(tx, { clientAccountId: account.id })
    await addClientSecurityNotice(tx, account.id, from ? "disabled" : "reset")
}

export async function disableClientMfa(id: string, from: JWT | null, password: string, url: string) {
    const checked = await activeAccount(prisma, id)
    if (!ownsSession(checked, from)) throw new Error("CLIENT_MFA_SESSION_ENDED")
    if (checked.company.clientMfaRequired) throw new Error("CLIENT_MFA_REQUIRED")
    if (!checked.mfaEnabled) return
    if (!await ownPasswordMatches(id, checked.password!, password)) throw new Error("INVALID_PASSWORD")

    const changed = await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${checked.companyId} FOR SHARE`
        const account = await holdAccount(tx, id)
        if (!ownsSession(account, from)) throw new Error("CLIENT_MFA_SESSION_ENDED")
        if (account.password !== checked.password) throw new Error("INVALID_PASSWORD")
        if (account.company.clientMfaRequired) throw new Error("CLIENT_MFA_REQUIRED")
        if (!account.mfaEnabled) return false
        await clearMfa(tx, account, from)
        await AuditLogService.log("CLIENT_MFA_DISABLED", "VENDOR", account.clientId, { tx, details: ofAccount(account) })
        return true
    })
    if (changed) sendClientSecurityNotice(checked, "disabled", url)
}

export async function resetClientMfa(viewer: Viewer, id: string, url: string) {
    const changed = await prisma.$transaction(async tx => {
        const account = await holdAccount(tx, id)
        const superAdmin = viewer.role === "SUPER_ADMIN"
        if (!superAdmin && viewer.companyId !== account.companyId) throw new Error("CLIENT_PERSON_NOT_FOUND")
        if (!await seesClient(viewer, { clientId: account.clientId, companyId: account.companyId }, tx)) throw new Error("CLIENT_PERSON_NOT_FOUND")
        if (!account.mfaEnabled) return null
        await clearMfa(tx, account)
        await AuditLogService.log("CLIENT_MFA_RESET", "VENDOR", account.clientId, {
            tx, userId: superAdmin ? null : viewer.id, superAdminId: superAdmin ? viewer.id : null,
            details: { person: account.name, email: account.email, account: account.id },
        })
        return account
    })
    if (changed) sendClientSecurityNotice(changed, "reset", url)
}

/** Trust is available only to the session that just passed a second factor. */
export async function trustClientBrowser(id: string, from: JWT | null, agent: string | null) {
    if (!codeJustTaken(from?.clientMfaConfirmedAt)) return null
    return prisma.$transaction(async tx => {
        const account = await holdAccount(tx, id)
        if (!account.mfaEnabled || !ownsSession(account, from) || account.sessionVersion !== from?.sessionVersion) return null
        const issued = await TrustedDeviceService.issue({ clientAccountId: id }, agent, tx)
        await AuditLogService.log("CLIENT_TRUST_DEVICE", "VENDOR", account.clientId, { tx, details: { ...ofAccount(account), device: sniffDeviceLabel(agent) } })
        return issued
    })
}

import { createHash } from "node:crypto"
import { cookies } from "next/headers"
import { decode, encode } from "next-auth/jwt"
import { prisma } from "@/lib/prisma"
import { addClientSecurityNotice, sendClientSecurityNotice } from "@/lib/services/client-security-notice.service"

const RECOGNITION_SECONDS = 365 * 24 * 60 * 60

/** This cookie only suppresses an alert. Session and MFA checks never accept it. */
export async function recognizeClientBrowser(account: Parameters<typeof sendClientSecurityNotice>[0]) {
    const authSecret = process.env.NEXTAUTH_SECRET
    if (!authSecret) throw new Error("NEXTAUTH_SECRET is required")
    const secret = `client-browser-recognition:${authSecret}`
    const name = `portal_seen_${createHash("sha256").update(account.id).digest("hex").slice(0, 24)}`
    const jar = await cookies()
    const marker = jar.get(name)?.value
    if (marker) {
        const seen = await decode({ secret, token: marker }).catch(() => null)
        if (seen?.sub === account.id) return
    }
    const token = await encode({
        secret,
        token: { sub: account.id, role: "CLIENT_BROWSER_MARKER", firstName: "", lastName: "" },
        maxAge: RECOGNITION_SECONDS,
    })
    await addClientSecurityNotice(prisma, account.id, "newBrowser")
    jar.set(name, token, {
        httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax",
        path: "/", maxAge: RECOGNITION_SECONDS,
    })
    sendClientSecurityNotice(account, "newBrowser")
}

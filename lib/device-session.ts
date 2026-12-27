import { getToken } from "next-auth/jwt"
import type { NextRequest } from "next/server"
import type { DeviceSession } from "@/lib/device-recipient"

/** The browser's session, named in its cookie, which a device it turns on stops with (lib/session-kept.ts). */
export async function deviceSession(req: Request): Promise<DeviceSession | null> {
    const token = await getToken({ req: req as NextRequest, secret: process.env.NEXTAUTH_SECRET })
    return typeof token?.sid === "string" && token.sid ? { sid: token.sid, sessionVersion: Number(token.sessionVersion ?? 0) } : null
}

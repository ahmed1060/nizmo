import type { NextResponse } from "next/server"
import { RateLimiter, getClientIp } from "@/lib/api-utils"
import { programFailed, readProgramBody, refuse, underMaintenance } from "@/lib/program-api"
import { TaxServerService, type AuthenticatedTaxServer } from "@/lib/services/tax-server.service"
import { taxServerToken } from "./credentials"

/**
 * The tax server's side of the API (TAX_SERVER_PLAN.md): `/api/tax-server/*`.
 * There is no session: its token says who is calling, and the company comes
 * from the token alone, as for the fingerprint agent.
 */

/** One call for each client, one at a time: generous for that, tight for a loop. */
const PER_MINUTE = 120

const TOO_LARGE = "The request is too large. Send one client at a time."
const readBody = (req: Request) => readProgramBody(req, TOO_LARGE)
const failed = (req: Request, error: unknown, taxServerId: string | null) => programFailed(req, error, "Tax server", { taxServerId })
const MAINTENANCE = () => refuse(503, "MAINTENANCE", "The system is under maintenance. Try again once it is over.")

const REFUSED = {
    UNAUTHENTICATED: [401, "This tax server isn't paired, or has been revoked. Pair it again with a new code."],
    COMPANY_BANNED: [403, "This company's account is suspended."],
    CLIENT_PORTAL_NOT_INCLUDED: [403, "The client portal isn't included in this company's package."],
} as const
export const refusedTaxServer = (why: keyof typeof REFUSED) => refuse(REFUSED[why][0], why, REFUSED[why][1])

/** A route a paired tax server calls with its token. */
export function withTaxServerHandler(handler: (req: Request, server: AuthenticatedTaxServer, body: Record<string, unknown>) => Promise<NextResponse>) {
    return async (req: Request) => {
        let serverId: string | null = null
        try {
            if (await underMaintenance()) return MAINTENANCE()
            const token = taxServerToken(req.headers.get("authorization"))
            if (!token) return refusedTaxServer("UNAUTHENTICATED")
            const server = await TaxServerService.authenticate(token)
            if ("refused" in server) return refusedTaxServer(server.refused)
            serverId = server.id
            const { limited } = await RateLimiter.getLimitData(`tax-server:${server.id}`, PER_MINUTE, 60_000)
            if (limited) return refuse(429, "RATE_LIMITED", "Too many requests from this tax server. Wait a minute and try again.")
            const read = await readBody(req)
            if ("refused" in read) return read.refused
            return await handler(req, server, read.body)
        } catch (error) {
            return failed(req, error, serverId)
        }
    }
}

/** Pairing: the one route with no token yet. Limited by address, since a code is short. */
export function withTaxServerEnrolment(handler: (req: Request, body: Record<string, unknown>) => Promise<NextResponse>) {
    return async (req: Request) => {
        try {
            if (await underMaintenance()) return MAINTENANCE()
            const { limited } = await RateLimiter.getLimitData(`tax-server-enrol:${getClientIp(req.headers)}`, 10, 15 * 60_000)
            if (limited) return refuse(429, "RATE_LIMITED", "Too many pairing attempts from this address. Wait fifteen minutes and try again.")
            const read = await readBody(req)
            if ("refused" in read) return read.refused
            return await handler(req, read.body)
        } catch (error) {
            return failed(req, error, null)
        }
    }
}

import type { NextResponse } from "next/server"
import { RateLimiter, getClientIp } from "@/lib/api-utils"
import { programFailed, readProgramBody, refuse, underMaintenance } from "@/lib/program-api"
import { AttendanceAgentService, type AuthenticatedAgent } from "@/lib/services/attendance-agent.service"
import { bearerToken } from "./agent-credentials"

/**
 * The agent's side of the API (ATTENDANCE_PLAN.md §17): `/api/agent/*`.
 * There is no session here — an agent is a program on an office PC — so
 * this stands in for withStandardHandler: the token, not a cookie, says who
 * is calling, and the company comes from the token alone.
 * How it reads and answers is every program's (lib/program-api.ts).
 */

/** Generous for a well-behaved agent (one batch or heartbeat every few seconds), tight for a loop. */
const PER_MINUTE = 120

const TOO_LARGE = "The request is too large. Send fewer punches at once."
const readBody = (req: Request) => readProgramBody(req, TOO_LARGE)
const failed = (req: Request, error: unknown, agentId: string | null) => programFailed(req, error, "Agent", { agentId })

// The agent keeps its punches and tries again next round, as it does for any 5xx.
const MAINTENANCE = () => refuse(503, "MAINTENANCE", "The system is under maintenance. The agent keeps its punches and sends them once it is over.")

const REFUSED = {
    UNAUTHENTICATED: [401, "This agent isn't enrolled, or has been revoked. Enrol it again with a new code."],
    COMPANY_BANNED: [403, "This company's account is suspended."],
    TERMINALS_NOT_INCLUDED: [403, "Attendance terminals aren't included in this company's package."],
} as const

/**
 * An enrolled agent's request turned away, said in the log: it tries the
 * same one again each round, and on 31 December 2026 an office's scans
 * stopped for two days with nothing here to show it (§17.15, PR 686). The
 * code, and which fields were wrong; never what was in them. A fault of
 * ours is logged by `failed` already.
 */
async function said(req: Request, agentId: string, res: NextResponse): Promise<NextResponse> {
    if (res.status < 400 || res.status >= 500) return res
    const body = await res.clone().json().catch(() => null) as { code?: string; details?: { path?: unknown[]; code?: string }[] } | null
    const fields = (body?.details ?? []).map(d => `${(d.path ?? []).join(".")} ${d.code ?? ""}`.trim()).join("; ")
    console.warn(`[AGENT] ${new URL(req.url).pathname} from agent ${agentId} refused: ${res.status} ${body?.code ?? ""}${fields ? ` (${fields})` : ""}`)
    return res
}

/** A route an enrolled agent calls with its token. */
export function withAgentHandler(handler: (req: Request, agent: AuthenticatedAgent, body: Record<string, unknown>) => Promise<NextResponse>) {
    return async (req: Request) => {
        let agentId: string | null = null
        try {
            if (await underMaintenance()) return MAINTENANCE()
            const token = bearerToken(req.headers.get("authorization"))
            if (!token) return refuse(401, "UNAUTHENTICATED", REFUSED.UNAUTHENTICATED[1])
            const agent = await AttendanceAgentService.authenticate(token)
            if ("refused" in agent) return refuse(REFUSED[agent.refused][0], agent.refused, REFUSED[agent.refused][1])
            agentId = agent.id
            const { limited } = await RateLimiter.getLimitData(`agent:${agent.id}`, PER_MINUTE, 60_000)
            if (limited) return await said(req, agent.id, refuse(429, "RATE_LIMITED", "Too many requests from this agent. Wait a minute and try again."))
            const read = await readBody(req)
            if ("refused" in read) return await said(req, agent.id, read.refused)
            return await said(req, agent.id, await handler(req, agent, read.body))
        } catch (error) {
            const res = await failed(req, error, agentId)
            return agentId ? await said(req, agentId, res) : res
        }
    }
}

/** Enrolment: the one agent route with no token yet. Limited by address, since a code is short. */
export function withEnrolmentHandler(handler: (req: Request, body: Record<string, unknown>) => Promise<NextResponse>) {
    return async (req: Request) => {
        try {
            if (await underMaintenance()) return MAINTENANCE()
            const { limited } = await RateLimiter.getLimitData(`agent-enrol:${getClientIp(req.headers)}`, 10, 15 * 60_000)
            if (limited) return refuse(429, "RATE_LIMITED", "Too many enrolment attempts from this address. Wait fifteen minutes and try again.")
            const read = await readBody(req)
            if ("refused" in read) return read.refused
            return await handler(req, read.body)
        } catch (error) {
            return failed(req, error, null)
        }
    }
}

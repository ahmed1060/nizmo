import type { PortalError } from "./sections"
import type { ClientRead } from "./portal"

/**
 * Nizmo's side of the conversation, /api/tax-server/*
 * (TAX_SERVER_BUILD_PLAN.md, Task 9). Every failure has a stable `code`.
 */

export class ApiError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) { super(message) }
    /** The connection, Nizmo, or a limit: worth trying again. */
    get retryLater() { return this.status === 0 || this.status === 429 || this.status >= 500 }
    /** Nothing more can be sent until somebody changes something. */
    get final() { return this.status === 401 || this.status === 403 || ["TAX_SERVER_REVOKED", "TAX_FROM_BOOKMARK", "TAX_DAY_AHEAD"].includes(this.code) }
}

export type Paired = { token: string; name: string; company: string }
export type ClientReply = { matched: boolean; sections: Partial<Record<keyof ClientRead["sections"], "saved" | "refused" | "kept">> }
export type Failed = { taxNumber: string; name: string; error: PortalError }
/** As many failed clients as go in one request: few enough for Nizmo to save them in one go. */
const MOST_FAILED = 500

/**
 * Where Nizmo is, as it was typed. Only over HTTPS, as the token goes with
 * every request; this computer's own address is for tests.
 */
export function serverOf(typed: string): string | null {
    let url: URL
    try { url = new URL(typed.includes("://") ? typed : `https://${typed}`) } catch { return null }
    const here = ["127.0.0.1", "localhost"].includes(url.hostname)
    return !url.username && (url.protocol === "https:" || (here && url.protocol === "http:")) ? url.origin : null
}

export class NizmoApi {
    /** `waits`: how long before each time a request is tried again. */
    constructor(private readonly server: string, private readonly token: string | null = null, private readonly waits: number[] = [10_000, 60_000], private readonly timeoutMs = 90_000) {}

    private async once<T>(path: string, body: unknown): Promise<T> {
        let res: Response
        try {
            res = await fetch(`${this.server}${path}`, {
                method: "POST", redirect: "error", signal: AbortSignal.timeout(this.timeoutMs), body: JSON.stringify(body),
                headers: { "Content-Type": "application/json", ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
            })
        } catch {
            throw new ApiError(0, "NETWORK", `Nizmo didn't answer at ${this.server}. Check this computer's internet connection.`)
        }
        const json = await res.json().catch(() => null) as { success?: boolean; data?: T; code?: string; error?: string } | null
        if (!res.ok || !json?.success) throw new ApiError(res.status, json?.code ?? `HTTP_${res.status}`, json?.error ?? `Nizmo answered ${res.status}.`)
        return json.data as T
    }

    /** Sent up to three times: Nizmo takes the same request again without changing anything. */
    private async send<T>(path: string, body: unknown): Promise<T> {
        for (let attempt = 0; ; attempt++) {
            try {
                return await this.once<T>(path, body)
            } catch (e) {
                if (!(e instanceof ApiError) || !e.retryLater || attempt >= this.waits.length) throw e
                await new Promise(resolve => setTimeout(resolve, this.waits[attempt]))
            }
        }
    }

    /** Once only: a code is used up by the first that arrives. */
    enrol(code: string, about: { hostname: string; version: string }) { return this.once<Paired>("/api/tax-server/enrol", { code, ...about }) }
    /** A client, or the part of it in `sections`: Nizmo leaves the others as they were. */
    client(runId: string, readOn: string, read: Omit<ClientRead, "sections"> & { sections: Partial<ClientRead["sections"]> }) { return this.send<ClientReply>("/api/tax-server/clients", { runId, readOn, ...read }) }
    /** The run's end, once every client that failed is named: `more` says others follow, so the run isn't over yet. */
    async end(runId: string, failed: Failed[]) {
        let at = 0
        for (; failed.length - at > MOST_FAILED; at += MOST_FAILED) await this.send("/api/tax-server/runs", { runId, failed: failed.slice(at, at + MOST_FAILED), more: true })
        return this.send<{ unfinished: number; notMatched: number }>("/api/tax-server/runs", { runId, failed: failed.slice(at) })
    }
}

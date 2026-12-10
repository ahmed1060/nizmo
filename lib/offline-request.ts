export const OFFLINE_WRITE_EVENT = "nizmo:offline-write"

export type OfflineWrite = "not-sent" | "unconfirmed"

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"])
const QUIET_WRITES = new Set([
    "/api/user/activity", "/api/user/theme", "/api/user/language", "/api/portal/language", "/api/auth/session",
])

function appWrite(input: RequestInfo | URL, init: RequestInit | undefined, origin: string) {
    const request = typeof input === "object" && "method" in input ? input : undefined
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase()
    if (READ_METHODS.has(method)) return null

    let url: URL
    try {
        url = new URL(request?.url ?? String(input), origin)
    } catch {
        // Let the original fetch report an invalid URL.
        return null
    }
    if (url.origin !== origin || !url.pathname.startsWith("/api/")) return null
    const keepalive = init?.keepalive ?? request?.keepalive
    return {
        signal: init?.signal === undefined ? request?.signal : init.signal,
        quiet: QUIET_WRITES.has(url.pathname) || (url.pathname === "/api/records/uploads" && method === "DELETE" && keepalive),
    }
}

/** Writes are sent once at most. A failed response cannot establish whether the write took effect. */
export function guardConnection(send: typeof fetch, {
    origin, online, report,
}: {
    origin: string
    online: () => boolean
    report: (failure: OfflineWrite) => void
}): typeof fetch {
    return async (input, init) => {
        const write = appWrite(input, init, origin)
        if (!write) return send(input, init)

        write.signal?.throwIfAborted()
        if (!online()) {
            if (!write.quiet) report("not-sent")
            throw new TypeError("No connection")
        }

        try {
            return await send(input, init)
        } catch (error) {
            if (!write.quiet && !write.signal?.aborted && (error as Error | null)?.name !== "AbortError"
                && (!online() || error instanceof TypeError)) {
                report("unconfirmed")
            }
            throw error
        }
    }
}

import * as Sentry from "@sentry/nextjs"

/**
 * What a network address is, for the signs of a fake location
 * (LATER_CHANGES_PLAN.md §7.83): a VPN's, or an ordinary connection's.
 *
 * Only an outside service can say: proxycheck.io, which the owner picked. It's
 * given the address, and nothing else of whoever sent it. With no
 * PROXYCHECK_API_KEY no address is sent to anyone, and the sign reads as no data.
 */

export type NetworkFacts = {
    vpn: boolean
    /** Who runs the network, such as an internet provider. */
    provider: string | null
    /** Two letters, such as EG. */
    country: string | null
    /** The VPN's own name, where the service knows it. */
    service: string | null
}

/** Asks the service; gives up when told to. Throws when it can't say. */
export type NetworkLookup = (ip: string, signal: AbortSignal) => Promise<NetworkFacts>

const SERVICE = "https://proxycheck.io/v3/"

/** A word of the service's answer; it writes Unknown, or null, where it has none. */
const said = (value: unknown) => typeof value === "string" && value.trim() && value.trim().toLowerCase() !== "unknown" ? value.trim() : null

/** What the log says of an answer that wasn't one: by its name alone, as its message isn't written down. */
const refused = (name: string) => Object.assign(new Error(name), { name })

/**
 * proxycheck.io with this key, or null without one. Its address carries both
 * the key and the address asked about, so neither may reach a log: nothing is
 * thrown with it, and the error tracker, which otherwise notes the address of
 * every request the server makes, is told not to note this one.
 */
export function proxycheck(key = process.env.PROXYCHECK_API_KEY): NetworkLookup | null {
    const ours = key?.trim()
    if (!ours) return null
    return async (ip, signal) => {
        // tag=0: the service keeps no record of it in the account's own log.
        const query = new URLSearchParams({ key: ours, tag: "0" })
        const res = await Sentry.suppressTracing(() => fetch(`${SERVICE}${ip}?${query}`, { signal, cache: "no-store", redirect: "error" }))
        // Refused, as when it's over the day's limit (429).
        if (!res.ok) throw refused(`PROXYCHECK_${res.status}`)
        const body: Record<string, any> = await res.json()
        // Under the address, as the service writes it: an IPv6 one can come back written otherwise.
        const found = Object.values(body ?? {}).find(value => typeof value?.detections?.vpn === "boolean")
        if (!found) throw refused("PROXYCHECK_NO_ANSWER")
        const country = said(found.location?.country_code)
        return {
            vpn: found.detections.vpn,
            provider: said(found.network?.provider),
            country: country && /^[A-Z]{2}$/.test(country) ? country : null,
            service: found.detections.vpn ? said(found.operator?.name) : null,
        }
    }
}

/** How long the service has to answer. Nobody waits for it: the location is saved, and its sender answered. */
export const LOOKUP_WAIT_MS = 5_000

/** What was found; null when there was nobody to ask or nothing to ask of, and `failed` when they didn't say. */
export type NetworkFound = NetworkFacts | { failed: true } | null

export async function networkOf(ip: string | null, lookup: NetworkLookup | null = proxycheck(), waitMs = LOOKUP_WAIT_MS): Promise<NetworkFound> {
    if (!ip || !lookup) return null
    const stop = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            lookup(ip, stop.signal),
            // Raced as well as told to stop, for a service that doesn't listen.
            new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("NETWORK_LOOKUP_TIMEOUT")), waitMs) }),
        ])
    } catch (error) {
        // Without the address, which isn't the log's to keep.
        console.error("Network lookup failed", error instanceof Error ? error.name : "")
        return { failed: true }
    } finally {
        clearTimeout(timer)
        stop.abort()
    }
}

/**
 * What a network address is, for the signs of a fake location
 * (LATER_CHANGES_PLAN.md §7.83): a VPN's, or an ordinary connection's.
 *
 * Only an outside service can say, and none is chosen: NETWORK_LOOKUP is null,
 * so no address is sent to anyone, and the sign reads as no data. The service
 * the owner picks goes here as a function that is given the address, and
 * nothing else of whoever sent it.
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

export const NETWORK_LOOKUP: NetworkLookup | null = null

/** How long the service has to answer. Nobody waits for it: the location is saved, and its sender answered. */
export const LOOKUP_WAIT_MS = 5_000

/** What was found; null when there was nobody to ask or nothing to ask of, and `failed` when they didn't say. */
export type NetworkFound = NetworkFacts | { failed: true } | null

export async function networkOf(ip: string | null, lookup: NetworkLookup | null = NETWORK_LOOKUP, waitMs = LOOKUP_WAIT_MS): Promise<NetworkFound> {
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

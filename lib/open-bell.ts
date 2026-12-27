/**
 * The address that opens a page with the bell's panel open, for a device's
 * notification about several things, or one with no page of its own
 * (LATER_CHANGES_PLAN.md §7.76). The bell takes it out of the address as it
 * opens, so going back or refreshing doesn't open it again.
 */
const PARAM = "notices"

export const openBell = (page: string) => `${page}?${PARAM}=open`

/** The address without it, when it asked for the bell; null when it didn't. */
export function bellAskedFor(address: string): string | null {
    const url = new URL(address)
    if (url.searchParams.get(PARAM) !== "open") return null
    url.searchParams.delete(PARAM)
    return url.pathname + url.search + url.hash
}

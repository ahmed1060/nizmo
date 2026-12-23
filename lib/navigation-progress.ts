/**
 * When a click starts a move to another page of this app — the cue for the
 * progress bar at the top (components/NavigationProgress.tsx). Kept apart from
 * the component so the rules can be tested without a browser.
 */

export type ClickLike = {
    button: number
    metaKey: boolean
    ctrlKey: boolean
    shiftKey: boolean
    altKey: boolean
    defaultPrevented: boolean
}

export type AnchorLike = {
    href: string
    target: string
    hasAttribute: (name: string) => boolean
}

/** A plain left click on a link to another page of this site, opened here. */
export function startsNavigation(event: ClickLike, anchor: AnchorLike, here: string): boolean {
    if (event.defaultPrevented || event.button !== 0) return false
    // A new tab or window: this page isn't going anywhere.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
    if (anchor.target && anchor.target !== "_self") return false
    if (anchor.hasAttribute("download")) return false
    let to: URL, from: URL
    try {
        to = new URL(anchor.href, here)
        from = new URL(here)
    } catch {
        return false
    }
    if (to.origin !== from.origin) return false
    // The same page, or only another place on it: nothing will load.
    return to.pathname !== from.pathname || to.search !== from.search
}

export type PlaceLike = { pathname: string; search: string }

/**
 * Whether a step back or forward through history goes to another page of the
 * app, rather than only to another place on this one (a #fragment, as the
 * skip link leaves): only then does a page load, and the bar finish. Started
 * for a fragment, it ran until it gave up (review on #45).
 */
export function historyLeavesPage(shown: PlaceLike, now: PlaceLike): boolean {
    return shown.pathname !== now.pathname || new URLSearchParams(shown.search).toString() !== new URLSearchParams(now.search).toString()
}

/** Never taken as still on its way past this: a navigation that fails or is abandoned ends here. */
export const GIVE_UP_MS = 15000

let leaving: { from: string; at: number } | null = null
const placeOf = (place: PlaceLike) => `${place.pathname}${place.search}`

/** A navigation started from this page: a link pressed, or a button that goes to another page. */
export function startsLeaving(from: PlaceLike, now = Date.now()): void {
    leaving = { from: placeOf(from), at: now }
}

/** The page shown has changed: a navigation that got anywhere is over, so coming back to where it started isn't leaving again. */
export function arrivedAt(here: PlaceLike): void {
    if (leaving && leaving.from !== placeOf(here)) leaving = null
}

/**
 * How long a navigation that started from this page may still be on its way,
 * in milliseconds: 0 when none is. The page's address mustn't be written
 * meanwhile (components/filters/useAddressState.ts): Next drops a navigation
 * on its way when the address changes, and the link pressed would do nothing.
 */
export function leavingFor(here: PlaceLike, now = Date.now()): number {
    return leaving?.from === placeOf(here) ? Math.max(0, leaving.at + GIVE_UP_MS - now) : 0
}

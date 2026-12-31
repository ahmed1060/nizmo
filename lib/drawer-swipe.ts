/**
 * The side bar's swipe on a phone (DESIGN.md §5.1; UI_PLAN.md §4.8), as sums
 * with no page in them; components/useSidebarSwipe.ts moves the side bar.
 * Distances are in pixels, from the edge the side bar comes from.
 */

/** The outermost pixels, left to the phone's or the browser's own back swipe. */
export const EDGE_KEPT = 12

/** How far a finger goes before it's a swipe, and which way. */
const DECIDED = 8

/** How long a finger rests before a phone has it pick text. */
export const HELD_MS = 500

/** Whether a touch this far from the edge may open the side bar: anywhere in the screen's first third, past what's kept. */
export function opensFrom(fromEdge: number, screenWidth: number, kept: number): boolean {
    return fromEdge >= kept && fromEdge <= screenWidth / 3
}

/** Which way a finger is going: sideways, up or down the page, or not known yet. */
export function wayOf(x: number, y: number): 'sideways' | 'page' | null {
    if (Math.max(Math.abs(x), Math.abs(y)) < DECIDED) return null
    return Math.abs(x) > Math.abs(y) ? 'sideways' : 'page'
}

/** How much of the side bar shows, 0 to 1, with the finger this far along. */
export function shownAt(from: number, along: number, width: number): number {
    return width > 0 ? Math.min(1, Math.max(0, from + along / width)) : from
}

export type Sample = { along: number; at: number }

/** The finger's speed as it lets go, in pixels a millisecond, opening above 0: over its last tenth of a second, so a finger that stopped first has none. */
export function speedOf(samples: Sample[], now: number): number {
    const recent = samples.filter(s => now - s.at <= 100)
    const first = recent[0], last = recent[recent.length - 1]
    return recent.length > 1 && last.at > first.at ? (last.along - first.along) / (last.at - first.at) : 0
}

/** Whether the side bar ends open once let go: past 40% of its width from where it was, or on a quick swipe. */
export function endsOpen(wasOpen: boolean, shown: number, speed: number): boolean {
    if (Math.abs(speed) > 0.5) return speed > 0
    return shown > (wasOpen ? 0.6 : 0.4)
}

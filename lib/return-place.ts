/**
 * The way back to a list as it was left. A page's back link names the list it
 * belongs to ("Tasks", /dashboard/tasks); where the page was opened from that
 * list, the link goes to the list's page, search and filters at the time,
 * and otherwise to the list as it opens.
 *
 * Kept for the tab: for each page, the address it was opened from. Only the
 * query is ever taken from it, after the back link's own path, so it can lead
 * nowhere but to that list.
 */

/** Each page's path, and the address it was opened from. */
export type Origins = Readonly<Record<string, string>>

const KEPT = 50
/** What an address says once, on the way in: opened again by coming back, it would say it twice. The company in view is the top bar's. */
const NOT_KEPT = ['company', 'companyId', 'highlight', 'record', 'edit']

const parsed = (address: string) => new URL(address, 'http://here')
const pathOf = (address: string) => parsed(address).pathname
/** The part of the dashboard a page is in: "tasks" for a task's page and its list. */
const sectionOf = (path: string) => path.split('/')[2] ?? ''

/** The addresses a page was reached through, the nearest first: the last is its list, or a page of another section. */
function wayTo(origins: Origins, path: string): string[] {
    const way: string[] = []
    const seen = new Set([path])
    let at = path
    while (origins[at] !== undefined) {
        const from = origins[at]
        const next = pathOf(from)
        if (seen.has(next)) break
        way.push(from)
        if (sectionOf(next) !== sectionOf(path)) break
        seen.add(next)
        at = next
    }
    return way
}

/** What's kept once a link or a button went from one address to another. */
export function opened(origins: Origins, from: string, to: string): Origins {
    const [a, b] = [pathOf(from), pathOf(to)]
    // The same page, or up to the one it's under.
    if (a === b || a.startsWith(`${b}/`)) return origins
    // Back to a page it was reached through, as from a task's nested one: that page keeps its own way back.
    if (sectionOf(a) === sectionOf(b) && wayTo(origins, a).some(address => pathOf(address) === b)) return origins
    const others = Object.entries(origins).filter(([path]) => path !== b)
    return Object.fromEntries([...others.slice(-(KEPT - 1)), [b, from]])
}

/**
 * Where a back link to `href` goes from the address `here`: that list as it
 * was left, or `href` itself. Not for another company's view of the list, nor
 * for another of its tabs than the one the link names.
 */
export function returnTo(origins: Origins, here: string, href: string): string {
    const list = parsed(href)
    const from = wayTo(origins, pathOf(here)).find(address => pathOf(address) === list.pathname)
    if (!from) return href
    const left = parsed(from).searchParams
    for (const [key, value] of list.searchParams) {
        // The only tab someone has is shown without being named.
        if (left.has(key) && left.get(key) !== value) return href
        left.set(key, value)
    }
    const [was, now] = [left.get('company'), parsed(here).searchParams.get('company')]
    if (was && now && was !== now) return href
    for (const key of NOT_KEPT) left.delete(key)
    const query = left.toString()
    return query ? `${list.pathname}?${query}` : list.pathname
}

const STORED = 'nizmo:opened-from'
const listeners = new Set<() => void>()

function stored(): Origins {
    try {
        const kept: unknown = JSON.parse(window.sessionStorage.getItem(STORED) ?? '{}')
        if (!kept || typeof kept !== 'object') return {}
        return Object.fromEntries(Object.entries(kept).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].startsWith('/')))
    } catch {
        // No storage, as in a private window that refuses it: back links go to their lists as they open.
        return {}
    }
}

function store(origins: Origins): void {
    try {
        window.sessionStorage.setItem(STORED, JSON.stringify(origins))
    } catch { /* as above */ }
}

/** The page shown has changed, by a link or a button (`from` where it was), or by the browser's Back or Forward. */
export function pageShown(to: string, from: string | null): void {
    if (from) store(opened(stored(), from, to))
    listeners.forEach(tell => tell())
}

/** The app opened afresh, by an address typed or a link from outside: nothing was opened from a list yet. Not on a reload. */
export function forgetOrigins(): void {
    store({})
    listeners.forEach(tell => tell())
}

/** Told when the page shown changes, for a back link already drawn. */
export function onPageShown(tell: () => void): () => void {
    listeners.add(tell)
    return () => { listeners.delete(tell) }
}

/** Where to go back to `href` from the page shown now: for a button that returns to the list once its work is done. */
export function returnPlace(href: string): string {
    return returnTo(stored(), `${window.location.pathname}${window.location.search}`, href)
}

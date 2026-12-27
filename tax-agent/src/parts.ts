import { PROGRAM_BODY_LIMIT } from "../../lib/program-limits"
import type { Sections } from "./sections"

/**
 * How much goes in one request. Many clients do; one with more than that by
 * itself goes in parts, as Nizmo saves the sections it's sent and leaves the
 * others as they were.
 */

/** The most Nizmo takes of one section (lib/tax-server/received.ts). */
export const MOST_ITEMS = 2_000
/** The most clients it takes in one request. */
export const MOST_CLIENTS = 500
/** Left for what goes with the sections: the run, the day, and the client's number and name. */
export const ROOM = PROGRAM_BODY_LIMIT - 64 * 1024

export const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

/** As many of the newest lines as fit in one request: Nizmo keeps the older ones it has. */
function newest<T extends { date: string | null }>(items: T[]): T[] {
    let left = ROOM - bytes({ ok: true, items: [] })
    const sorted = [...items].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")).slice(0, MOST_ITEMS)
    const end = sorted.findIndex(item => (left -= bytes(item) + 1) < 0)
    return end < 0 ? sorted : sorted.slice(0, end)
}

/** `cut` says what was left out of it, for the log. */
export function inParts(read: Sections): { parts: Partial<Sections>[]; cut: string[] } {
    const cut: string[] = []
    const fits = (section: { ok: true; items: unknown[] }) => section.items.length <= MOST_ITEMS && bytes(section) <= ROOM
    const list = <S extends Sections["letters"] | Sections["alerts"] | Sections["bell"]>(section: S, name: string): S => {
        if (!section.ok || fits(section)) return section
        const items = newest<{ date: string | null }>(section.items)
        cut.push(`only the newest ${items.length} of ${section.items.length} ${name} were sent, which is as many as Nizmo takes at once.`)
        return { ...section, items }
    }
    // Claims are the client's whole list, so part of it would clear the rest.
    const claims: Sections["claims"] = !read.claims.ok || fits(read.claims) ? read.claims : { ok: false, error: "NO_ANSWER" }
    if (claims !== read.claims && read.claims.ok) cut.push(`its ${read.claims.items.length} claims are more than Nizmo takes at once, so none were sent.`)

    const sections: Sections = { claims, letters: list(read.letters, "letters"), alerts: list(read.alerts, "alerts"), bell: list(read.bell, "bell notifications") }
    const parts: Partial<Sections>[] = [{}]
    let used = 0
    for (const [name, section] of Object.entries(sections)) {
        const size = bytes({ [name]: section })
        if (used && used + size > ROOM) { parts.push({}); used = 0 }
        Object.assign(parts[parts.length - 1], { [name]: section })
        used += size
    }
    return { parts, cut }
}

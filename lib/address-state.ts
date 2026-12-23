/**
 * One of a list's choices kept in the page's address (its search, a filter,
 * its page), for a list that loads its own rows (components/filters/
 * useAddressState.ts). Kept apart from the hook so the rules can be tested
 * without a browser.
 */

/** What's picked, those picked whose address hasn't landed yet, and whether the person picked it here. */
export type Held = { value: string; sent: string[]; here: boolean }

/** A value as the address has it: the one a list opens on is left out, so a plain list keeps a plain address. */
export const written = (value: string, initial: string) => (value === initial ? '' : value)

/** What an address asks for: the value a list opens on where it says nothing, or something the list doesn't have. */
export function readFrom(raw: string, initial: string, allowed?: (raw: string) => boolean): string {
    return raw && (!allowed || allowed(raw)) ? raw : initial
}

/** Picked here: shown at once, and the address follows. */
export function pickedHere(held: Held, value: string, initial: string): Held {
    return value === held.value ? held : { value, sent: [...held.sent, written(value, initial)], here: true }
}

/**
 * The address changed. One sent from here, landing: what's picked since
 * stays. Any other, as going back or a link followed: it's what's picked now.
 */
export function landed(held: Held, raw: string, initial: string, allowed?: (raw: string) => boolean): Held {
    const at = held.sent.indexOf(raw)
    if (at < 0) return { value: readFrom(raw, initial, allowed), sent: [], here: false }
    return { ...held, sent: raw === written(held.value, initial) ? [] : held.sent.slice(at + 1) }
}

/** A page number as an address has it: whole, from 1. */
export const isPage = (raw: string) => /^[1-9]\d{0,8}$/.test(raw)

/** The query with one of its values set, or taken out when it's empty; the rest as they are. */
export function withValue(search: string, key: string, value: string): string {
    const params = new URLSearchParams(search)
    if (value) params.set(key, value)
    else params.delete(key)
    const query = params.toString()
    return query ? `?${query}` : ''
}

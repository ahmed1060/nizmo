'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { isPage, landed, pickedHere, readFrom, withValue, written, type Held } from '@/lib/address-state'
import { leavingFor } from '@/lib/navigation-progress'
import { useSearchField } from './useListAddress'

type Next<T> = T | ((was: T) => T)

/**
 * useState, kept in the page's address under `key`: for the search, filters
 * and page of a list that loads its own rows, so coming back to the list, by
 * the browser's Back or a page's back link, finds it as it was left. A list
 * its server page reads from the address uses useListAddress instead.
 *
 * The address is written in place, with nothing asked of the server and no
 * step added to the history. `initial` is what the list opens on and is left
 * out of the address; `allowed` says what else an address may ask for.
 */
export function useAddressState<T extends string>(key: string, initial: T, allowed?: (raw: string) => boolean): [T, (next: Next<T>) => void] {
    const address = useSearchParams()
    // None outside Next's router, as in a test that draws a list alone: what the list opens on.
    const raw = address?.get(key) ?? ''
    const [held, setHeld] = useState<Held>(() => ({ value: readFrom(raw, initial, allowed), sent: [], here: false }))
    useAdjustOnChange([raw], () => setHeld(was => landed(was, raw, initial, allowed)))
    const wanted = written(held.value, initial)
    // On every change of the address too: another may have brought back what this one had before.
    useEffect(() => {
        if (!held.here) return
        let timer: ReturnType<typeof setTimeout> | undefined
        const write = () => {
            const { pathname, search } = window.location
            if ((new URLSearchParams(search).get(key) ?? '') === wanted) return
            // A link already pressed isn't called off by its list's address changing (Next drops the navigation
            // on its way): written later, where that one came to nothing and the list is still here.
            const wait = leavingFor(window.location)
            if (wait > 0) timer = setTimeout(write, wait)
            else window.history.replaceState(null, '', `${pathname}${withValue(search, key, wanted)}`)
        }
        write()
        return () => clearTimeout(timer)
    }, [address, held.here, key, wanted])
    const set = useCallback((next: Next<T>) => {
        setHeld(was => pickedHere(was, typeof next === 'function' ? next(was.value as T) : next, initial))
    }, [initial])
    return [held.value as T, set]
}

/** A list's page, from 1. */
export function useAddressPage(key = 'page'): [number, (next: Next<number>) => void] {
    const [raw, setRaw] = useAddressState<string>(key, '1', isPage)
    const setPage = useCallback((next: Next<number>) => {
        setRaw(was => String(typeof next === 'function' ? next(Number(was)) : next))
    }, [setRaw])
    return [Number(raw), setPage]
}

/** A yes or no, such as "the archived ones". */
export function useAddressFlag(key: string): [boolean, (on: boolean) => void] {
    const [raw, setRaw] = useAddressState<'' | '1'>(key, '', on => on === '1')
    const setOn = useCallback((on: boolean) => setRaw(on ? '1' : ''), [setRaw])
    return [raw === '1', setOn]
}

/**
 * A list's search: `query` is what's typed, `search` what the list is asked
 * for, once typing pauses, from its first page (`setPage`).
 */
export function useAddressSearch(key: string, setPage?: (page: number) => void) {
    const [search, setSearch] = useAddressState<string>(key, '')
    const go = useCallback((changes: Record<string, string>) => {
        setSearch(changes.search)
        setPage?.(1)
    }, [setSearch, setPage])
    const { query, setQuery, clear } = useSearchField(search, go)
    const clearSearch = () => {
        clear()
        setSearch('')
    }
    return { query, setQuery, search, clearSearch }
}

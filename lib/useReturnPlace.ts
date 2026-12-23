import { useSyncExternalStore } from 'react'
import { onPageShown, returnPlace } from './return-place'

/** Where a link back to `href`, a list, goes: the list as it was left (lib/return-place.ts), or `href` until that's known. */
export function useReturnPlace(href: string): string {
    return useSyncExternalStore(onPageShown, () => returnPlace(href), () => href)
}

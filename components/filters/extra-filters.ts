import type { ExtraFilter } from '@/components/locations/usePlaceFilters'
import { WITH_ARCHIVE } from '@/lib/work-archive'
import { TO_DECIDE } from '@/lib/work-lists'

/** A filter's options for what's picked in the others, as a location's follow its client's. */
export function optionsOf(filter: ExtraFilter, picked: Record<string, string>) {
    return typeof filter.options === 'function' ? filter.options(picked) : filter.options
}

/**
 * A list of the whole company's, narrowed by the address's `view` to the
 * viewer's team: a filter that says so and takes them back to everyone's
 * (LATER_CHANGES_PLAN.md §7.74). There only while it's on.
 */
export function teamFilter(view: string | null, label: string, everyone: string, team: string): ExtraFilter[] {
    return view ? [{ key: 'view', label, value: view, options: [{ value: '', label: everyone }, { value: view, label: team }] }] : []
}

/**
 * A list narrowed to what waits for the viewer's own decision, opened from
 * the number on Home that counted it (§7.74): a filter that says so and takes
 * them back to all of it. There only while it's on.
 */
export function toDecideFilter(on: boolean, label: string, all: string, mine: string): ExtraFilter[] {
    return on ? [{ key: TO_DECIDE, label, value: '1', options: [{ value: '', label: all }, { value: '1', label: mine }] }] : []
}

/** The Tasks list with its archive in it, as a number that counted both opened it (§7.74). There only while it's on. */
export function withArchiveFilter(on: boolean, label: string, without: string, both: string): ExtraFilter[] {
    return on ? [{ key: 'archive', label, value: WITH_ARCHIVE, options: [{ value: '', label: without }, { value: WITH_ARCHIVE, label: both }] }] : []
}

/**
 * The filters' values once one is picked. Any that follows it and no longer
 * offers its own pick is cleared, as a location of another client. A hidden
 * one offers none: it's kept until Reset.
 */
export function pickExtra(filters: ExtraFilter[], picked: Record<string, string>, key: string, value: string): Record<string, string> {
    const next = { ...picked, [key]: value }
    for (const f of filters) {
        if (!f.hidden && next[f.key] && !optionsOf(f, next).some(o => o.value === next[f.key])) next[f.key] = ''
    }
    return next
}

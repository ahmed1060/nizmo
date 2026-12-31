import { countingDeadline } from "./deadline-extension"

/**
 * How the Tasks and Obligations lists are ordered (LATER_CHANGES_PLAN.md
 * §7.33, 33c-3; DESIGN.md, the lists' sort): across the whole list, by the
 * server, not the rows of the page shown. Kept apart from both pages so they
 * read the address and order their rows alike.
 */

/** The orders the list's select offers, by their key in the address. */
export const LIST_SORTS = {
    smart_asc: 'list_sort_smart',
    deadline_asc: 'list_sort_deadline_soonest',
    deadline_desc: 'list_sort_deadline_latest',
    createdAt_desc: 'list_sort_newest',
    createdAt_asc: 'list_sort_oldest',
} as const
export type ListSort = keyof typeof LIST_SORTS

/** In progress first, then handed in, then not started, then done with. */
export const ACTIVE_FIRST = ['IN_PROGRESS', 'PENDING_CONFIRMATION', 'PENDING', 'APPROVED', 'AWAITING_RATING', 'REJECTED', 'COMPLETED']

/** The orders a view offers: nothing in the archive (UI_PLAN.md §4.9) is in progress to come first. */
export const sortsIn = (archive: boolean) => (Object.keys(LIST_SORTS) as ListSort[]).filter(key => !archive || key !== 'smart_asc')

/** The order the address asks for, or the first its view offers: In progress first, or in the archive the newest. */
export function listSortOf(sortBy?: string | null, sortOrder?: string | null, archive = false): ListSort {
    const key = `${sortBy || 'smart'}_${sortOrder || 'asc'}`
    if (key in LIST_SORTS && !(archive && key === 'smart_asc')) return key as ListSort
    return archive ? 'createdAt_desc' : 'smart_asc'
}

/** A status's place In progress first; one not in the list comes after them all. */
const place = (status: string) => {
    const at = ACTIVE_FIRST.indexOf(status)
    return at === -1 ? ACTIVE_FIRST.length : at
}

/** Rows as In progress first orders them: by status's place, the latest change first, then by id. */
export function activeFirst<T extends { id: string; status: string; updatedAt: Date | string }>(rows: T[]): T[] {
    const time = (d: Date | string) => new Date(d).getTime()
    return [...rows].sort((a, b) => (place(a.status) - place(b.status)) || (time(b.updatedAt) - time(a.updatedAt)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** The query's own order for the others, the id after, so a page never repeats or misses a row. */
export function orderByOf(sort: Exclude<ListSort, 'smart_asc'>) {
    const [field, direction] = sort.split('_') as ['deadline' | 'createdAt', 'asc' | 'desc']
    return [{ [field]: direction }, { id: 'asc' as const }]
}

/** Rows ordered by their deadline or extension, with ties broken by id. */
export function deadlineFirst<T extends { id: string; deadline: Date; extendedTo?: Date | null }>(rows: T[], direction: 'asc' | 'desc'): T[] {
    const way = direction === 'asc' ? 1 : -1
    return rows.map(row => ({ row, at: countingDeadline(row).getTime() }))
        .sort((a, b) => (a.at - b.at) * way || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0))
        .map(({ row }) => row)
}

/**
 * One page of a list in the order asked for. In progress first can't be said
 * in the query, so it reads each matching row's id, status and last change,
 * orders those, and fetches the page's rows by id, in that order.
 */
export async function pageInOrder<R extends { id: string }>(sort: ListSort, skip: number, take: number, read: {
    keys: () => Promise<{ id: string; status: string; updatedAt: Date }[]>
    byIds: (ids: string[]) => Promise<R[]>
    ordered: (orderBy: ReturnType<typeof orderByOf>) => Promise<R[]>
    /**
     * For a list whose rows may be extended (LATER_CHANGES_PLAN.md §7.34, 34a-1): each matching
     * row's deadline and extension, so the deadline sorts go by the date that counts, the one shown,
     * which the query can't order by (review on PR 477).
     */
    dueKeys?: () => Promise<{ id: string; deadline: Date; extendedTo?: Date | null }[]>
}): Promise<R[]> {
    if ((sort === 'deadline_asc' || sort === 'deadline_desc') && read.dueKeys) {
        const due = deadlineFirst(await read.dueKeys(), sort === 'deadline_asc' ? 'asc' : 'desc')
        return inOrder(due.slice(skip, skip + take).map(k => k.id), read.byIds)
    }
    if (sort !== 'smart_asc') return read.ordered(orderByOf(sort))
    return inOrder(activeFirst(await read.keys()).slice(skip, skip + take).map(k => k.id), read.byIds)
}

/** The rows with these ids, in the order of the ids. */
async function inOrder<R extends { id: string }>(ids: string[], byIds: (ids: string[]) => Promise<R[]>): Promise<R[]> {
    if (ids.length === 0) return []
    const rows = await byIds(ids)
    const at = new Map(ids.map((id, i) => [id, i]))
    return rows.sort((a, b) => (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0))
}

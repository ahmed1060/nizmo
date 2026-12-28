/** A location as the list and its form have it (LocationService's row). */
export type LocationItem = {
    id: string
    name: string
    isHq: boolean
    latitude: number | null
    longitude: number | null
    /** Its own check radius, for whoever may edit locations alone (LATER_CHANGES_PLAN.md §7.22). */
    radiusMeters?: number | null
    archivedAt: string | null
    createdAt: string
    client: { id: string; name: string; nameAr?: string | null } | null
    company: { name: string; nameAr?: string | null }
    /** A task has used it, so it's archived, never deleted (LATER_CHANGES_PLAN.md §7.21). */
    inUse?: boolean
}

export type ClientOption = { id: string; name: string; company?: string; archived?: boolean }

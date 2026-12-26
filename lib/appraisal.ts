export type AppraisalScore = { points: number; count: number; percent: number | null }

export function appraisalScore(points: number, count: number): AppraisalScore {
    return { points, count, percent: count ? Math.round(points * 10 / count) : null }
}

export type AppraisalDetail = {
    overall: AppraisalScore
    tasks: AppraisalScore
    obligations: AppraisalScore
    unrated: number
    /** Unrated work apart, for its own tile's badge (the mockup, §7.38). */
    unratedTasks: number
    unratedObligations: number
    /** Work excluded from rating (§7.57): kept as 0 of 0, out of the score and its count. */
    excluded: number
    /**
     * The latest work, rated (its points out of ten), excluded from rating
     * (`excluded`, 0 of 0, not counted) or not rated yet (null, not counted).
     */
    recent: { id: string; title: string; points: number | null; excluded?: boolean }[]
}

/** Rated and not-yet-rated work in one list, newest first, the five latest. */
export function latestWork(
    rated: { id: string; title: string; points: number; at: Date; excluded?: boolean }[],
    unrated: { id: string; title: string; at: Date }[],
): AppraisalDetail["recent"] {
    return [...rated, ...unrated.map(u => ({ ...u, points: null, excluded: false }))]
        .sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id))
        .slice(0, 5)
        .map(({ id, title, points, excluded }) => ({ id, title, points, ...(excluded && { excluded: true }) }))
}

export function appraisalOrder(a: AppraisalScore, b: AppraisalScore): number {
    return (b.percent ?? -1) - (a.percent ?? -1) || b.count - a.count
}

/** How many rated pieces of work in a period it takes to be ranked in it. */
export const RANKED_FROM = 3

/**
 * Whoever was rated in a period, as the Employees list has them (§7.72):
 * those with a place, by it, then the rest, best first.
 */
export function byPlace<T extends AppraisalScore & { id: string }>(scores: T[], places: ReadonlyMap<string, number>): T[] {
    const place = (score: T) => places.get(score.id) ?? Infinity
    return [...scores].sort((a, b) => {
        const [first, second] = [place(a), place(b)]
        return first === second ? appraisalOrder(a, b) || a.id.localeCompare(b.id) : first - second
    })
}

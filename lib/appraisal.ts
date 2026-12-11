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
    /** The latest work, rated (its points out of ten) or not rated yet (null, not counted). */
    recent: { id: string; title: string; points: number | null }[]
}

/** Rated and not-yet-rated work in one list, newest first, the five latest. */
export function latestWork(
    rated: { id: string; title: string; points: number; at: Date }[],
    unrated: { id: string; title: string; at: Date }[],
): AppraisalDetail["recent"] {
    return [...rated, ...unrated.map(u => ({ ...u, points: null }))]
        .sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id))
        .slice(0, 5)
        .map(({ id, title, points }) => ({ id, title, points }))
}

export type AppraisalProfile = { month: AppraisalDetail; all: AppraisalDetail }

export function appraisalOrder(a: AppraisalScore, b: AppraisalScore): number {
    return (b.percent ?? -1) - (a.percent ?? -1) || b.count - a.count
}

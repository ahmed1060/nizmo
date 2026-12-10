export type AppraisalScore = { points: number; count: number; percent: number | null }

export function appraisalScore(points: number, count: number): AppraisalScore {
    return { points, count, percent: count ? Math.round(points * 10 / count) : null }
}

export type AppraisalDetail = {
    overall: AppraisalScore
    tasks: AppraisalScore
    obligations: AppraisalScore
    unrated: number
    recent: { id: string; title: string; points: number }[]
}

export type AppraisalProfile = { month: AppraisalDetail; all: AppraisalDetail }

export function appraisalOrder(a: AppraisalScore, b: AppraisalScore): number {
    return (b.percent ?? -1) - (a.percent ?? -1) || b.count - a.count
}

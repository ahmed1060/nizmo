import type { TranslationKey } from "./translations"
import { calendarParts } from "./time"
import { can, type Actor } from "./permissions/can"

/**
 * Rating finished work (LATER_CHANGES_PLAN.md §7.6; DESIGN.md §5.5, Rating
 * finished work): once a task or an obligation is done, each person on it is
 * given 1 to 10 points for their part, tags that go with the points, and a
 * note, needed for 4 or fewer. A rating can't be changed once it's sent.
 *
 * The rules alone, for the server to check what's sent and the page to say
 * what it may send. Safe for client files.
 */

/** What went well, offered for 7 points or more. */
export const GOOD_TAGS = ["ON_TIME", "ACCURATE", "CLEAR_NOTES", "GOOD_WITH_CLIENT"] as const
/** What could be better, offered below 7. */
export const BETTER_TAGS = ["LATE", "NEEDED_FIXES", "MISSING_NOTES", "UNCLEAR_TO_CLIENT"] as const
export type RatingTag = typeof GOOD_TAGS[number] | typeof BETTER_TAGS[number]

/** The points from which what went well is asked, not what could be better. */
export const GOOD_FROM = 7
/** The most points that need a note, so they know what to improve. */
export const NOTE_NEEDED_UPTO = 4
/** How long a note may be. */
export const NOTE_MAX = 1000

/** The tags offered for these points. */
export function tagsFor(points: number): readonly RatingTag[] {
    return points >= GOOD_FROM ? GOOD_TAGS : BETTER_TAGS
}

/** Whether these points need a note. */
export function noteNeeded(points: number): boolean {
    return points <= NOTE_NEEDED_UPTO
}

/** The points' word: 1 and 2 Poor, 3 and 4 Fair, 5 and 6 Good, 7 and 8 Very good, 9 and 10 Excellent. */
export function ratingWord(points: number): TranslationKey {
    if (points <= 2) return "rating_word_poor"
    if (points <= 4) return "rating_word_fair"
    if (points <= 6) return "rating_word_good"
    if (points <= 8) return "rating_word_very_good"
    return "rating_word_excellent"
}

/** One person's rating as it's being given on the card, before it's sent. */
export interface RatingDraft {
    points: number | null
    tags: string[]
    note: string
    /** Excluded from rating (§7.57): sent as 0 of 0, whatever was picked before. */
    excluded?: boolean
}

/**
 * The draft once Exclude rating, or Undo exclusion, is pressed: excluded, the
 * points, tags and note picked are let go, so undoing starts the person
 * afresh, not yet rated.
 */
export function toggleExcluded(draft: RatingDraft): RatingDraft {
    return draft.excluded ? { points: null, tags: [], note: "" } : { points: null, tags: [], note: "", excluded: true }
}

/** Whether this person is done on the card: rated, or excluded from rating. */
export function draftDone(draft: RatingDraft): boolean {
    return !!draft.excluded || draft.points !== null
}

/**
 * The draft once these points are picked: the tags picked stay while the
 * points stay on the same side of 7, as the same tags are offered; across it,
 * they go.
 */
export function pickPoints(draft: RatingDraft, points: number): RatingDraft {
    const sameSide = draft.points !== null && (draft.points >= GOOD_FROM) === (points >= GOOD_FROM)
    return { ...draft, points, tags: sameSide ? draft.tags : [] }
}

/** Whether the card may be sent: everyone has points, and each note needed is written, none too long. */
/**
 * Each person's draft, in their order: the one kept for them, or an empty one
 * for someone the card didn't open with, added to the work since (review on
 * PR 457).
 */
export function draftsFor(people: { id: string }[], drafts: Record<string, RatingDraft>): RatingDraft[] {
    return people.map(p => drafts[p.id] ?? { points: null, tags: [], note: '' })
}

export function ratingsReady(drafts: RatingDraft[]): boolean {
    return drafts.length > 0 && drafts.every(d => {
        if (d.excluded) return true
        const note = d.note.trim()
        return d.points !== null && (!noteNeeded(d.points) || note.length > 0) && note.length <= NOTE_MAX
    })
}

/** The refusals the card says in the page's language; others as the server says them. */
export const RATING_REFUSALS: Partial<Record<string, TranslationKey>> = {
    RATING_NOT_AWAITING: "rating_changed",
    RATING_NOTE_NEEDED: "rating_note_needed",
}

/**
 * What the card does with a refusal: the words it says, where it knows the
 * code, and whether the page is drawn again, as it is for a change (409):
 * rated meanwhile by someone else, or moved on.
 */
export function ratingRefused(status: number, body: string): { key: TranslationKey | null; reload: boolean } {
    let code: unknown
    try { code = JSON.parse(body)?.code } catch { /* not JSON */ }
    return { key: (typeof code === "string" && RATING_REFUSALS[code]) || null, reload: status === 409 }
}

/** One person's rating, as it's kept. */
export interface PersonRating {
    userId: string
    points: number
    tags: string[]
    note: string | null
    /** Excluded from rating (§7.57): 0 of 0, no tags, no note, not in their performance. */
    excluded?: boolean
}

/** One rating as its work's page shows it. */
export interface ShownRating extends PersonRating {
    createdAt: string
    /** Who rated, in both languages; none for the Super Admin, or someone deleted since. */
    ratedBy: { firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null } | null
}

/** What a piece of work's page shows of its rating, for this person. */
export interface RatingPage {
    /** They may rate it, and it's awaiting its rating, or completed without one. */
    mayRate: boolean
    /** Completed without a rating, in a company that lets it be. */
    unrated?: boolean
    ownUnrated?: boolean
    ratings: ShownRating[]
}

/** Completed without a rating, and not rated since. */
export function completedUnrated(work: { status: string; completedUnratedAt?: Date | string | null }): boolean {
    return !!work.completedUnratedAt && (work.status === "COMPLETED" || work.status === "ARCHIVED")
}

/**
 * The status people see: work completed without a rating waits for it, unless
 * its company lets work complete without one (UI_PLAN.md §4.9). For one row
 * what lib/completed-work.ts asks a query.
 */
export function shownStatus(work: { status: string; completedUnratedAt?: Date | string | null }, ratingOptional?: boolean | null): string {
    return completedUnrated(work) && !ratingOptional ? "AWAITING_RATING" : work.status
}

export type RatingRefusal = "RATINGS_NOT_EVERYONE" | "RATING_POINTS_INVALID" | "RATING_TAGS_INVALID" | "RATING_NOTE_NEEDED" | "RATING_NOTE_TOO_LONG"

/**
 * The ratings sent for the people on a piece of work, checked: one for each
 * of them, no one else and nobody twice; whole points from 1 to 10; tags that
 * go with the points, each once; and a note where the points need one. The
 * note comes back trimmed, none where nothing's written. One sent with
 * `excluded: true` is excluded from rating (§7.57): kept as 0 of 0, with no
 * tags and no note, whatever else was sent with it.
 */
export function checkRatings(on: string[], sent: unknown): { ok: true; ratings: PersonRating[] } | { ok: false; code: RatingRefusal } {
    if (!Array.isArray(sent) || sent.length !== on.length) return { ok: false, code: "RATINGS_NOT_EVERYONE" }
    const ids = sent.map(r => (r && typeof r === "object" ? (r as { userId?: unknown }).userId : undefined))
    if (new Set(ids).size !== on.length || !ids.every(id => typeof id === "string" && on.includes(id))) return { ok: false, code: "RATINGS_NOT_EVERYONE" }
    const ratings: PersonRating[] = []
    for (const r of sent as Record<string, unknown>[]) {
        if (r.excluded === true) {
            ratings.push({ userId: r.userId as string, points: 0, tags: [], note: null, excluded: true })
            continue
        }
        const points = r.points
        if (typeof points !== "number" || !Number.isInteger(points) || points < 1 || points > 10) return { ok: false, code: "RATING_POINTS_INVALID" }
        const tags = r.tags
        const offered = tagsFor(points) as readonly string[]
        if (!Array.isArray(tags) || new Set(tags).size !== tags.length || !tags.every(tag => offered.includes(tag))) return { ok: false, code: "RATING_TAGS_INVALID" }
        const note = typeof r.note === "string" ? r.note.trim() : ""
        if (note.length > NOTE_MAX) return { ok: false, code: "RATING_NOTE_TOO_LONG" }
        if (noteNeeded(points) && !note) return { ok: false, code: "RATING_NOTE_NEEDED" }
        ratings.push({ userId: r.userId as string, points, tags: tags as string[], note: note || null })
    }
    return { ok: true, ratings }
}

/** A task's status once approved: Awaiting rating with nothing to pay, Approved to be paid first. */
export function statusAfterApproval(nothingToPay: boolean, optional = false): "AWAITING_RATING" | "APPROVED" | "COMPLETED" {
    return nothingToPay ? statusAfterPaid(true, false, optional) : "APPROVED"
}

/**
 * A task's status once paid: Awaiting rating if it's rated work not rated yet;
 * Completed if it was approved before ratings came in, or rated already (paid
 * again after being marked unpaid).
 */
export function statusAfterPaid(ratingDue: boolean, rated: boolean, optional = false): "AWAITING_RATING" | "COMPLETED" {
    return ratingDue && !rated && !optional ? "AWAITING_RATING" : "COMPLETED"
}

/** A task or an obligation decided: approved, waiting for its rating, or completed. */
export const APPROVED_STATUSES = ["APPROVED", "AWAITING_RATING", "COMPLETED"] as const

/** Whether this status is one of them. */
export function isApproved(status: string): boolean {
    return (APPROVED_STATUSES as readonly string[]).includes(status)
}

/**
 * Whether a task or an obligation in this status holds its points by the old
 * way, its points typed when it was made: approved or completed, and approved
 * before ratings came in. Rated work's points come from its ratings alone.
 */
export function holdsTypedPoints(status: string, ratingDue: boolean): boolean {
    return !ratingDue && (status === "APPROVED" || status === "COMPLETED")
}

/**
 * What someone sees of one rating: everything, if they may rate the work;
 * their own, with the tags and the note as the company shows them; nobody
 * else's.
 */
export function ratingShown<R extends PersonRating>(rating: R, viewer: { viewerId: string; mayRate: boolean; detailsShown: boolean }): R | null {
    if (viewer.mayRate) return rating
    if (rating.userId !== viewer.viewerId) return null
    return viewer.detailsShown ? rating : { ...rating, tags: [], note: null }
}

/**
 * Someone's ratings in a month, by the company's day: the points they add up
 * to, how many, and the most recent first.
 */
export function monthOfRatings<R extends { points: number; createdAt: Date }>(ratings: R[], year: number, month: number, timeZone: string): { points: number; count: number; recent: R[] } {
    const inMonth = ratings.filter(r => {
        const at = calendarParts(r.createdAt, timeZone)
        return at.year === year && at.month === month
    }).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    return { points: inMonth.reduce((sum, r) => sum + r.points, 0), count: inMonth.length, recent: inMonth }
}

/**
 * Whether someone may rate this piece of work: they hold Rate tasks, or Rate
 * obligations, for each person on it, the team's or the whole company's, and
 * aren't on it themselves. Nobody on it is nobody to rate.
 */
export function mayRate(actor: Actor, permission: "tasks.rate" | "obligations.rate", work: { companyId: string | null; assignees: { id: string; teamLeaderId: string | null }[] }): boolean {
    if (work.assignees.length === 0) return false
    if (actor.id && work.assignees.some(a => a.id === actor.id)) return false
    return work.assignees.every(a => can(actor, permission, { companyId: work.companyId, userId: a.id, teamLeaderId: a.teamLeaderId }))
}

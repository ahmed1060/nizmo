'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ProhibitIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button, Card, Field, PageNote, StatusBadge, TextArea } from '@/components/ui'
import SafeDate from '@/components/SafeDate'
import { fill } from '@/components/attendance-calendar/fill'
import { apiErrorText } from '@/lib/api-error-text'
import { nameIn, personName, type PersonNames } from '@/lib/names'
import { countOf } from '@/lib/plural'
import { NOTE_MAX, draftDone, draftsFor, noteNeeded, pickPoints, ratingRefused, ratingsReady, ratingWord, tagsFor, toggleExcluded, GOOD_FROM, type RatingDraft, type RatingPage, type ShownRating } from '@/lib/rating'
import type { TranslationKey } from '@/lib/translations'
import { handedInLate } from '@/lib/deadline-extension'
import { RatingSegments } from './RatingSegments'

/**
 * Rating finished work (LATER_CHANGES_PLAN.md §7.6; DESIGN.md §5.5): at the top
 * of a task's or an obligation's page. While it's awaiting its rating, whoever
 * may rate it has the card, or, having chosen Rate later, the note that folds
 * it; once rated, the ratings, everyone's for whoever may rate it, one's own
 * for the person rated.
 */

type Kind = 'TASK' | 'OBLIGATION'
type Person = PersonNames & { id: string }

const SCALE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
/** Where each kind is rated. */
const BASE: Record<Kind, string> = {
    TASK: '/api/tasks',
    OBLIGATION: '/api/obligations',
}

/** A number in the page's language and digits. */
function num(n: number, locale: string): string {
    return n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
}

export default function WorkRating({ kind, workId, people, page, handedIn }: {
    kind: Kind
    workId: string
    /** Who's on it, as the page has them. */
    people: Person[]
    page: RatingPage | null
    /** When it was handed in, and its deadline as set: handed in late, the card says so (§7.34, 34a-3). */
    handedIn?: { at: string | Date | null; deadline: string | Date }
}) {
    const [rateNow, setRateNow] = useState(false)
    const { t } = useLanguage()
    if (!page) return null
    const rating = page.mayRate && (!page.later || rateNow)
        ? <RatingCard kind={kind} workId={workId} people={people} handedIn={handedIn} completed={page.unrated} onLater={page.mayDefer ? () => setRateNow(false) : undefined} />
        : page.mayRate && <LaterNote kind={kind} onRateNow={() => setRateNow(true)} />
    return (
        <>
            {page.unrated && <PageNote tone="neutral">{t(page.ownUnrated ? 'rating_not_rated_yet_own' : 'rating_not_rated_yet')}</PageNote>}
            {rating}
            {page.ratings.length > 0 && <RatingsCard people={people} ratings={page.ratings} />}
        </>
    )
}

/** Rate later's note, in waiting's colours, with Rate now. */
function LaterNote({ kind, onRateNow }: { kind: Kind; onRateNow: () => void }) {
    const { t } = useLanguage()
    return (
        <Card tone="waiting" className="ui-rating-later">
            <p>{t(kind === 'TASK' ? 'rating_later_note_task' : 'rating_later_note_obligation')}</p>
            <div className="ui-form-actions">
                <Button variant="primary" onClick={onRateNow}>{t('rating_rate_now')}</Button>
            </div>
        </Card>
    )
}

/** The card: each person on it rated at once, then asked about in place before it's sent. */
function RatingCard({ kind, workId, people, handedIn, completed, onLater }: {
    kind: Kind; workId: string; people: Person[]
    completed?: boolean
    handedIn?: { at: string | Date | null; deadline: string | Date }
    /**
     * Rate later saved: what Rate now opened is let go, so the card folds into
     * the note again. None where Rate later isn't theirs, the Super Admin's,
     * and the button isn't offered (review on PR 457).
     */
    onLater?: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const router = useRouter()
    const [drafts, setDrafts] = useState<Record<string, RatingDraft>>(() => Object.fromEntries(people.map(p => [p.id, { points: null, tags: [], note: '' }])))
    const [confirming, setConfirming] = useState(false)
    // Back from asking, Send ratings has the focus again, where it was.
    const [backFromAsking, setBackFromAsking] = useState(false)
    const [busy, setBusy] = useState<'send' | 'later' | null>(null)

    // Whoever's on it now, drafts kept for those it opened with.
    const current = draftsFor(people, drafts)
    const draftOf = (id: string) => current[people.findIndex(p => p.id === id)]
    const set = (id: string, next: Partial<RatingDraft>) => setDrafts(d => ({ ...d, [id]: { ...draftOf(id), ...next } }))
    // Exclude rating, or Undo exclusion (§7.57): the draft replaced whole, so undoing starts afresh.
    const exclude = (id: string) => setDrafts(d => ({ ...d, [id]: toggleExcluded(draftOf(id)) }))
    // Its words around when it was handed in, and its deadline.
    const late = t('rating_handed_in_late').split(/\{date\}|\{deadline\}/)
    // Excluded counts as done, as the mockup's "2 of 2 rated" does (§7.57).
    const rated = current.filter(draftDone).length
    const ready = ratingsReady(current)

    const refused = async (res: Response) => {
        const body = await res.text()
        // Said in the page's language where the card knows it; otherwise as the server says it.
        const { key, reload } = ratingRefused(res.status, body)
        showToast(key ? t(key) : apiErrorText(body, t('error_generic')), 'error')
        // Rated meanwhile, or changed: the page shows it as it is now.
        if (reload) router.refresh()
    }

    const send = async () => {
        setBusy('send')
        try {
            const res = await fetch(`${BASE[kind]}/${workId}/rating`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ratings: people.map((p, i) => current[i].excluded
                    ? { userId: p.id, excluded: true }
                    : { userId: p.id, points: current[i].points, tags: current[i].tags, note: current[i].note }) }),
            })
            if (!res.ok) { setConfirming(false); await refused(res); return }
            showToast(t(kind === 'TASK' ? 'rating_sent_task' : 'rating_sent_obligation'), 'success')
            router.refresh()
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setBusy(null)
        }
    }

    const later = async () => {
        setBusy('later')
        try {
            const res = await fetch(`${BASE[kind]}/${workId}/rating/later`, { method: 'POST' })
            if (!res.ok) { await refused(res); return }
            onLater?.()
            router.refresh()
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setBusy(null)
        }
    }

    return (
        <Card title={t('rating_card_title')} className="ui-rating-card">
            <p className="ui-card-note">{t(completed ? 'rating_card_intro_completed' : kind === 'TASK' ? 'rating_card_intro_task' : 'rating_card_intro_obligation')}</p>
            {/* Handed in after its deadline: whoever rates it sees it took more time (34a-3). */}
            {handedIn?.at && handedInLate({ deadline: handedIn.deadline, handedInAt: handedIn.at }) && (
                <p className="ui-card-note ui-hint-waiting">
                    {late[0]}<SafeDate date={handedIn.at} locale={locale} showTime />{late[1]}<SafeDate date={handedIn.deadline} locale={locale} showTime />{late[2]}
                </p>
            )}
            <ul className="ui-rating-people">
                {people.map(p => (
                    <PersonRating key={p.id} person={p} draft={draftOf(p.id)} disabled={busy !== null}
                        onPoints={points => {
                            // Across 7, the tags offered change, so those picked go.
                            set(p.id, pickPoints(draftOf(p.id), points))
                            setConfirming(false)
                        }}
                        onTags={tags => set(p.id, { tags })}
                        onNote={note => { set(p.id, { note }); setConfirming(false) }}
                        onExclude={() => { exclude(p.id); setConfirming(false) }}
                    />
                ))}
            </ul>
            <div className="ui-rating-actions">
                {confirming
                    ? (
                        <div className="ui-rating-confirm" role="group" aria-labelledby={`${workId}-rating-confirm`}>
                            <p><strong id={`${workId}-rating-confirm`}>{t('rating_confirm_title')}</strong> {fill(t('rating_confirm_text'), { people: countOf(t, locale, people.length, 'people') })}</p>
                            <div className="ui-form-actions">
                                <Button onClick={() => { setConfirming(false); setBackFromAsking(true) }} disabled={busy !== null}>{t('rating_go_back')}</Button>
                                <Button variant="primary" busy={busy === 'send'} onClick={() => { void send() }} autoFocus>{t('rating_send')}</Button>
                            </div>
                        </div>
                    )
                    : <>
                        <span className="ui-hint" aria-live="polite">{t('rating_progress').replace('{n}', num(rated, locale)).replace('{total}', num(people.length, locale))}</span>
                        <div className="ui-form-actions">
                            {onLater && <Button busy={busy === 'later'} disabled={busy !== null} onClick={() => { void later() }}>{t('rating_later')}</Button>}
                            <Button variant="primary" aria-disabled={!ready || undefined} disabled={busy !== null} autoFocus={backFromAsking}
                                onClick={() => { if (ready) setConfirming(true) }}>{t('rating_send')}</Button>
                        </div>
                    </>}
            </div>
        </Card>
    )
}

/**
 * One person: the scale, then the tags for the points picked, then the note,
 * then Exclude rating (§7.57). Excluded, they're 0 of 0 with its badge, the
 * scale is locked, and there are no tags or note to give. Exported for its test.
 */
export function PersonRating({ person, draft, disabled, onPoints, onTags, onNote, onExclude }: {
    person: Person
    draft: RatingDraft
    disabled: boolean
    onPoints: (points: number) => void
    onTags: (tags: string[]) => void
    onNote: (note: string) => void
    onExclude: () => void
}) {
    const { t, locale } = useLanguage()
    const name = personName(person, locale)
    const first = nameIn(locale, { en: person.firstName, ar: person.firstNameAr }) || name
    const excluded = !!draft.excluded
    const points = excluded ? null : draft.points
    const needed = points !== null && noteNeeded(points)
    const group = `rating-${person.id}`
    return (
        <li className="ui-rating-person">
            <div className="ui-rating-head">
                <strong><bdi>{name}</bdi></strong>
                {excluded
                    ? <Excluded />
                    : points !== null
                        ? <Score points={points} />
                        : <span className="ui-hint">{t('rating_not_rated_yet')}</span>}
            </div>
            <fieldset className="ui-rating-scale" disabled={disabled || excluded} data-excluded={excluded ? '' : undefined}>
                <legend className="ui-visually-hidden">{fill(t('rating_scale_legend'), { name: <bdi>{name}</bdi> })}</legend>
                <div className="ui-rating-steps">
                    {SCALE.map(n => (
                        <label key={n} className="ui-rating-step" data-filled={points !== null && n <= points ? '' : undefined}>
                            <input type="radio" className="ui-visually-hidden" name={group} value={n} checked={points === n} onChange={() => onPoints(n)}
                                aria-label={t('rating_of_ten').replace('{n}', num(n, locale))} />
                            <span aria-hidden="true">{num(n, locale)}</span>
                        </label>
                    ))}
                </div>
                <div className="ui-rating-ends" aria-hidden="true">
                    <span>{t('rating_word_poor')}</span>
                    <span>{t('rating_word_excellent')}</span>
                </div>
            </fieldset>
            {points !== null && (
                <fieldset className="ui-rating-tags" disabled={disabled}>
                    <legend className="ui-label">{t(points >= GOOD_FROM ? 'rating_went_well' : 'rating_could_be_better')}</legend>
                    <div className="ui-rating-tag-list">
                        {tagsFor(points).map(tag => {
                            const on = draft.tags.includes(tag)
                            return (
                                <button key={tag} type="button" className="ui-rating-tag" aria-pressed={on}
                                    onClick={() => onTags(on ? draft.tags.filter(x => x !== tag) : [...draft.tags, tag])}>
                                    {t(`rating_tag_${tag}` as TranslationKey)}
                                </button>
                            )
                        })}
                    </div>
                </fieldset>
            )}
            {!excluded && (
                <Field label={fill(t('rating_note_label'), { name: <bdi>{first}</bdi> })} hint={t(needed ? 'rating_note_needed' : 'rating_note_optional')}>{p => (
                    <TextArea {...p} name={`${group}-note`} rows={2} maxLength={NOTE_MAX} disabled={disabled} required={needed}
                        placeholder={t('rating_note_placeholder')} value={draft.note} onChange={e => onNote(e.target.value)} />
                )}</Field>
            )}
            {/* Exclude rating (§7.57): 0 of 0, out of their performance; no reason asked. */}
            <div className="ui-rating-exclude">
                <Button icon={ProhibitIcon} aria-pressed={excluded} disabled={disabled} onClick={onExclude}>
                    {t(excluded ? 'rating_exclude_undo' : 'rating_exclude')}
                </Button>
                <span className="ui-hint">{fill(t(excluded ? 'rating_excluded_hint' : 'rating_exclude_hint'), { name: <bdi>{first}</bdi> })}</span>
            </div>
        </li>
    )
}

/** Excluded from rating (§7.57): "0 / 0", muted, with its badge. */
function Excluded() {
    const { t, locale } = useLanguage()
    return (
        <span className="ui-rating-score" data-excluded="">
            <span className="ui-rating-points">{num(0, locale)}</span>
            <span className="ui-rating-of">{t('rating_excluded_of')}</span>
            <StatusBadge tone="neutral">{t('rating_excluded_badge')}</StatusBadge>
        </span>
    )
}

/** "8 / 10, Very good", the points large. */
function Score({ points }: { points: number }) {
    const { t, locale } = useLanguage()
    return (
        <span className="ui-rating-score">
            <span className="ui-rating-points">{num(points, locale)}</span>
            <span className="ui-rating-of">{t('rating_out_of')}</span>
            <span className="ui-rating-word">{t(ratingWord(points))}</span>
        </span>
    )
}

/** The ratings, once it's rated: each person's points, word, segments, tags and note, and who rated when. */
function RatingsCard({ people, ratings }: { people: Person[]; ratings: ShownRating[] }) {
    const { t, locale } = useLanguage()
    const byId = new Map(people.map(p => [p.id, p]))
    return (
        <Card title={t('ratings_title')}>
            <ul className="ui-rating-people">
                {ratings.map(r => {
                    const person = byId.get(r.userId)
                    const date = <SafeDate date={r.createdAt} format="short" showTime={false} locale={locale} />
                    // Excluded from rating (§7.57): 0 of 0, a hatched bar and its badge, and that it doesn't count.
                    if (r.excluded) {
                        const first = person ? nameIn(locale, { en: person.firstName, ar: person.firstNameAr }) || personName(person, locale) : ''
                        return (
                            <li key={r.userId} className="ui-rating-person">
                                <div className="ui-rating-head">
                                    {person && <strong><bdi>{personName(person, locale)}</bdi></strong>}
                                    <span className="ui-rating-score" data-excluded="">
                                        <span className="ui-rating-points">{num(0, locale)}</span>
                                        <span className="ui-rating-of">{t('rating_excluded_of')}</span>
                                    </span>
                                </div>
                                <div className="ui-rating-shown">
                                    <span className="ui-rating-segments-excluded" aria-hidden="true" />
                                    <StatusBadge tone="neutral">{t('rating_excluded_badge')}</StatusBadge>
                                </div>
                                {first && <p className="ui-prose">{fill(t('rating_excluded_not_counted'), { name: <bdi>{first}</bdi> })}</p>}
                                <p className="ui-hint">
                                    {r.ratedBy
                                        ? fill(t('rating_excluded_by'), { name: <bdi>{personName(r.ratedBy, locale)}</bdi>, date })
                                        : fill(t('rating_excluded_on'), { date })}
                                </p>
                            </li>
                        )
                    }
                    return (
                        <li key={r.userId} className="ui-rating-person">
                            <div className="ui-rating-head">
                                {person && <strong><bdi>{personName(person, locale)}</bdi></strong>}
                                <Score points={r.points} />
                            </div>
                            <div className="ui-rating-shown">
                                <RatingSegments points={r.points} />
                                <span className="ui-badge ui-badge-good">{t('rating_points_gained').replace('{points}', countOf(t, locale, r.points, 'points'))}</span>
                            </div>
                            {r.tags.length > 0 && (
                                <ul className="ui-rating-tag-list" aria-label={t(r.points >= GOOD_FROM ? 'rating_went_well' : 'rating_could_be_better')}>
                                    {r.tags.map(tag => <li key={tag} className="ui-chip">{t(`rating_tag_${tag}` as TranslationKey)}</li>)}
                                </ul>
                            )}
                            {r.note && <p className="ui-prose" dir="auto">{r.note}</p>}
                            <p className="ui-hint">
                                {r.ratedBy
                                    ? fill(t('rating_rated_by'), { name: <bdi>{personName(r.ratedBy, locale)}</bdi>, date })
                                    : fill(t('rating_rated_on'), { date })}
                            </p>
                        </li>
                    )
                })}
            </ul>
        </Card>
    )
}

'use client'
import { useState } from 'react'
import { Button, Choice, Details, Dialog, DialogActions, Field, TextInput } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { carryProblem, sumDays, upTo } from '@/lib/day-off-carry'
import { countOf } from '@/lib/plural'
import { useBusyAction } from '@/lib/useBusyAction'

/**
 * Carrying what's left of a closed year's day off credit into the year after,
 * for one person or several, and taking it back (LATER_CHANGES_PLAN.md §7.82):
 * from the leave credit by year, and from a person's own history. Each dialog
 * shows the new balance before it's saved, and closes once it is.
 */

/** Who it's for: what was left of the closed year, and what's left of the balance now. */
export type CarryPerson = { id: string; name: string; left: number; now: number; carried: number }

/** A year in the page's digits: "2026", never "2,026". */
export const yearText = (locale: string, year: number) => new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', { useGrouping: false }).format(year)

function useCarry(year: number, onClose: () => void, onDone: () => void) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const action = useBusyAction()
    return {
        t, locale, action,
        days: (n: number) => countOf(t, locale, n, 'days'),
        /** The text with the closed year and the one after it in it. */
        years: (text: string) => text.replace('{year}', yearText(locale, year)).replace('{next}', yearText(locale, year + 1)),
        close: () => { if (!action.running) onClose() },
        send: (method: 'POST' | 'DELETE', body: object, done: string) => action.run('save', async () => {
            try {
                const res = await fetch('/api/day-off-years', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ year, ...body }) })
                if (!res.ok) {
                    // The server says why in the page's language; what's shown may be out of date by then.
                    const refused = await res.json().catch(() => null)
                    showToast(refused?.error || t('error_generic'), 'error')
                    if (res.status === 409) onDone()
                    return
                }
                showToast(done, 'success')
                onDone()
            } catch {
                showToast(t('error_generic'), 'error')
            }
        }),
    }
}

/** To the number once its error is under it, as the other forms do. */
const toError = (form: HTMLFormElement) => requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())

/** One person's days, all that's left unless fewer are typed. */
export function CarryOne({ person, year, onClose, onDone }: { person: CarryPerson; year: number; onClose: () => void; onDone: () => void }) {
    const { t, days, years, close, send, action } = useCarry(year, onClose, onDone)
    const [typed, setTyped] = useState(String(person.left))
    const [error, setError] = useState<string>()
    const amount = typed.trim() === '' ? NaN : Number(typed)
    const problem = carryProblem(amount, person.left)

    const submit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (problem) {
            setError(problem === 'more' ? years(t('dayoff_carry_more')).replace('{days}', days(person.left)) : t('dayoff_carry_days_invalid'))
            toError(e.currentTarget)
            return
        }
        void send('POST', { people: [{ userId: person.id, days: amount }] }, years(t('dayoff_carry_done')).replace('{days}', days(amount)))
    }

    return (
        <Dialog open onClose={close} title={t('dayoff_carry_title')}>
            <form className="ui-form" noValidate onSubmit={submit}>
                <Details items={[
                    { label: t('dayoff_years_col_person'), value: <bdi>{person.name}</bdi> },
                    { label: years(t('dayoff_carry_left')), value: days(person.left) },
                ]} />
                <Field label={t('dayoff_carry_days')} hint={t('dayoff_carry_days_hint').replace('{days}', days(person.left))} error={error}>{p => (
                    <TextInput {...p} type="number" autoComplete="off" inputMode="decimal" min="0" step="0.5" value={typed}
                        onChange={e => { setTyped(e.target.value); setError(undefined) }} />
                )}</Field>
                <div className="ui-carry-sum">
                    <Details items={[
                        { label: years(t('dayoff_carry_stays')), value: problem ? '—' : sumDays(person.left, -amount) > 0 ? days(sumDays(person.left, -amount)) : t('dayoff_carry_nothing') },
                        { label: years(t('dayoff_carry_now')), value: days(person.now) },
                        { label: years(t('dayoff_carry_after')), value: problem ? '—' : <strong>{days(sumDays(person.now, amount))}</strong> },
                    ]} />
                </div>
                <p className="ui-hint">{years(t('dayoff_carry_note'))}</p>
                <DialogActions>
                    <Button onClick={close} disabled={action.running}>{t('cancel')}</Button>
                    <Button type="submit" variant="primary" disabled={action.running} busy={action.is('save')}>{t('dayoff_carry')}</Button>
                </DialogActions>
            </form>
        </Dialog>
    )
}

/** Several people's days: all that's left of each, or up to so many each, with everyone's sum under it. */
export function CarryMany({ people, year, onClose, onDone }: { people: CarryPerson[]; year: number; onClose: () => void; onDone: () => void }) {
    const { t, locale, days, years, close, send, action } = useCarry(year, onClose, onDone)
    const [how, setHow] = useState<'all' | 'limit'>('all')
    const [typed, setTyped] = useState('')
    const [error, setError] = useState<string>()
    const limit = typed.trim() === '' ? NaN : Number(typed)
    // A limit isn't held to anybody's balance: whoever has less gives all of theirs.
    const unusable = how === 'limit' && carryProblem(limit, Infinity) !== null
    const share = (p: CarryPerson) => upTo(p.left, how === 'all' ? null : limit)

    const submit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (unusable) {
            setError(t('dayoff_carry_days_invalid'))
            toError(e.currentTarget)
            return
        }
        void send('POST', { people: people.map(p => ({ userId: p.id, days: share(p) })) }, years(t('dayoff_carry_done_many')).replace('{people}', countOf(t, locale, people.length, 'employees')))
    }

    return (
        <Dialog open onClose={close} title={t('dayoff_carry_title')}>
            <form className="ui-form" noValidate onSubmit={submit}>
                <Choice legend={t('dayoff_carry_days')} name="carry-how" value={how} onChange={v => { setHow(v); setError(undefined) }} options={[
                    { value: 'all', label: t('dayoff_carry_all_left') },
                    { value: 'limit', label: t('dayoff_carry_up_to') },
                ]} />
                {how === 'limit' && (
                    <Field label={t('dayoff_carry_limit')} hint={t('dayoff_carry_limit_hint')} error={error}>{p => (
                        <TextInput {...p} type="number" autoComplete="off" inputMode="decimal" min="0" step="0.5" value={typed}
                            onChange={e => { setTyped(e.target.value); setError(undefined) }} />
                    )}</Field>
                )}
                <div className="ui-carry-people">
                    <table className="ui-table">
                        <caption className="ui-visually-hidden">{t('dayoff_carry_people')}</caption>
                        <thead><tr>
                            <th scope="col">{t('dayoff_years_col_person')}</th>
                            <th scope="col">{years(t('dayoff_carry_col_left'))}</th>
                            <th scope="col">{t('dayoff_carry_col_days')}</th>
                            <th scope="col">{years(t('dayoff_carry_col_after'))}</th>
                        </tr></thead>
                        <tbody>
                            {people.map(p => (
                                <tr key={p.id}>
                                    <td><bdi>{p.name}</bdi></td>
                                    <td>{days(p.left)}</td>
                                    <td>{unusable ? '—' : days(share(p))}</td>
                                    <td>{unusable ? '—' : days(sumDays(p.now, share(p)))}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <p className="ui-hint">{years(t('dayoff_carry_note_many'))}</p>
                <DialogActions>
                    <Button onClick={close} disabled={action.running}>{t('cancel')}</Button>
                    <Button type="submit" variant="primary" disabled={action.running} busy={action.is('save')}>{t('dayoff_carry')}</Button>
                </DialogActions>
            </form>
        </Dialog>
    )
}

/** Taking back what was carried for one person. */
export function UndoCarry({ person, year, onClose, onDone }: { person: CarryPerson; year: number; onClose: () => void; onDone: () => void }) {
    const { t, days, years, close, send, action } = useCarry(year, onClose, onDone)
    const [before, after] = years(t('dayoff_carry_undo_body')).replace('{days}', days(person.carried)).split('{name}')
    return (
        <Dialog open onClose={close} title={t('dayoff_carry_undo_title')} actions={<>
            <Button onClick={close} disabled={action.running}>{t('cancel')}</Button>
            <Button variant="primary" disabled={action.running} busy={action.is('save')}
                onClick={() => { void send('DELETE', { userId: person.id }, t('dayoff_carry_undone')) }}>{t('dayoff_carry_undo')}</Button>
        </>}>
            <p>{before}<bdi>{person.name}</bdi>{after}</p>
        </Dialog>
    )
}

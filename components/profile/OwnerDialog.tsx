'use client'
import { useState, type FormEvent } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button, Dialog, DialogActions, Select } from '@/components/ui'
import { apiErrorText } from '@/lib/api-error-text'
import { monthLabel, ownerRefusal } from '@/lib/owners'
import type { TranslationKey } from '@/lib/translations'
import { personName, type PersonNames } from '@/lib/names'

/** A text with {name} in it, the name kept whole in either direction. */
function Named({ text, name }: { text: string; name: string }) {
    const [before, after] = text.split('{name}')
    return <>{before}<bdi>{name}</bdi>{after}</>
}

type OpenWork = { kind: 'task' | 'obligation' | 'repeating'; id: string; title: string }
/** Someone who may take their place in a repeating obligation (§7.33, 33a). */
type Choice = PersonNames & { id: string }

/** Each kind of open work, as the dialog names it; a repeating obligation still to make its next one too (PR 428). */
const WORK_WORDS: Record<OpenWork['kind'], TranslationKey> = {
    task: 'owner_work_task',
    obligation: 'owner_work_obligation',
    repeating: 'owner_work_repeating',
}

/**
 * Adding someone to the owners, or removing them (LATER_CHANGES_PLAN.md
 * §7.3, PR 426): the building blocks' dialog, under their name, saying what
 * changes from this month, then asking. Refused, it says why above the
 * buttons, and names the work still open that's to be moved first. Each
 * repeating obligation of theirs asks who takes their place in its next one
 * (LATER_CHANGES_PLAN.md §7.33, 33a), sent with the next try.
 */
export function OwnerDialog({ userId, name, owner, month, onClose, onDone }: {
    userId: string
    name: string
    /** Whether they're an owner now: the dialog takes it off. */
    owner: boolean
    /** This month in the company's calendar, 'YYYY-MM'. */
    month: string
    onClose: () => void
    onDone: (owner: boolean) => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const [error, setError] = useState<string | null>(null)
    const [work, setWork] = useState<OpenWork[]>([])
    const [people, setPeople] = useState<Choice[]>([])
    const [alternates, setAlternates] = useState<Record<string, string>>({})
    const [busy, setBusy] = useState(false)
    const when = monthLabel(month, locale)

    const submit = async (e: FormEvent) => {
        e.preventDefault()
        if (busy) return
        setBusy(true)
        setError(null)
        try {
            const res = await fetch(`/api/users/${encodeURIComponent(userId)}/owner`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                // Only for the repeating ones still listed.
                body: JSON.stringify({ owner: !owner, ...(owner ? {} : { alternates: Object.fromEntries(Object.entries(alternates).filter(([id, who]) => who && work.some(w => w.kind === 'repeating' && w.id === id))) }) }),
            })
            const text = await res.text()
            let body: { success?: boolean; code?: string; work?: OpenWork[]; people?: Choice[] } | null = null
            try { body = JSON.parse(text) } catch { body = null }
            if (res.ok && body?.success) {
                showToast(t(owner ? 'owner_removed' : 'owner_added').replace('{name}', name).replace('{month}', when), 'success')
                onDone(!owner)
                return
            }
            const refused = ownerRefusal(body?.code)
            if (refused) {
                setError(t(refused))
                // Refused for who was picked, the repeating ones and their picks stay.
                if (body?.code !== 'OWNER_ALTERNATE_INVALID') {
                    setWork(body?.work ?? [])
                    setPeople(body?.people ?? [])
                }
            } else setError(apiErrorText(text, t('error_generic')))
        } catch {
            setError(t('error_generic'))
        } finally {
            setBusy(false)
        }
    }

    const cancel = () => { if (!busy) onClose() }

    return (
        <Dialog open onClose={cancel} title={<Named text={t(owner ? 'owner_remove_title' : 'owner_add_title')} name={name} />}>
            <form className="ui-form" noValidate onSubmit={submit}>
                <p>{t(owner ? 'owner_remove_says' : 'owner_add_says').replace('{month}', when)}</p>
                {error && (
                    // Announced is the message; the picks below it are a form's, not an alert's.
                    <div className="ui-error">
                        <p role="alert">{error}</p>
                        {work.length > 0 && (
                            <ul>
                                {work.map(w => {
                                    // The title as it was typed, whole in either direction, where the words put it.
                                    const [before, after] = t(WORK_WORDS[w.kind]).split('{title}')
                                    if (w.kind !== 'repeating') return <li key={`${w.kind}:${w.id}`}>{before}<bdi dir="auto">{w.title}</bdi>{after}</li>
                                    const id = `owner-alternate-${w.id}`
                                    return (
                                        <li key={`${w.kind}:${w.id}`}>
                                            <label htmlFor={id}>{before}<bdi dir="auto">{w.title}</bdi>{after}</label>
                                            <Select
                                                id={id}
                                                value={alternates[w.id] ?? ''}
                                                onChange={e => setAlternates(a => ({ ...a, [w.id]: e.target.value }))}
                                                options={[{ value: '', label: t('owner_alternate_none') }, ...people.map(p => ({ value: p.id, label: personName(p, locale) }))]}
                                            />
                                        </li>
                                    )
                                })}
                            </ul>
                        )}
                    </div>
                )}
                <DialogActions>
                    <Button onClick={cancel} disabled={busy}>{t('cancel')}</Button>
                    <Button type="submit" variant="primary" busy={busy}>{t(owner ? 'owner_remove' : 'owner_add')}</Button>
                </DialogActions>
            </form>
        </Dialog>
    )
}

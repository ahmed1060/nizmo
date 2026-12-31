'use client'

import { useEffect, useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import useSWR from 'swr'
import { HourglassIcon, UserPlusIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import AssigneeChecklist, { type Assignable } from '@/components/forms/AssigneeChecklist'
import { Button, Dialog, DialogActions, EmptyState, Person, Row, Section } from '@/components/ui'
import type { AccountantCandidate } from '@/lib/client-accountant'
import type { ClientTeam as Team, TeamMember } from '@/lib/client-team'
import { nameIn, namedInOrder } from '@/lib/names'
import { fetcher } from '@/lib/swr-fetcher'
import ResponsibleAccountant, { candidatesUrl } from './ResponsibleAccountant'

/**
 * Who's responsible for this client, on its page (CLIENTS_PLAN.md §9.2;
 * DESIGN.md §5.5): its responsible accountant, whom the client's people see,
 * and the others who work on it, who see it and its records with them.
 * Whoever may pick its accountant changes both, but for an archived client's.
 *
 * Someone who takes themselves off it, or gives it to another accountant,
 * stops seeing it unless they see every client: back to the Clients page.
 */
export default function ClientTeam({ clientId, archived, picks, editsProfile }: {
    clientId: string
    /** As the page knows it: restored there, the controls come back at once. */
    archived: boolean
    /** Whether the viewer may pick who's responsible for a client. */
    picks: boolean
    /** Whether the viewer may edit a person's profile, where the accountant's number is changed (lib/profile-access.ts). */
    editsProfile: (person: { id: string; role: string }) => boolean
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const router = useRouter()
    const [adding, setAdding] = useState(false)
    const [removing, setRemoving] = useState<string | null>(null)
    const { data, error, isValidating, mutate } = useSWR<{ data: Team }>(`/api/clients/staff?clientId=${encodeURIComponent(clientId)}`, fetcher)
    const gone = (error as { status?: number } | undefined)?.status === 404
    useEffect(() => { if (gone) router.replace('/dashboard/clients') }, [gone, router])

    if (!data || gone) {
        return (
            <Section title={t('client_team')}>
                {error && !gone
                    ? <div className="ui-panel"><EmptyState icon={WarningCircleIcon} title={t('client_team_load_failed')} action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} /></div>
                    : <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('client_team_loading')} /></div>}
            </Section>
        )
    }

    const { accountant, staff, portal } = data.data
    const changes = picks && !archived
    const shown = (person: TeamMember) => nameIn(locale, { en: person.name, ar: person.nameAr })

    const remove = async (person: TeamMember) => {
        setRemoving(person.id)
        try {
            const res = await fetch(`/api/clients/staff?${new URLSearchParams({ clientId, userId: person.id })}`, { method: 'DELETE' })
            if (!res.ok) {
                showToast(t('client_team_failed'), 'error')
                return
            }
            showToast(t('client_team_removed'), 'success')
            await mutate()
        } catch {
            showToast(t('client_team_failed'), 'error')
        } finally {
            setRemoving(null)
        }
    }

    return (
        <Section title={t('client_team')}>
            <ResponsibleAccountant clientId={clientId} accountant={accountant} archived={archived} picks={picks} editsProfile={editsProfile} portal={portal} onSaved={() => mutate()}>
                <div className="ui-accountant-others">
                    <div className="ui-section-head">
                        <h3 className="ui-label">{t('client_team_others')}</h3>
                        {changes && <Button size="sm" icon={UserPlusIcon} onClick={() => setAdding(true)}>{t('client_team_add')}</Button>}
                    </div>
                    {staff.length === 0
                        ? <p className="ui-hint">{t('client_team_no_others')}</p>
                        : (
                            <ul className="ui-rows" aria-label={t('client_team_others')}>
                                {namedInOrder(staff, locale).map(person => (
                                    <Row key={person.id} title={<Person names={[shown(person)]} />} end={changes && (
                                        <Button size="sm" variant="quiet" busy={removing === person.id} disabled={removing !== null} onClick={() => { void remove(person) }}>
                                            {t('client_team_remove')}<span className="ui-visually-hidden"> {shown(person)}</span>
                                        </Button>
                                    )} />
                                ))}
                            </ul>
                        )}
                </div>
            </ResponsibleAccountant>
            {adding && <AddStaff clientId={clientId} on={[...staff.map(person => person.id), ...(accountant.person ? [accountant.person.id] : [])]} onClose={() => setAdding(false)} onSaved={async () => { await mutate(); setAdding(false) }} />}
        </Section>
    )
}

/** Adding some: the company's people who aren't on it yet, as many as it needs, found by name. */
function AddStaff({ clientId, on, onClose, onSaved }: { clientId: string; on: string[]; onClose: () => void; onSaved: () => Promise<void> }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const formId = useId()
    const [picked, setPicked] = useState<string[]>([])
    const [saving, setSaving] = useState(false)
    const { data, error, isValidating, mutate } = useSWR<{ data: { people: AccountantCandidate[] } }>(candidatesUrl(clientId), fetcher)
    const people: Assignable[] | null | undefined = data
        ? namedInOrder(data.data.people, locale).filter(person => !on.includes(person.id)).map(person => ({ id: person.id, firstName: person.name, lastName: '', firstNameAr: person.nameAr }))
        : error ? null : undefined

    const save = async (event: React.FormEvent) => {
        event.preventDefault()
        if (!picked.length || saving) return
        setSaving(true)
        try {
            const res = await fetch('/api/clients/staff', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ clientId, userIds: picked }),
            })
            if (!res.ok) {
                showToast(t('client_team_failed'), 'error')
                return
            }
            showToast(t('client_team_added'), 'success')
            await onSaved()
        } catch {
            showToast(t('client_team_failed'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Dialog open onClose={onClose} title={t('client_team_add')}>
            <form id={formId} className="ui-form" noValidate onSubmit={save}>
                <AssigneeChecklist legend={t('client_team_others')} people={people} value={picked} onChange={setPicked} onRetry={() => { void mutate() }} retrying={isValidating} disabled={saving} />
                <p className="ui-hint">{t('client_team_add_hint')}</p>
                <DialogActions>
                    <Button onClick={onClose}>{t('cancel')}</Button>
                    <Button type="submit" variant="primary" busy={saving} disabled={!picked.length}>{t('client_team_add_confirm')}</Button>
                </DialogActions>
            </form>
        </Dialog>
    )
}

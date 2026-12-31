'use client'

import { useState, type ReactNode } from 'react'
import useSWR from 'swr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Field, Select, type SelectOption } from '@/components/ui'
import { fetcher } from '@/lib/swr-fetcher'
import type { AccountantCandidate, ClientAccountant } from '@/lib/client-accountant'
import { nameIn, namedInOrder } from '@/lib/names'

type Picker = {
    /** Who may be picked, or null while they load. */
    people: AccountantCandidate[] | null
    /** The one picked, '' for no one. */
    value: string
    busy: boolean
    onPick: (id: string) => void
}

/** A sentence with a person's name in it, the name kept apart from the words around it. */
function named(sentence: string, name: string): ReactNode {
    const [before, after = ''] = sentence.split('{name}')
    return <>{before}<bdi>{name}</bdi>{after}</>
}

/**
 * A client's responsible accountant, in Who's responsible for this client on
 * its page (CLIENT_PORTAL_PLAN.md §7; CLIENTS_PLAN.md §9.2; DESIGN.md §5.5),
 * as the owner's mockup draws it: who it is, a select for whoever may pick
 * one, and beside it the accountant's WhatsApp number, or why the client's
 * people can't write to anyone, with the way to fix it. In a company without
 * the client portal the client's people write to no one there, so it's who it
 * is and nothing beside it. The others who work on the client come under it.
 *
 * What's beside the select is read out when a pick changes it.
 */
export function AccountantPanel({ accountant, picker, editsProfile, portal = true, children }: {
    accountant: ClientAccountant
    /** Null for whoever may only see it, and on an archived client. */
    picker: Picker | null
    /** Whether the viewer may edit the accountant's profile, where their number is changed. */
    editsProfile: boolean
    /** Whether the company has the client portal, where the client's people see the accountant. */
    portal?: boolean
    /** The others who work on the client. */
    children?: ReactNode
}) {
    const { t, locale } = useLanguage()
    const { person, reach } = accountant
    const profile = person && editsProfile ? `/dashboard/employees/${person.id}` : null
    // Each name in the page's language, and the people to pick in the page's order (PR 418).
    const shown = (p: { name: string; nameAr?: string | null }) => nameIn(locale, { en: p.name, ar: p.nameAr })
    const name = person ? shown(person) : ''

    // One whose contract has ended stays shown, greyed, until another is picked.
    const kept: SelectOption[] = person && picker && !picker.people?.some(p => p.id === person.id)
        ? [{ value: person.id, label: name, disabled: person.ended }]
        : []
    const options: SelectOption[] = [
        { value: '', label: t('client_accountant_no_one') },
        ...kept,
        ...namedInOrder(picker?.people ?? [], locale).map(p => ({ value: p.id, label: shown(p) })),
    ]

    const note = (text: ReactNode, link?: ReactNode) => <p className="ui-accountant-note">{text}{link && <> {link}</>}</p>

    return (
        <div className="ui-panel ui-accountant">
            <div className="ui-accountant-pick">
                {picker ? (
                    <Field label={t('client_accountant_label')} hint={portal ? t('client_accountant_hint') : undefined}>
                        {control => (
                            <Select
                                {...control}
                                options={options}
                                value={picker.value}
                                disabled={picker.busy || !picker.people}
                                onChange={event => picker.onPick(event.target.value)}
                            />
                        )}
                    </Field>
                ) : (
                    <dl className="ui-accountant-fact">
                        <dt className="ui-label">{t('client_accountant_label')}</dt>
                        <dd>{person ? <bdi>{name}</bdi> : t('client_accountant_no_one')}</dd>
                    </dl>
                )}
            </div>
            {portal && <div className="ui-accountant-reach" data-reach={reach} aria-live="polite">
                {reach === 'whatsapp' && person && (
                    <>
                        <dl className="ui-accountant-fact">
                            <dt className="ui-label">{named(t('client_accountant_number'), name)}</dt>
                            <dd><bdi dir="ltr" className="ui-num">{person.whatsappNumber}</bdi></dd>
                        </dl>
                        {profile && <a className="ui-text-link" href={profile}>{t('client_accountant_change_number')}</a>}
                    </>
                )}
                {reach === 'none' && note(t('client_accountant_none'))}
                {reach === 'no_number' && person && note(
                    named(t('client_accountant_no_number'), name),
                    profile && <a className="ui-text-link" href={profile}>{t('client_accountant_add_number')}</a>,
                )}
                {reach === 'ended' && person && note(named(t('client_accountant_ended'), name))}
            </div>}
            {children}
        </div>
    )
}

/**
 * The panel on a client's page, with the others who work on it as `children`. For whoever picks, on a client that isn't
 * archived, it lists who may be picked and saves each pick as it's made;
 * for anyone else it's what's kept, as text.
 */
export default function ResponsibleAccountant({ clientId, accountant, archived, picks, editsProfile, portal, onSaved, children }: {
    clientId: string
    accountant: ClientAccountant
    archived: boolean
    /** Whether the viewer may pick a client's responsible accountant (§7.43). */
    picks: boolean
    /** Whether the viewer may edit a person's profile, where their number is changed (lib/profile-access.ts). */
    editsProfile: (person: { id: string; role: string }) => boolean
    /** Whether the company has the client portal. */
    portal: boolean
    /** Reads the section again, which brings the new accountant. */
    onSaved: () => Promise<unknown>
    children?: ReactNode
}) {
    const edits = !!accountant.person && editsProfile(accountant.person)
    if (picks && !archived) return <AccountantPicker clientId={clientId} accountant={accountant} editsProfile={edits} portal={portal} onSaved={onSaved}>{children}</AccountantPicker>
    return <AccountantPanel accountant={accountant} picker={null} editsProfile={edits} portal={portal}>{children}</AccountantPanel>
}

/** Who may be picked for a client, as its accountant or as one of the others who work on it. */
export const candidatesUrl = (clientId: string) => `/api/clients/accountant?clientId=${encodeURIComponent(clientId)}`

/** The select, with who may be picked, saving each pick as it's made. */
function AccountantPicker({ clientId, accountant, editsProfile, portal, onSaved, children }: {
    clientId: string
    accountant: ClientAccountant
    editsProfile: boolean
    portal: boolean
    onSaved: () => Promise<unknown>
    children?: ReactNode
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const [pending, setPending] = useState<string | null>(null)
    const { data } = useSWR<{ data: { people: AccountantCandidate[] } }>(candidatesUrl(clientId), fetcher)

    const pick = async (id: string) => {
        setPending(id)
        try {
            const res = await fetch('/api/clients/accountant', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ clientId, userId: id || null }),
            })
            if (!res.ok) {
                showToast(t('client_accountant_failed'), 'error')
                return
            }
            showToast(t(id ? 'client_accountant_saved' : 'client_accountant_removed'), 'success')
            // The pick stays shown until the section has read itself again, so the select doesn't flick back.
            await onSaved()
        } catch {
            showToast(t('client_accountant_failed'), 'error')
        } finally {
            // What's kept shows again: the new pick, or the old one where it wasn't saved.
            setPending(null)
        }
    }

    const picker = { people: data?.data.people ?? null, value: pending ?? accountant.person?.id ?? '', busy: pending !== null, onPick: (id: string) => { void pick(id) } }
    return <AccountantPanel accountant={accountant} picker={picker} editsProfile={editsProfile} portal={portal}>{children}</AccountantPanel>
}

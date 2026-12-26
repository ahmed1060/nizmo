'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { PlusIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { fetcher } from '@/lib/swr-fetcher'
import { useBusyAction } from '@/lib/useBusyAction'
import { clientName } from '@/lib/client-list'
import { dayLabel } from '@/lib/cash-advances'
import type { TranslationKey } from '@/lib/translations'
import { EXPENSE_PURPOSE_MAX, amountOf, nameToSend, purposeOf } from '@/lib/expenses'
import { FEE_FREQUENCIES, FEE_LAST_DAY, feeDays, type ClientFeeList, type ClientFeeRow, type FeeFrequency } from '@/lib/client-fees'
import { Button, Choice, DataList, Dialog, Field, ItemTitle, ListCard, NamePicker, Section, Select, StatusBadge, TextInput, type Column, type PickedName } from '@/components/ui'
import { useListNames } from '@/components/lists/useListNames'
import { moneyIn, refusalWords } from './shared'

/**
 * Recurring client fees (LATER_CHANGES_PLAN.md §7.61; canvas bd3768cb): the
 * schedules, each approved once, then added to the client's expenses on its
 * day by itself. Whether this shows at all is the tab's to decide.
 */

const EVERY: Record<FeeFrequency, TranslationKey> = {
    0: 'client_fee_every_0', 1: 'client_fee_every_1', 3: 'client_fee_every_3', 6: 'client_fee_every_6', 12: 'client_fee_every_12',
}
const STATUS: Record<'active' | 'pending' | 'paused', { key: TranslationKey; tone: 'good' | 'waiting' | 'neutral' }> = {
    active: { key: 'client_fee_active', tone: 'good' },
    pending: { key: 'client_fee_pending', tone: 'waiting' },
    paused: { key: 'client_fee_paused', tone: 'neutral' },
}

type Command = 'pause' | 'resume' | 'approve' | 'reject' | 'delete'
type FeeData = { data: ClientFeeList }

const digits = (n: number, locale: string) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')

/** The fees, their section and their dialog, with Add fee for the page's header. */
export function useClientFees(asks: boolean, companyId: string | null | undefined, superAdmin: boolean) {
    const params = new URLSearchParams()
    if (superAdmin && companyId) params.set('companyId', companyId)
    const { data, error, mutate } = useSWR<FeeData>(asks && (!superAdmin || !!companyId) ? `/api/client-fees?${params}` : null, fetcher)
    return { fees: data?.data, failed: !!error, reload: () => { void mutate() } }
}

export function AddFeeButton({ onClick }: { onClick: () => void }) {
    const { t } = useLanguage()
    return <Button icon={PlusIcon} onClick={onClick}>{t('client_fee_add')}</Button>
}

export function ClientFeesSection({ fees, onEdit, onChanged }: { fees: ClientFeeList; onEdit: (row: ClientFeeRow) => void; onChanged: () => void }) {
    const { t, locale } = useLanguage()
    const [asked, setAsked] = useState<{ row: ClientFeeRow; command: Command } | null>(null)
    const money = moneyIn(locale, t('egp'))
    if (!fees.rows.length) return null
    const columns: Column<ClientFeeRow>[] = [
        { key: 'client', header: t('statement_client'), cell: row => <bdi>{clientName(row.client, locale)}</bdi> },
        { key: 'purpose', header: t('client_fee_name'), cell: row => <ItemTitle title={<bdi>{row.purpose}</bdi>} /> },
        { key: 'amount', header: t('expenses_amount'), cell: row => money(Number(row.amount)) },
        { key: 'every', header: t('client_fee_every'), cell: row => t('client_fee_schedule').replace('{every}', t(EVERY[row.everyMonths])).replace('{day}', digits(row.dayOfMonth, locale)) },
        { key: 'next', header: t('client_fee_next'), cell: row => row.nextDueOn ? dayLabel(row.nextDueOn, locale) : '—' },
        { key: 'state', header: t('status'), cell: row => {
            const s = STATUS[row.status as keyof typeof STATUS]
            return s ? <StatusBadge tone={s.tone}>{t(s.key)}</StatusBadge> : null
        } },
        { key: 'actions', header: t('audit_actions'), cell: row => <div className="ui-card-actions">
            {row.mayEdit && <Button size="sm" onClick={() => onEdit(row)}>{t('edit')}</Button>}
            {row.mayPause && <Button size="sm" onClick={() => setAsked({ row, command: 'pause' })}>{t('client_fee_pause')}</Button>}
            {row.mayResume && <Button size="sm" onClick={() => setAsked({ row, command: 'resume' })}>{t('client_fee_resume')}</Button>}
            {row.mayDelete && <Button size="sm" onClick={() => setAsked({ row, command: 'delete' })}>{t('delete')}</Button>}
            {row.mayReject && <Button size="sm" onClick={() => setAsked({ row, command: 'reject' })}>{t('client_fee_reject')}</Button>}
            {row.mayApprove && <Button size="sm" variant="primary" onClick={() => setAsked({ row, command: 'approve' })}>{t('client_fee_approve')}</Button>}
        </div> },
    ]
    return <Section title={t('client_fees_title')}>
        <DataList caption={t('client_fees_title')} rows={fees.rows} rowKey={row => row.id} columns={columns}
            card={row => <ListCard title={<bdi>{row.purpose}</bdi>} note={<>
                {columns.filter(column => column.key !== 'purpose' && column.key !== 'actions').map(column => (
                    <div key={column.key}><span className="ui-hint">{column.header} </span>{column.cell(row)}</div>
                ))}
            </>} foot={columns.at(-1)?.cell(row)} />} />
        {asked && <DecideFee key={asked.row.id + asked.command} {...asked} onClose={() => setAsked(null)} onSaved={onChanged} />}
    </Section>
}

const COMMAND_WORDS: Record<Command, { title: TranslationKey; line: TranslationKey | null }> = {
    pause: { title: 'client_fee_pause', line: 'client_fee_pause_confirm' },
    resume: { title: 'client_fee_resume', line: null },
    reject: { title: 'client_fee_reject', line: 'client_fee_reject_confirm' },
    approve: { title: 'client_fee_approve', line: null },
    // Before it's approved and before it adds anything (§7.66).
    delete: { title: 'delete', line: 'client_fee_delete_confirm' },
}

function DecideFee({ row, command, onClose, onSaved }: { row: ClientFeeRow; command: Command; onClose: () => void; onSaved: () => void }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const action = useBusyAction()
    const words = COMMAND_WORDS[command]
    const save = () => void action.run('fee', async () => {
        try {
            const res = command === 'delete'
                ? await fetch(`/api/client-fees/${encodeURIComponent(row.id)}`, {
                    method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seenAt: row.updatedAt }),
                })
                : await fetch(`/api/client-fees/${encodeURIComponent(row.id)}`, {
                    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command, seenAt: row.updatedAt }),
                })
            if (!res.ok) showToast((await refusalWords(res, t)).text, 'error')
            onSaved()
            if (res.ok) onClose()
        } catch {
            showToast(t('error_generic'), 'error')
        }
    })
    return <Dialog open title={t(words.title)} onClose={() => { if (!action.running) onClose() }} actions={<>
        <Button disabled={action.running} onClick={onClose}>{t('cancel')}</Button>
        <Button variant={command === 'delete' ? 'danger' : 'primary'} busy={action.running} onClick={save}>{t(words.title)}</Button>
    </>}>
        <p><bdi>{row.purpose}</bdi></p>
        <p className="ui-hint"><bdi>{clientName(row.client, locale)}</bdi></p>
        <p className="ui-hint">{moneyIn(locale, t('egp'))(Number(row.amount))}</p>
        {words.line && <p>{t(words.line).replace('{purpose}', row.purpose)}</p>}
    </Dialog>
}

/** Add one, or change one's amount, name and day (the rest is set as it's made). */
export function ClientFeeDialog({ editing, fees, namesFromList, companyId, onClose, onSaved }: {
    editing: ClientFeeRow | null; fees: ClientFeeList; namesFromList: boolean; companyId: string | null | undefined
    onClose: () => void; onSaved: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const action = useBusyAction()
    const [clientId, setClientId] = useState(editing?.client.id ?? '')
    const [amount, setAmount] = useState(editing?.amount ?? '')
    const [name, setName] = useState<PickedName>({ text: editing?.purpose ?? '', entryId: editing?.nameEntryId ?? null })
    const [nameProblem, setNameProblem] = useState<{ key: 'cost_name_needed' | 'cost_name_not_listed_add' | 'cost_name_not_listed_ask'; typed: string } | null>(null)
    const [everyMonths, setEveryMonths] = useState<FeeFrequency>(editing?.everyMonths ?? 1)
    const [day, setDay] = useState(editing?.dayOfMonth ?? 1)
    const [start, setStart] = useState<'current' | 'next'>('current')
    const [touched, setTouched] = useState(false)
    const costNames = useListNames('COST_NAME', companyId ?? null)
    const parsed = amountOf(amount)
    const ready = (!!editing || !!clientId) && 'amount' in parsed && !!purposeOf(name.text)
    const days = feeDays(fees.today, start, everyMonths, day)
    const label = (d: string) => dayLabel(d, locale)
    const firstLine = days[0] <= fees.today
        ? t('client_fee_first_now').replace('{date}', label(days[0]))
        : t('client_fee_first_on').replace('{date}', label(days[0]))
    const thenLine = everyMonths === 0 ? t('client_fee_once')
        : t('client_fee_then').replace('{a}', label(days[1])).replace('{b}', label(days[2]))
    const save = () => void action.run('fee', async () => {
        const checked = await nameToSend(name, namesFromList, costNames.suggest)
        if ('problem' in checked) {
            setNameProblem({ key: checked.problem === 'needed' ? 'cost_name_needed' : costNames.onAdd ? 'cost_name_not_listed_add' : 'cost_name_not_listed_ask', typed: checked.typed })
            return
        }
        if (checked.name !== name) setName(checked.name)
        const body = { amount, purpose: checked.name.text, nameEntryId: checked.name.entryId, dayOfMonth: day }
        try {
            const res = editing
                ? await fetch(`/api/client-fees/${encodeURIComponent(editing.id)}`, {
                    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, command: 'edit', seenAt: editing.updatedAt }),
                })
                : await fetch('/api/client-fees', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, clientId, everyMonths, start }),
                })
            if (!res.ok) {
                showToast((await refusalWords(res, t)).text, 'error')
                return
            }
            onSaved()
            onClose()
        } catch {
            showToast(t('error_generic'), 'error')
        }
    })
    return <Dialog open title={t(editing ? 'client_fee_edit_title' : 'client_fee_add_title')} onClose={() => { if (!action.running) onClose() }} actions={<>
        <Button disabled={action.running} onClick={onClose}>{t('cancel')}</Button>
        <Button variant="primary" busy={action.running} disabled={!ready} onClick={save}>{t('save')}</Button>
    </>}>
        {editing
            ? <p className="ui-hint"><bdi>{clientName(editing.client, locale)}</bdi></p>
            : <Field label={t('statement_client')}>{p => (
                <Select {...p} value={clientId} onChange={e => setClientId(e.target.value)} options={[
                    { value: '', label: t('client_expense_choose_client') },
                    ...fees.clients.map(client => ({ value: client.id, label: clientName(client, locale) })),
                ]} />
            )}</Field>}
        <Field label={t('client_fee_amount')} error={touched && 'error' in parsed ? t('client_expense_fee_invalid') : undefined}>{p => (
            <TextInput {...p} name="amount" autoComplete="off" inputMode="decimal" value={amount}
                onChange={e => setAmount(e.target.value)} onBlur={() => setTouched(true)} />
        )}</Field>
        <Field label={t('client_fee_name')} error={nameProblem ? <span role="alert">{t(nameProblem.key).replace('{name}', nameProblem.typed)}</span> : undefined}>{p => (
            <NamePicker
                {...p}
                placeholder={t(namesFromList ? 'cost_name_from_list_placeholder' : 'expenses_purpose_placeholder')}
                value={name}
                onChange={v => { setNameProblem(null); setName(v) }}
                {...costNames}
                addLabel={t('lists_add_to_list')}
                failedLabel={t('lists_add_failed')}
                maxLength={EXPENSE_PURPOSE_MAX}
            />
        )}</Field>
        {!editing && <Field label={t('client_fee_every')}>{p => (
            <Select {...p} value={String(everyMonths)} onChange={e => setEveryMonths(Number(e.target.value) as FeeFrequency)}
                options={FEE_FREQUENCIES.map(n => ({ value: String(n), label: t(EVERY[n]) }))} />
        )}</Field>}
        <Field label={t('client_fee_day')} hint={t('client_fee_day_hint')}>{p => (
            <Select {...p} value={String(day)} onChange={e => setDay(Number(e.target.value))}
                options={Array.from({ length: FEE_LAST_DAY }, (_, i) => ({ value: String(i + 1), label: digits(i + 1, locale) }))} />
        )}</Field>
        {!editing && <>
            <Choice legend={t('client_fee_start')} name="start" value={start} onChange={setStart} options={[
                { value: 'current', label: t('client_fee_start_current') },
                { value: 'next', label: t('client_fee_start_next') },
            ]} />
            <p>{firstLine}</p>
            <p>{thenLine}</p>
        </>}
        <p className="ui-hint">{t(fees.approves ? 'client_fee_note_approves' : 'client_fee_note_records')}</p>
    </Dialog>
}

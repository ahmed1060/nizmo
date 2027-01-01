'use client'

import { Fragment, useRef, useState, type FormEvent } from 'react'
import useSWR from 'swr'
import { ArrowUUpLeftIcon } from '@phosphor-icons/react/ssr'
import { Button, CodeBoxes, Dialog, DialogActions, Field, TextArea } from '@/components/ui'
import { moneyIn } from '@/components/expenses/shared'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { monthLabel } from '@/lib/owners'
import { countOf, type CountWord } from '@/lib/plural'
import { ROLLBACK_REASON_MAX, type RollbackBack, type RollbackItem, type RollbackState } from '@/lib/rollback'
import { codeDigits, isCode } from '@/lib/security-forms'
import { fetcher, type SWRError } from '@/lib/swr-fetcher'
import type { TranslationKey } from '@/lib/translations'
import { useBusyAction } from '@/lib/useBusyAction'

/** How each thing that goes back with a month's payroll is counted (§7.85). */
const BACK_COUNT: Record<RollbackBack['what'], CountWord> = {
    PAYSLIPS: 'payslips', INSTALLMENTS: 'installments', DEBTS: 'debts', DEBTS_LEFT: 'debts', EXPENSES: 'expenses', SETTLEMENTS: 'settlements',
    DAYS: 'days', OVERTIME: 'days', SETTLEMENTS_PAID: 'settlements', EXPENSES_PAID: 'expenses',
}

type Entry = { id: string; action: string; rollback?: RollbackState | null }

/**
 * An entry's rollback, under its details in the audit log
 * (LATER_CHANGES_PLAN.md §7.66): the button where it can be done, the button
 * off and why where it can't as its item stands, or when it was and by whom.
 * Nothing on an act that has none.
 */
export function EntryRollback({ entry, onRollBack }: { entry: Entry; onRollBack: () => void }) {
    const { t, locale } = useLanguage()
    const { rollback } = entry
    if (!rollback) return null
    if (rollback.state === 'done') {
        const at = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(rollback.at))
        return <p className="ui-hint">{t(rollback.by ? 'rollback_done_by' : 'rollback_done').replace('{date}', at).replace('{name}', () => rollback.by ?? '')}</p>
    }
    const closed = rollback.state === 'closed'
    const why = `rollback-why-${entry.id}`
    return (
        <div className="ui-report-block">
            <Button size="sm" icon={ArrowUUpLeftIcon} disabled={closed} aria-describedby={closed ? why : undefined} onClick={onRollBack}>{t('rollback_button')}</Button>
            {closed && <p className="ui-hint" id={why}>{t(`rollback_closed_${rollback.why}` as TranslationKey)}</p>}
        </div>
    )
}

/**
 * Rolling one back: what it's about and what will happen, then a reason and
 * an authenticator code, both needed every time. The code isn't sent by
 * itself once its sixth digit is in, as elsewhere: the button says yes.
 */
export function RollbackDialog({ entry, onClose, onDone }: { entry: { id: string; action: string }; onClose: () => void; onDone: () => void }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const money = moneyIn(locale, t('egp'))
    const busy = useBusyAction()
    const url = `/api/admin/audit-logs/${entry.id}/rollback`
    // As it stands as the dialog opens, never as an earlier one left it.
    const { data, error } = useSWR(url, fetcher, { revalidateOnFocus: false, revalidateIfStale: true, dedupingInterval: 0 })
    const item: RollbackItem | undefined = data?.data
    const [reason, setReason] = useState('')
    const [code, setCode] = useState('')
    const [wrong, setWrong] = useState<{ reason?: string; code?: string }>({})
    const form = useRef<HTMLFormElement>(null)
    const close = () => { if (!busy.running) onClose() }
    const amiss = (problem: { reason?: string; code?: string }) => {
        setWrong(problem)
        // To the field it's under.
        form.current?.querySelector<HTMLElement>(`[name="${problem.reason ? 'rollback-reason' : 'code'}"]`)?.focus()
    }

    const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (!item || busy.running) return
        if (!reason.trim()) return amiss({ reason: t('rollback_reason_needed') })
        if (!isCode(code)) return amiss({ code: t('security_mfa_code_invalid') })
        setWrong({})
        void busy.run('rollback', async () => {
            const failed = t('rollback_failed')
            try {
                const res = await fetch(url, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ reason: reason.trim(), code: code.trim(), seenAt: item.seenAt }),
                })
                if (res.ok) {
                    showToast(t('rollback_success'), 'success')
                    onDone()
                    return
                }
                const text = await res.text()
                const said = apiErrorText(text, failed)
                const why = codeOf(text)
                if (why === 'ROLLBACK_CODE_WRONG' || why === 'ROLLBACK_CODE_TRIES') { setCode(''); return amiss({ code: said }) }
                if (why === 'ROLLBACK_REASON_NEEDED') return amiss({ reason: said })
                // Two-factor isn't set up: the step-up prompt has said so, with the way there.
                if (why === 'MFA_ENROL_REQUIRED') return
                showToast(said, 'error')
                // It isn't as it was shown: the list draws it again as it is.
                if (why?.startsWith('ROLLBACK_')) onDone()
            } catch {
                showToast(failed, 'error')
            }
        })
    }

    const act = t(`audit_action_${entry.action}` as TranslationKey)
    if (!item) return (
        <Dialog open onClose={onClose} title={t('rollback_title')} actions={<Button onClick={onClose}>{t('close')}</Button>}>
            <p role="status">{error ? (error as SWRError).info?.error ?? t('rollback_failed') : t('loading')}</p>
        </Dialog>
    )
    const name = (locale === 'ar' ? item.nameAr ?? item.name : item.name) ?? ''
    const intl = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const dayText = (date: string) => new Date(date).toLocaleDateString(intl, { timeZone: 'UTC', dateStyle: 'medium' })
    const timeText = (time: string) => new Date(`1970-01-01T${time}:00Z`).toLocaleTimeString(intl, { timeZone: 'UTC', timeStyle: 'short' })
    // What it is, then whose and when: each has only what it has.
    const what = [
        item.purpose, item.charges ? countOf(t, locale, item.charges, 'charges') : null, item.punches ? countOf(t, locale, item.punches, 'punches') : null,
        item.payslips ? countOf(t, locale, item.payslips, 'payslips') : null, item.paidOn ? t('rollback_paid_on').replace('{date}', dayText(item.paidOn)) : null,
        item.amount ? money(item.amount) : null, item.days ? countOf(t, locale, item.days, 'days') : null,
    ].filter((part): part is string => !!part)
    const when = [
        item.month ? monthLabel(item.month, locale) : null,
        item.date ? item.dateTo && item.dateTo !== item.date ? t('notice_client_statement_period').replace('{from}', dayText(item.date)).replace('{to}', dayText(item.dateTo)) : dayText(item.date) : null,
        item.time ? timeText(item.time) : null,
    ].filter((part): part is string => !!part)
    // A month's payroll says what goes back with it, each on a line (§7.85).
    const payroll = item.will === 'APPROVE_PAYROLL' || item.will === 'MARK_PAYROLL_PAID' ? item.will : null
    const back = item.back ?? []
    const line = (parts: string[]) => parts.map((part, i) => <Fragment key={i}>{i > 0 && t('list_separator')}<bdi>{part}</bdi></Fragment>)
    return (
        <Dialog open onClose={close} title={t('rollback_title')}>
            <form ref={form} className="ui-form" noValidate onSubmit={submit}>
                <div>
                    <p><strong>{act}</strong></p>
                    {what.length > 0 && <p>{line(what)}</p>}
                    <p className="ui-hint">{line([...(name ? [name] : []), ...when])}</p>
                </div>
                <p>{t(`rollback_will_${item.will}`).replaceAll('{name}', () => name)}{back.length > 0 && payroll && ` ${t(`rollback_with_${payroll}`)}`}</p>
                {back.length > 0 && <ul className="ui-dialog-list">{back.map(({ what: kind, n }) => (
                    <li key={kind}><strong>{t(`rollback_back_${kind}`)}</strong><br />{t(`rollback_back_${kind}_text`).replace('{count}', () => countOf(t, locale, n, BACK_COUNT[kind]))}</li>
                ))}</ul>}
                {payroll && (payroll === 'MARK_PAYROLL_PAID' || item.told) && (
                    <p>{[payroll === 'MARK_PAYROLL_PAID' && t('rollback_paid_out'), item.told && t(`rollback_told_${payroll}`)].filter(Boolean).join(' ')}</p>
                )}
                <Field label={t('rollback_reason')} hint={t('rollback_reason_hint')} error={wrong.reason}>{p => (
                    <TextArea {...p} name="rollback-reason" dir="auto" rows={2} maxLength={ROLLBACK_REASON_MAX} value={reason}
                        onChange={e => { setReason(e.target.value); setWrong(({ code: kept }) => ({ code: kept })) }} />
                )}</Field>
                <Field label={t('step_up_code')} error={wrong.code}>{p => (
                    <CodeBoxes field={p} name="code" autoSend={false} value={code} checking={busy.running} error={wrong.code ?? null}
                        onChange={value => { setCode(codeDigits(value)); setWrong(({ reason: kept }) => ({ reason: kept })) }} />
                )}</Field>
                <DialogActions>
                    <Button onClick={close} disabled={busy.running}>{t('cancel')}</Button>
                    <Button type="submit" variant="danger" busy={busy.running}>{t('rollback_button')}</Button>
                </DialogActions>
            </form>
        </Dialog>
    )
}

/** A refusal's code, beside its sentence. */
function codeOf(text: string): string | null {
    try {
        const code = JSON.parse(text)?.code
        return typeof code === 'string' ? code : null
    } catch {
        return null
    }
}

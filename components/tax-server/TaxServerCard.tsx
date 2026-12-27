'use client'

import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import useSWR from 'swr'
import { HardDrivesIcon, HourglassIcon, KeyIcon, ProhibitIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { Button, ButtonLink, Card, Dialog, DialogActions, EmptyState, Field, GuideLink, Row, RowMenu, StatusBadge, TextInput, TotalTiles, type StatusTone } from '@/components/ui'
import { focusFirstWrong } from '@/components/attendance-calendar/focus'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { notMatchedHref, taxRunHref, taxServerApi } from '@/lib/client-message-pages'
import { countOf } from '@/lib/plural'
import { fetcher, type SWRError } from '@/lib/swr-fetcher'
import { useViewer } from '@/lib/useCan'
import { can } from '@/lib/permissions/can'
import { taxGuideHref } from '@/lib/tax-server/setup-guide'
import type { TaxServerHealth } from '@/lib/tax-server/health'
import type { TranslationKey } from '@/lib/translations'
import { useNow } from '@/lib/useNow'
import { localDay } from '@/lib/useWhen'

/**
 * The office's tax server on the Client portal tab (TAX_SERVER_PLAN.md):
 * Nizmo's program on a computer in the office, added here and connected by
 * typing the one-time code shown here into it, as a fingerprint agent is
 * (AttendanceTerminalsPanel). A company has one, so its row stands alone,
 * and Add the server is there only while there is none.
 *
 * Shown only to whoever may set it up, who may change everything in it: the
 * server answers 404 to anyone else.
 */

type Server = {
    id: string; name: string; health: TaxServerHealth; codeExpiresAt: string | null
    hostname: string | null; version: string | null; lastSentAt: string | null
    /** Its last run, as its clients stand now; none before the first one ends. */
    run?: { updated: number; unfinished: number; notMatched: number } | null
}
/** A code, held only while its dialog is open. */
type Shown = { name: string; code: string; expiresAt: string | null }

const TONE: Record<TaxServerHealth, StatusTone> = { WAITING: 'waiting', CONNECTED: 'good', PROBLEMS: 'waiting', SILENT: 'problem' }

export default function TaxServerCard({ companyId, superAdmin }: { companyId: string; superAdmin: boolean }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const now = useNow()
    const viewer = useViewer()
    // Matching is updating tax positions, which setting the server up doesn't give.
    const matches = superAdmin || (!!viewer && can(viewer, 'tax.manage', { companyId }))
    // The company named, for the Super Admin; their own, which the server reads, for its people.
    const url = taxServerApi(superAdmin ? companyId : null)
    // Refreshed while the page is open: pairing it on the office's computer shows here.
    const { data, error, isValidating, mutate } = useSWR<{ data: { server: Server | null } }>(url, fetcher, { refreshInterval: 60_000 })
    const [adding, setAdding] = useState(false)
    const [shown, setShown] = useState<Shown | null>(null)
    const [revoking, setRevoking] = useState<Server | null>(null)
    const [busy, setBusy] = useState(false)
    // One change at a time: each new code replaces the last.
    const inFlight = useRef(false)

    const status = (error as SWRError | undefined)?.status
    // Not this person's to set up any more: nothing here.
    if (error && (status === 403 || status === 404)) return null

    const server = data?.data.server
    const intl = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const time = (iso: string) => new Date(iso).toLocaleTimeString(intl, { hour: 'numeric', minute: '2-digit', hour12: true })

    /** Sends one change, then reloads; the server's refusal is shown as it said it. */
    const send = async (path: string, init: RequestInit, done: TranslationKey, then: (body: { server?: Server; code?: string }) => void) => {
        if (inFlight.current) return
        inFlight.current = true
        setBusy(true)
        try {
            const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...init })
            const text = await res.text()
            if (!res.ok) {
                showToast(apiErrorText(text, t('error_generic')), 'error')
                // Another tab may have added, moved or revoked it since.
                if (res.status === 404 || res.status === 409) void mutate()
                return
            }
            showToast(t(done), 'success')
            then(JSON.parse(text).data)
            void mutate()
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            inFlight.current = false
            setBusy(false)
        }
    }
    const showCode = (body: { server?: Server; code?: string }) => {
        if (body.server && body.code) setShown({ name: body.server.name, code: body.code, expiresAt: body.server.codeExpiresAt })
    }
    const newCode = (s: Server) => send(`/api/company-messages/server/${encodeURIComponent(s.id)}/code`, { method: 'POST' }, 'tax_server_code_issued', showCode)

    /** When it last sent: the time for today, the date before, and how long ago once that's too long. */
    const lastSent = (s: Server) => {
        if (!s.lastSentAt) return t('tax_server_never_sent')
        const days = localDay(now) - localDay(Date.parse(s.lastSentAt))
        if (days < 1) return t('tax_server_sent_today').replace('{time}', time(s.lastSentAt))
        const date = new Date(s.lastSentAt).toLocaleDateString(intl, { day: 'numeric', month: 'long', year: 'numeric' })
        return s.health === 'SILENT'
            ? t('tax_server_sent_ago').replace('{date}', date).replace('{days}', countOf(t, locale, days, 'days'))
            : t('tax_server_sent_on').replace('{date}', date)
    }
    /** The computer it's on and its version, each left to right and never translated. */
    const computer = (s: Server): ReactNode => {
        if (!s.hostname) return null
        const parts = t(s.version ? 'tax_server_computer_version' : 'tax_server_computer').split(/(\{pc\}|\{version\})/)
        return <span>{parts.map((p, i) => p === '{pc}' ? <bdi key={i} dir="ltr" translate="no">{s.hostname}</bdi> : p === '{version}' ? <bdi key={i} dir="ltr" translate="no">{s.version}</bdi> : p)}</span>
    }

    return (
        <Card title={t('tax_server_title')} subtitle={t('tax_server_hint')}
            titleAside={<GuideLink label={t('tax_guide_button')} href={taxGuideHref(companyId, superAdmin)} />}>
            {/* A refresh that failed after it loaded keeps what's here, and says so. */}
            {error && server !== undefined && <p className="ui-card-note" role="status">{t('ui_refresh_failed')} <Button size="sm" busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button></p>}
            {server === undefined ? (
                error ? (
                    <EmptyState icon={WarningCircleIcon} title={t('tax_server_load_failed')} detail={(error as SWRError).info?.error}
                        action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
                ) : (
                    <div role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
                )
            ) : server === null ? (
                <EmptyState icon={HardDrivesIcon} title={t('tax_server_none')} detail={t('tax_server_none_hint')}
                    action={<Button variant="primary" onClick={() => setAdding(true)}>{t('tax_server_add')}</Button>} />
            ) : (
                <ul className="ui-rows ui-rows-flush" aria-label={t('tax_server_title')}>
                    <Row
                        title={<><bdi>{server.name}</bdi>{' '}<StatusBadge tone={TONE[server.health]}>{t(`tax_server_health_${server.health}`)}</StatusBadge></>}
                        detail={server.health === 'WAITING' ? t('tax_server_waiting_hint') : <span>{lastSent(server)}{server.health === 'SILENT' && ` ${t('tax_server_silent_hint')}`}{server.health === 'PROBLEMS' && server.run && `. ${countOf(t, locale, server.run.unfinished, 'run_kept')}`}</span>}
                        note={server.health === 'WAITING' ? null : computer(server)}
                        end={<>
                            {server.health === 'WAITING' && <Button size="sm" busy={busy} onClick={() => { void newCode(server) }}>{t('tax_server_new_code')}</Button>}
                            {server.health === 'PROBLEMS' && <ButtonLink size="sm" href={taxRunHref(companyId, superAdmin)}>{t('tax_server_problems_open')}</ButtonLink>}
                            <RowMenu label={t('ui_more_actions_for').replace('{name}', server.name)} tooltip={t('ui_more_actions')} items={[
                                ...(server.health === 'WAITING' ? [] : [{ key: 'move', label: t('tax_server_move'), icon: KeyIcon, disabled: busy, onSelect: () => { void newCode(server) } }]),
                                { key: 'revoke', label: t('tax_server_revoke'), icon: ProhibitIcon, danger: true, onSelect: () => setRevoking(server) },
                            ]} />
                        </>}
                    />
                </ul>
            )}
            {server?.run && (
                <TotalTiles items={[
                    { label: t('tax_server_tile_updated'), value: server.run.updated.toLocaleString(intl) },
                    { label: t('tax_server_tile_unfinished'), value: server.run.unfinished.toLocaleString(intl) },
                    {
                        label: t('tax_server_tile_not_matched'), value: server.run.notMatched.toLocaleString(intl),
                        action: matches && server.run.notMatched > 0 && <ButtonLink size="sm" href={notMatchedHref(superAdmin ? companyId : null)}>{t('tax_server_match')}</ButtonLink>,
                    },
                ]} />
            )}

            {adding && (
                <NameDialog busy={busy} onClose={() => setAdding(false)} onSubmit={name => send('/api/company-messages/server',
                    { method: 'POST', body: JSON.stringify({ ...(superAdmin && { companyId }), name }) }, 'tax_server_added', body => { setAdding(false); showCode(body) })} />
            )}
            {shown && <CodeDialog shown={shown} time={time} onClose={() => { setShown(null); void mutate() }} />}
            {/* It can't be taken back, only added again: asked about first. */}
            <Dialog
                open={!!revoking}
                onClose={() => { if (!busy) setRevoking(null) }}
                title={t('tax_server_revoke_title').replace('{name}', revoking?.name ?? '')}
                actions={<>
                    <Button onClick={() => setRevoking(null)} disabled={busy}>{t('cancel')}</Button>
                    <Button variant="danger" busy={busy} onClick={() => { if (revoking) void send(`/api/company-messages/server/${encodeURIComponent(revoking.id)}`, { method: 'DELETE' }, 'tax_server_revoked', () => setRevoking(null)) }}>{t('tax_server_revoke')}</Button>
                </>}
            >
                <p>{t('tax_server_revoke_body')}</p>
            </Dialog>
        </Card>
    )
}

function NameDialog({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (name: string) => Promise<void> }) {
    const { t } = useLanguage()
    const formRef = useRef<HTMLFormElement>(null)
    const [name, setName] = useState('')
    const [error, setError] = useState<string | undefined>()
    const submit = async (e: FormEvent) => {
        e.preventDefault()
        if (!name.trim()) { setError(t('tax_server_name_required')); focusFirstWrong(formRef.current); return }
        await onSubmit(name.trim())
    }
    return (
        <Dialog open onClose={() => { if (!busy) onClose() }} title={t('tax_server_add_title')}>
            <form ref={formRef} className="ui-form" noValidate onSubmit={submit}>
                <Field label={t('tax_server_name')} hint={t('tax_server_name_hint')} error={error}>{p => (
                    <TextInput {...p} name="name" autoComplete="off" maxLength={80} value={name} onChange={e => { setName(e.target.value); setError(undefined) }} />
                )}</Field>
                <DialogActions>
                    <Button onClick={onClose} disabled={busy}>{t('cancel')}</Button>
                    <Button type="submit" variant="primary" busy={busy}>{t('tax_server_add')}</Button>
                </DialogActions>
            </form>
        </Dialog>
    )
}

/** The one-time code to type into the program on the office's server, shown once. */
export function CodeDialog({ shown, time, onClose }: { shown: Shown; time: (iso: string) => string; onClose: () => void }) {
    const { t } = useLanguage()
    return (
        <Dialog open onClose={onClose} title={t('tax_server_code_title').replace('{name}', shown.name)}
            actions={<Button variant="primary" onClick={onClose}>{t('tax_server_done')}</Button>}>
            <p>{t('tax_server_code_hint')}</p>
            {/* Typed as shown: left to right, and never translated by the page. */}
            <p className="ui-code" dir="ltr" translate="no">{shown.code}</p>
            {shown.expiresAt && <p className="ui-hint">{t('tax_server_code_expires').replace('{time}', time(shown.expiresAt))}</p>}
            <p className="ui-hint">{t('tax_server_code_once')}</p>
        </Dialog>
    )
}

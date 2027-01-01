'use client'

import { useId } from 'react'
import useSWR from 'swr'
import { BellSlashIcon, HourglassIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { Button, Card, EmptyState, Field, Page, PageHeader, Row, Rows, Section, Select } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { deviceKindsFor } from '@/lib/device-kinds'
import type { DEVICE_KINDS } from '@/lib/device-notice'
import { useThisDevice } from '@/lib/device-notices-client'
import type { DeviceChoices } from '@/lib/device-timing'
import { useFeatures } from '@/lib/features/useFeatures'
import { fetcher } from '@/lib/swr-fetcher'
import type { TranslationKey } from '@/lib/translations'
import { useBusyAction } from '@/lib/useBusyAction'
import { useCan, useViewer } from '@/lib/useCan'
import { ThisDeviceCard } from './ThisDeviceCard'

export const DEVICES_API = '/api/notice-devices'

type Device = { id: string; label: string | null; lastUsedAt: string }
type Settings = { data: { offered: false } | { offered: true; publicKey: string; devices: Device[]; choices: DeviceChoices; payslips: boolean; reports: boolean } }

const KIND: Record<(typeof DEVICE_KINDS)[number], { label: TranslationKey; hint: TranslationKey }> = {
    ASSIGNED_WORK: { label: 'device_kind_assigned', hint: 'device_kind_assigned_hint' },
    DECISIONS: { label: 'device_kind_decisions', hint: 'device_kind_decisions_hint' },
    RESULTS: { label: 'device_kind_results', hint: 'device_kind_results_hint' },
    ATTENDANCE: { label: 'device_kind_attendance', hint: 'device_kind_attendance_hint' },
    PAYROLL: { label: 'device_kind_payroll', hint: 'device_kind_payroll_hint' },
    REPORTS: { label: 'device_kind_reports', hint: 'device_kind_reports_hint' },
    SYSTEM: { label: 'device_kind_system', hint: 'device_kind_system_hint' },
}

/** A time of day as minutes from midnight, in the page's words: 10:00 pm, ١٠:٠٠ م. */
export const timeOfDay = (minutes: number, locale: string) =>
    new Date(minutes * 60_000).toLocaleTimeString(locale === 'ar' ? 'ar-EG' : 'en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' })

/** On the hour, with whatever is chosen now; never the other end's, as hours that end as they start aren't any. */
export const hoursFor = (chosen: number, other: number) =>
    [...new Set([...Array.from({ length: 24 }, (_, h) => h * 60), chosen])].filter(m => m !== other).sort((a, b) => a - b)

/**
 * What reaches somebody's phones and computers with the site closed, and
 * when (LATER_CHANGES_PLAN.md §7.76): this device, the kinds, the quiet hours
 * and their other devices. Each change is saved as it's made.
 */
export default function DeviceNoticeSettings() {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const quietField = useId()
    const viewer = useViewer()
    const { can } = useCan()
    const { has } = useFeatures()
    const action = useBusyAction()
    const { data, error, isValidating, mutate } = useSWR<Settings>(DEVICES_API, fetcher)
    const { data: here } = useThisDevice(DEVICES_API)
    const settings = data?.data

    const save = (next: DeviceChoices) => action.run('choices', async () => {
        if (!settings?.offered) return
        const shown = (choices: DeviceChoices): Settings => ({ data: { ...settings, choices } })
        await mutate(shown(next), { revalidate: false })
        const res = await fetch('/api/notice-choices', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) }).catch(() => null)
        if (res?.ok) return
        await mutate(shown(settings.choices), { revalidate: false })
        showToast(res ? apiErrorText(await res.text(), t('error_generic')) : t('error_generic'), 'error')
    })
    const remove = (device: Device) => action.run(device.id, async () => {
        const res = await fetch(`${DEVICES_API}/${device.id}`, { method: 'DELETE' }).catch(() => null)
        if (!res?.ok) showToast(t('error_generic'), 'error')
        await mutate()
    })

    const header = <PageHeader title={t('device_notices_settings')} subtitle={t('device_notices_subtitle')} />
    if (!settings) {
        return (
            <Page>
                {header}
                {error
                    ? <div className="ui-panel"><EmptyState icon={WarningCircleIcon} title={t('device_notices_load_failed')} action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} /></div>
                    : <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>}
            </Page>
        )
    }
    if (!settings.offered) return <Page>{header}<div className="ui-panel"><EmptyState icon={BellSlashIcon} title={t('device_notices_not_offered')} /></div></Page>

    const { choices } = settings
    const others = settings.devices.filter(d => d.id !== here?.id)
    const day = (iso: string) => new Date(iso).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    // Kept as the server found it, "Chrome on Windows", and said in the page's language.
    const nameOf = ({ label }: Device) => {
        const [browser, system] = label?.split(' on ') ?? []
        return !browser ? t('security_device_unknown') : system ? t('device_notices_browser_on').replace('{browser}', browser).replace('{system}', system) : browser
    }
    const hour = (label: TranslationKey, field: 'quietFrom' | 'quietTo', other: number) => (
        <Field label={t(label)}>
            {control => <Select {...control} value={String(choices[field])} disabled={action.running} onChange={e => { void save({ ...choices, [field]: Number(e.target.value) }) }}
                options={hoursFor(choices[field], other).map(m => ({ value: String(m), label: timeOfDay(m, locale) }))} />}
        </Field>
    )

    return (
        <Page>
            {header}
            <ThisDeviceCard api={DEVICES_API} publicKey={settings.publicKey} onChanged={() => { void mutate() }} />
            <Card title={t('device_notices_kinds')}>
                <fieldset className="ui-choices" aria-label={t('device_notices_kinds')}>
                    {deviceKindsFor({ superAdmin: viewer?.role === 'SUPER_ADMIN', payslips: settings.payslips, reports: settings.reports, can, has }).map(kind => (
                        <label key={kind} className="ui-choice ui-choice-top">
                            <input className="ui-check" type="checkbox" checked={!choices.kindsOff.includes(kind)} disabled={action.running}
                                onChange={e => { void save({ ...choices, kindsOff: e.target.checked ? choices.kindsOff.filter(k => k !== kind) : [...choices.kindsOff, kind] }) }} />
                            <span className="ui-choice-text">{t(KIND[kind].label)}<span className="ui-hint">{t(KIND[kind].hint)}</span></span>
                        </label>
                    ))}
                </fieldset>
            </Card>
            <Card title={t('device_notices_quiet')}>
                <label className="ui-choice" htmlFor={quietField}>
                    <input className="ui-check" id={quietField} type="checkbox" checked={choices.quietOn} disabled={action.running}
                        aria-describedby={`${quietField}-hint`} onChange={e => { void save({ ...choices, quietOn: e.target.checked }) }} />
                    {t('device_notices_quiet_on')}
                </label>
                {choices.quietOn && (
                    <div className="ui-quiet-hours">
                        {hour('device_notices_quiet_from', 'quietFrom', choices.quietTo)}
                        {hour('device_notices_quiet_to', 'quietTo', choices.quietFrom)}
                    </div>
                )}
                <p className="ui-hint" id={`${quietField}-hint`}>{t('device_notices_quiet_hint')}</p>
            </Card>
            {others.length > 0 && (
                <Section title={t('device_notices_others')}>
                    <Rows label={t('device_notices_others')}>
                        {others.map(device => (
                            <Row key={device.id} title={nameOf(device)} detail={t('security_device_last_used').replace('{date}', day(device.lastUsedAt))}
                                end={<Button size="sm" variant="quiet" busy={!!action.is(device.id)} disabled={action.running}
                                    aria-label={t('security_device_remove_named').replace('{device}', nameOf(device))} onClick={() => { void remove(device) }}>{t('remove')}</Button>} />
                        ))}
                    </Rows>
                </Section>
            )}
        </Page>
    )
}

'use client'

import { useState, type FormEvent } from 'react'
import useSWR from 'swr'
import { HourglassIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { Button, Card, Choice, EmptyState } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { taxNoticeSettingsApi } from '@/lib/client-message-pages'
import { nameIn } from '@/lib/names'
import { fetcher, type SWRError } from '@/lib/swr-fetcher'
import type { TaxNoticeSettings, TaxNoticeSettingsAnswer } from '@/lib/tax-notice-settings'
import { NOTICE_KINDS } from '@/lib/tax-notices'
import { useReportUnsaved } from '@/lib/useUnsavedChanges'

/**
 * What reaches clients from the Tax Authority by itself, on the Notifications
 * tab (TAX_SERVER_PLAN.md §5): a choice for each kind. Its owner's to change,
 * or the Admins' while it has none; other Admins see what's chosen, and who
 * changes it.
 */
export default function TaxNoticeSettingsCard({ companyId, superAdmin }: { companyId: string; superAdmin: boolean }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    // The company named, for the Super Admin; their own, which the server reads, for its people.
    const scope = superAdmin ? companyId : null
    const { data, error, isValidating, mutate } = useSWR<{ data: TaxNoticeSettingsAnswer }>(taxNoticeSettingsApi(scope), fetcher)
    const kept = data?.data
    // What's picked and not saved yet.
    const [picked, setPicked] = useState<Partial<TaxNoticeSettings>>({})
    const [saving, setSaving] = useState(false)
    const dirty = !!kept && NOTICE_KINDS.some(kind => picked[kind] !== undefined && picked[kind] !== kept.automatic[kind])
    useReportUnsaved('tax-notices', dirty)

    const save = async (e: FormEvent) => {
        e.preventDefault()
        if (!kept) return
        setSaving(true)
        try {
            const res = await fetch(taxNoticeSettingsApi(scope), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...kept.automatic, ...picked }) })
            const text = await res.text()
            if (!res.ok) {
                // An owner may have been named since the page opened.
                if (res.status === 403) { setPicked({}); void mutate() }
                return showToast(apiErrorText(text, t('error_generic')), 'error')
            }
            // As the server kept it.
            await mutate(JSON.parse(text), { revalidate: false })
            setPicked({})
            showToast(t('settings_saved_success'), 'success')
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card title={t('tax_notice_settings_title')} subtitle={t('tax_notice_settings_hint')}>
            {!kept ? (
                error ? (
                    <EmptyState icon={WarningCircleIcon} title={t('settings_load_failed')} detail={(error as SWRError).info?.error}
                        action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
                ) : (
                    <div role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
                )
            ) : (
                <form className="ui-form ui-form-wide" onSubmit={save}>
                    {!kept.mayChange && <p className="ui-tinted-note">{t('tax_notice_settings_owners').replace('{owners}', () => new Intl.ListFormat(locale === 'ar' ? 'ar' : 'en', { type: 'conjunction' }).format(kept.owners.map(owner => nameIn(locale, { en: owner.name, ar: owner.nameAr }))))}</p>}
                    <ul className="ui-rows ui-side-choices">
                        {NOTICE_KINDS.map(kind => (
                            <li key={kind}>
                                <div className="ui-row">
                                    <div className="ui-row-main">
                                        <div className="ui-item-title">{t(`tax_notice_settings_${kind}`)}</div>
                                        <div className="ui-item-detail">{t(`tax_notice_settings_${kind}_hint`)}</div>
                                    </div>
                                    <div className="ui-row-end">
                                        <Choice<'automatic' | 'staff'> legend={<span className="ui-visually-hidden">{t(`tax_notice_settings_${kind}`)}</span>} name={`tax-notices-${kind}`}
                                            value={(picked[kind] ?? kept.automatic[kind]) ? 'automatic' : 'staff'} onChange={value => setPicked(was => ({ ...was, [kind]: value === 'automatic' }))}
                                            options={(['automatic', 'staff'] as const).map(value => ({ value, label: t(`tax_notice_settings_${value}`), disabled: saving || !kept.mayChange }))} />
                                    </div>
                                </div>
                            </li>
                        ))}
                    </ul>
                    {kept.mayChange && <div className="ui-card-actions"><Button type="submit" variant="primary" busy={saving} disabled={!dirty}>{t('save')}</Button></div>}
                    <p className="ui-hint">{t('tax_notice_settings_foot')}</p>
                </form>
            )}
        </Card>
    )
}

'use client'

import { useState, type FormEvent } from 'react'
import useSWR from 'swr'
import { HourglassIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { Button, Card, Choice, EmptyState } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { taxSourceApi } from '@/lib/client-message-pages'
import { fetcher, type SWRError } from '@/lib/swr-fetcher'

const SOURCES = ['BOOKMARK', 'OFFICE_SERVER'] as const
type Source = (typeof SOURCES)[number]

/**
 * Where clients' tax claims come from, first on the Client portal tab
 * (TAX_SERVER_PLAN.md): the file staff upload, or the office's tax server.
 * One at a time, saved as the other settings are.
 */
export default function TaxSourceCard({ companyId, superAdmin }: { companyId: string; superAdmin: boolean }) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    // The company named, for the Super Admin; their own, which the server reads, for its people.
    const scope = superAdmin ? companyId : null
    const { data, error, isValidating, mutate } = useSWR<{ data: { source: Source } }>(taxSourceApi(scope), fetcher)
    const kept = data?.data.source
    // What's picked and not saved yet.
    const [picked, setPicked] = useState<Source | null>(null)
    const [saving, setSaving] = useState(false)
    const source = picked ?? kept

    const save = async (e: FormEvent) => {
        e.preventDefault()
        setSaving(true)
        try {
            const res = await fetch(taxSourceApi(scope), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source }) })
            const text = await res.text()
            if (!res.ok) return showToast(apiErrorText(text, t('error_generic')), 'error')
            // As the server kept it.
            await mutate(JSON.parse(text), { revalidate: false })
            setPicked(null)
            showToast(t('settings_saved_success'), 'success')
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card title={t('tax_source_title')} subtitle={t('tax_source_hint')}>
            {source === undefined ? (
                error ? (
                    <EmptyState icon={WarningCircleIcon} title={t('tax_source_load_failed')} detail={(error as SWRError).info?.error}
                        action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
                ) : (
                    <div role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
                )
            ) : (
                <form className="ui-form" onSubmit={save}>
                    {/* The card's title names the group for the eye. */}
                    <Choice legend={<span className="ui-visually-hidden">{t('tax_source_title')}</span>} name="taxClaimsSource" value={source} onChange={setPicked}
                        options={SOURCES.map(s => ({ value: s, label: t(`tax_source_${s}`), hint: t(`tax_source_${s}_hint`), disabled: saving }))} />
                    <div className="ui-card-actions">
                        <Button type="submit" variant="primary" busy={saving} disabled={source === kept}>{t('save')}</Button>
                    </div>
                </form>
            )}
        </Card>
    )
}

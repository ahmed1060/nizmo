'use client'

import { useState, type FormEvent } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { useReportUnsaved } from '@/lib/useUnsavedChanges'
import { Button, Card, Choice } from '@/components/ui'

type Shown = 'all' | 'points'

/**
 * What people see of their own ratings (LATER_CHANGES_PLAN.md §7.6; DESIGN.md
 * §5.5, Rating finished work), on Company settings' General tab: their
 * points with the tags and the note, as it starts, or their points only.
 * Whoever may rate the work sees all of it either way.
 */
export default function RatingsShownCard({ companyId, detailsShown, readOnly, onSaved }: {
    companyId: string
    detailsShown: boolean
    /** Shown, not changed: someone who may only look at the tab. */
    readOnly: boolean
    onSaved: (next: { ratingDetailsShown: boolean }) => void
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const saved: Shown = detailsShown ? 'all' : 'points'
    const [picked, setPicked] = useState<Shown | null>(null)
    const [saving, setSaving] = useState(false)
    const value = picked ?? saved
    const dirty = value !== saved
    useReportUnsaved('ratings-shown', dirty)

    const save = async (e: FormEvent) => {
        e.preventDefault()
        if (!dirty || saving) return
        setSaving(true)
        try {
            const res = await fetch('/api/company-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId, tab: 'general', ratingDetailsShown: value === 'all' }),
            })
            if (!res.ok) {
                showToast(apiErrorText(await res.text(), t('error_generic')), 'error')
                return
            }
            onSaved({ ratingDetailsShown: value === 'all' })
            setPicked(null)
            showToast(t('settings_saved_success'), 'success')
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card title={t('settings_ratings_title')}>
            <form onSubmit={save} noValidate>
                <Choice<Shown>
                    legend={t('settings_ratings_question')}
                    name={`${companyId}-ratings-shown`}
                    value={value}
                    onChange={setPicked}
                    options={[
                        { value: 'all', label: t('settings_ratings_all'), disabled: readOnly },
                        { value: 'points', label: t('settings_ratings_points'), disabled: readOnly },
                    ]}
                />
                {!readOnly && (
                    <div className="ui-card-actions">
                        <Button type="submit" variant="primary" busy={saving} disabled={!dirty}>{t('save')}</Button>
                    </div>
                )}
            </form>
        </Card>
    )
}

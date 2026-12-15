'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Button, Card, Field, PasswordInput, PasswordRules } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { firstError } from '@/lib/form-errors'
import { PASSWORD_MAX, newPasswordErrors } from '@/lib/new-password-form'
import { passwordRulesMistake, refusedPasswordRules, type PasswordRuleOrCurrent } from '@/lib/password-rules'
import { ownPasswordRefusal } from '@/lib/profile-password'
import { useViewer } from '@/lib/useCan'
import type { TranslationKey } from '@/lib/translations'

const FIELDS = ['currentPassword', 'newPassword', 'confirmPassword'] as const
type PasswordField = (typeof FIELDS)[number]

/**
 * Change password in Security settings (LATER_CHANGES_PLAN.md §7.60): the
 * current password, then the new one twice, with the list of its rules under
 * it ticked as they're met, as the first sign-in's change and Forgot your
 * password have. Saved through the same route as the profile's own password
 * (app/api/users, PR 229), which checks the current one and the rules again:
 * this session stays signed in, and the account's others end.
 */
export function PasswordCard() {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const viewer = useViewer()

    const empty: Record<PasswordField, string> = { currentPassword: '', newPassword: '', confirmPassword: '' }
    const [typed, setTyped] = useState(empty)
    const [fieldErrors, setFieldErrors] = useState<Partial<Record<PasswordField, string>>>({})
    const [error, setError] = useState('')
    const [saving, setSaving] = useState(false)
    const [refusedRules, setRefusedRules] = useState<PasswordRuleOrCurrent[]>([])
    const [tried, setTried] = useState(false)
    const [focusOn, setFocusOn] = useState<{ field: PasswordField; n: number } | null>(null)

    // Once the fields can take it again: a disabled field can't be focused.
    useEffect(() => {
        if (!focusOn || saving) return
        document.querySelector<HTMLElement>(`[data-password-card] [name="${focusOn.field}"]`)?.focus()
    }, [focusOn, saving])

    const focus = (field: PasswordField) => setFocusOn(f => ({ field, n: (f?.n ?? 0) + 1 }))
    const type = (field: PasswordField) => (value: string) => {
        setTyped(now => ({ ...now, [field]: value }))
        if (fieldErrors[field]) setFieldErrors(now => ({ ...now, [field]: undefined }))
        if (field !== 'confirmPassword') setRefusedRules([])
    }

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault()
        setError('')
        setTried(true)
        const wrong: Partial<Record<PasswordField, TranslationKey>> = { ...newPasswordErrors(typed) }
        if (!typed.currentPassword) wrong.currentPassword = 'security_password_current_needed'
        if (Object.keys(wrong).length > 0) {
            const errors = Object.fromEntries(Object.entries(wrong).map(([field, key]) => [field, t(key)]))
            setFieldErrors(errors)
            const first = firstError(errors, FIELDS) as PasswordField | null
            if (first) focus(first)
            return
        }
        setFieldErrors({})
        setSaving(true)
        try {
            const res = await fetch('/api/users', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: viewer?.id, password: typed.newPassword, currentPassword: typed.currentPassword }),
            })
            if (!res.ok) {
                // The server's answers are in English, with codes said here in the reader's language.
                const text = await res.text()
                let answer: { code?: string } | null = null
                try { answer = JSON.parse(text) } catch { /* not JSON: said as it came */ }
                const rules = refusedPasswordRules(answer)
                if (rules) {
                    setRefusedRules(rules)
                    setFieldErrors({ newPassword: t(passwordRulesMistake(rules)) })
                    focus('newPassword')
                } else if (answer?.code === 'CURRENT_PASSWORD_WRONG') {
                    setFieldErrors({ currentPassword: t('incorrect_password') })
                    focus('currentPassword')
                } else {
                    const refused = ownPasswordRefusal(answer)
                    setError(refused ? t(refused) : apiErrorText(text, t('change_password_failed')))
                }
                setSaving(false)
                return
            }
            showToast(t('change_password_done'), 'success')
            setTyped(empty)
            setTried(false)
            setSaving(false)
        } catch {
            setError(t('change_password_failed'))
            setSaving(false)
        }
    }

    return (
        <Card title={t('security_password_title')} subtitle={t('security_password_subtitle')}>
            <form onSubmit={handleSubmit} noValidate className="ui-form" data-password-card>
                <Field label={t('security_password_current')} error={fieldErrors.currentPassword}>{p => (
                    <PasswordInput {...p} name="currentPassword" autoComplete="current-password" value={typed.currentPassword} disabled={saving}
                        onChange={e => type('currentPassword')(e.target.value)} />
                )}</Field>
                <Field label={t('change_password_new')} error={fieldErrors.newPassword}>{p => (
                    <PasswordInput {...p} name="newPassword" autoComplete="new-password" maxLength={PASSWORD_MAX} value={typed.newPassword} disabled={saving}
                        onChange={e => type('newPassword')(e.target.value)} />
                )}</Field>
                <PasswordRules password={typed.newPassword} current={typed.currentPassword} refused={refusedRules} tried={tried} />
                <Field label={t('change_password_confirm')} error={fieldErrors.confirmPassword}>{p => (
                    <PasswordInput {...p} name="confirmPassword" autoComplete="new-password" maxLength={PASSWORD_MAX} value={typed.confirmPassword} disabled={saving}
                        onChange={e => type('confirmPassword')(e.target.value)} />
                )}</Field>

                {error && <p className="ui-error" role="alert">{error}</p>}
                <div className="ui-form-actions">
                    <Button type="submit" variant="primary" busy={saving}>{t('change_password_save')}</Button>
                </div>
            </form>
        </Card>
    )
}

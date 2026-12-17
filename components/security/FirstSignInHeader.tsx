'use client'

import { useState } from 'react'
import { signOut } from 'next-auth/react'
import { SignOutIcon } from '@phosphor-icons/react/ssr'
import { Button, PageHeader } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'

/**
 * The header of the first sign-in's two steps (LATER_CHANGES_PLAN.md §7.60):
 * first the email is verified, then a password is chosen, each page saying
 * which step it is above its title. Nothing else in the app opens until
 * both are done (proxy.ts), so each has a way to sign out, for someone who
 * signed in on another's computer, or with the wrong account.
 */
export function FirstSignInHeader({ step, title, subtitle }: { step: 1 | 2; title: string; subtitle?: string }) {
    const { t } = useLanguage()
    const [leaving, setLeaving] = useState(false)
    const leave = async () => {
        setLeaving(true)
        await signOut({ redirect: false })
        // Loaded afresh, as the gate (proxy.ts) would otherwise answer from what the app kept.
        window.location.replace('/login')
    }
    return (
        <PageHeader
            overline={t(step === 1 ? 'first_login_step_email' : 'first_login_step_password')}
            title={title}
            subtitle={subtitle}
            action={<Button variant="secondary" icon={SignOutIcon} busy={leaving} onClick={leave}>{t('sign_out')}</Button>}
        />
    )
}

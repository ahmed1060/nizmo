'use client'

import { Columns, Page, PageHeader } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useViewer } from '@/lib/useCan'
import EmailSection from '@/components/security/EmailSection'
import { FirstSignInHeader } from '@/components/security/FirstSignInHeader'
import { TrustedDevices, TwoFactorCard } from '@/components/security/MfaSection'
import { PasswordCard } from '@/components/security/PasswordCard'

/**
 * Email and two-factor authentication on one screen — both answers to "how do
 * I get into this account", which is why they were never really two settings.
 *
 * The page has two states, and the difference is not cosmetic.
 *
 * Unverified: this is a gate. proxy.ts redirects every dashboard route here
 * until the address is confirmed, so it shows the email alone, under a page
 * header that says what it's for, with nothing else to look at. Offering to
 * set up an authenticator app to somebody who cannot yet reach the dashboard
 * is two jobs at the worst possible moment.
 *
 * It's the first sign-in's first step where a new password follows
 * (LATER_CHANGES_PLAN.md §7.60): its header says so, and has a way to sign
 * out, as the second step's has.
 *
 * Verified: this is a settings screen, with the email and two-factor cards
 * side by side, Change password under them, and the trusted devices under
 * that while two-factor is on.
 *
 * On the building blocks (UI_PLAN.md §5 step 5, the pages left). Which state
 * it's in comes from the layout on the first paint: read from the session
 * hook, still loading then, the gate showed itself to everybody for a moment.
 * Its title was set into the old top bar, and the gate had none.
 */
export default function SecuritySettingsPage() {
    const { t } = useLanguage()
    const viewer = useViewer()
    const isVerified = !!viewer?.emailVerified
    const mfaEnabled = !!viewer?.mfaEnabled

    if (!isVerified) {
        return (
            <Page>
                {viewer?.mustChangePassword
                    ? <FirstSignInHeader step={1} title={t('verify_email_required_title')} subtitle={t('verify_email_required_message')} />
                    : <PageHeader title={t('verify_email_required_title')} subtitle={t('verify_email_required_message')} />}
                <EmailSection gate />
            </Page>
        )
    }

    return (
        <Page>
            <PageHeader title={t('security_settings_nav')} subtitle={t('security_settings_subtitle')} />
            <Columns>
                <EmailSection gate={false} />
                <TwoFactorCard />
            </Columns>
            <PasswordCard />
            {mfaEnabled && <TrustedDevices />}
        </Page>
    )
}

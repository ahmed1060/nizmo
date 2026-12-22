"use client"

import { useRouter } from "next/navigation"
import { Page, PageHeader } from "@/components/ui"
import { TrustedDevices, TwoFactorCard } from "@/components/security/MfaSection"
import { useLanguage } from "@/context/LanguageContext"

export function PortalSecurity({ enabled, required }: { enabled: boolean; required: boolean }) {
    const { t } = useLanguage()
    const router = useRouter()
    const pending = required && !enabled

    return (
        <Page>
            <PageHeader title={t("security_settings_nav")} subtitle={pending ? t("portal_security_setup_required") : undefined} />
            <TwoFactorCard portal={{ enabled, required, onChanged: () => {
                if (pending) router.replace("/portal")
                router.refresh()
            } }} />
            {enabled && <TrustedDevices portal />}
        </Page>
    )
}

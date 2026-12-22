"use client"

import { useRouter } from "next/navigation"
import { Page, PageHeader } from "@/components/ui"
import { TrustedDevices, TwoFactorCard } from "@/components/security/MfaSection"
import { useLanguage } from "@/context/LanguageContext"
import { nameIn } from "@/lib/names"

export function PortalSecurity({ enabled, required, person, client, clientAr }: {
    enabled: boolean
    required: boolean
    /** Whose settings these are: one of the client's people, and the client. */
    person: string
    client: string
    clientAr?: string | null
}) {
    const { t, locale } = useLanguage()
    const router = useRouter()
    const pending = required && !enabled

    return (
        <Page>
            {/* Nowhere to go back to until it's set up: the portal sends them here. */}
            <PageHeader back={pending ? undefined : { href: "/portal", label: t("tax_position") }}
                overline={<bdi>{nameIn(locale, { en: client, ar: clientAr })}</bdi>}
                title={t("security_settings_nav")}
                subtitle={pending ? t("portal_security_setup_required") : t("portal_security_signed_in_as").replace("{person}", () => person)} />
            <TwoFactorCard portal={{ enabled, required, onChanged: () => {
                if (pending) router.replace("/portal")
                router.refresh()
            } }} />
            {enabled && <TrustedDevices portal />}
        </Page>
    )
}

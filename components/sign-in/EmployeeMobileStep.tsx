"use client"

import { useRef, useState, type FormEvent } from "react"
import { signOut } from "next-auth/react"
import { CompanyMark, Button, Field, TextInput } from "@/components/ui"
import { useLanguage } from "@/context/LanguageContext"
import { companyNameIn } from "@/lib/company-name"
import { EMPLOYEE_MOBILE_MAX, requiredMobileNumber } from "@/lib/employee-mobile"
import { buildTitle } from "@/lib/page-title"
import { refreshSession } from "@/lib/refresh-session"
import { useTabTitle } from "@/lib/useTabTitle"
import { SignInScreen } from "./SignInScreen"

export function EmployeeMobileStep({ company, clientsSeeIt }: { clientsSeeIt: boolean; company: { name: string; nameAr?: string | null; logoUrl: string | null } }) {
    const { t, locale } = useLanguage()
    const [value, setValue] = useState("")
    const [error, setError] = useState("")
    const [saving, setSaving] = useState(false)
    const [leaving, setLeaving] = useState(false)
    const field = useRef<HTMLInputElement>(null)
    const companyName = companyNameIn(locale, company)
    useTabTitle(buildTitle(t("employee_mobile_title"), companyName))

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault()
        if (saving || leaving) return
        const mobile = requiredMobileNumber(value)
        if (!mobile.ok) {
            setError(t(mobile.code === "WHATSAPP_NUMBER_REQUIRED" ? "employee_mobile_required" : "profile_whatsapp_invalid"))
            field.current?.focus()
            return
        }
        setError("")
        setSaving(true)
        try {
            const response = await fetch("/api/account/employee-mobile", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ whatsappNumber: mobile.number }),
            })
            if (!response.ok || !await refreshSession({ employeeMobileMissing: false })) {
                setError(t("profile_whatsapp_failed"))
                setSaving(false)
                return
            }
            window.location.replace("/dashboard")
        } catch {
            setError(t("profile_whatsapp_failed"))
            setSaving(false)
        }
    }

    return (
        <SignInScreen localLanguage title={t("employee_mobile_title")} subtitle={t(clientsSeeIt ? "employee_mobile_note" : "employee_mobile_note_no_portal")}
            mark={<CompanyMark name={companyName} logoUrl={company.logoUrl} />}>
            <form className="ui-form ui-signin-form" noValidate onSubmit={submit}>
                <Field label={t("profile_whatsapp_label")} hint={t("profile_whatsapp_hint")} error={error}>
                    {control => <TextInput {...control} ref={field} name="whatsappNumber" type="tel" inputMode="tel"
                        autoComplete="tel" dir="ltr" placeholder="01xxxxxxxxx" maxLength={EMPLOYEE_MOBILE_MAX}
                        required disabled={saving || leaving} value={value}
                        onChange={event => { setValue(event.target.value); setError("") }} />}
                </Field>
                <div className="ui-signin-actions">
                    <Button type="submit" variant="primary" busy={saving} disabled={leaving}>{t("employee_mobile_continue")}</Button>
                    <Button type="button" variant="quiet" busy={leaving} disabled={saving}
                        onClick={async () => { setLeaving(true); try { await signOut({ callbackUrl: "/login" }) } finally { setLeaving(false) } }}>
                        {t("sign_out")}
                    </Button>
                </div>
            </form>
        </SignInScreen>
    )
}

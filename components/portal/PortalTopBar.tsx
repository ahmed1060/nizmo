'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { signOut } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { PORTAL_SECURITY_PATH } from "@/lib/client-session"
import { BellIcon, LockKeyIcon, ShieldCheckIcon, SignOutIcon } from '@phosphor-icons/react/ssr'
import { Avatar, CompanyMark, Icon } from '@/components/ui'
import { AccountButton, type AccountPerson } from '@/components/DashboardHeader'
import NotificationBell from '@/components/NotificationBell'
import ConnectionBadge from '@/components/ConnectionBadge'
import LanguageToggleButton from '@/components/LanguageToggleButton'
import { useLanguage } from '@/context/LanguageContext'
import { companyNameIn } from '@/lib/company-name'
import { nameIn } from '@/lib/names'

/** One of a client's people, as the top bar names them: their name, and their client's, in Arabic too where it has one. */
export type PortalPerson = { name: string; client: string; clientAr?: string | null }

/**
 * The account menu (DESIGN.md §5.5): the person at its top, with their
 * client under their name, then Change password, on a page of the area's own
 * (PR 335), and Sign out. Not a dialog, as the company's people's isn't: its
 * button is Tab's, and the top bar closes it, as following its link does.
 */
export function PortalAccountMenu({ id, person, onClose, onSignOut, signingOut, notificationsEnabled = false, pendingSetup = false }: {
    id: string
    person: PortalPerson
    onClose: () => void
    onSignOut: () => void
    signingOut: boolean
    notificationsEnabled?: boolean
    pendingSetup?: boolean
}) {
    const { t, locale } = useLanguage()
    return (
        <div id={id} className="ui-account-menu">
            <div className="ui-account-head">
                <Avatar name={person.name} src={null} size={40} />
                <span className="ui-account-who">
                    <span className="ui-account-name"><bdi>{person.name}</bdi></span>
                    <span className="ui-account-role"><bdi>{nameIn(locale, { en: person.client, ar: person.clientAr })}</bdi></span>
                </span>
            </div>
            <div className="ui-menu-rule" />
            {!pendingSetup && <>
                <Link className="ui-menu-item" href="/portal/password" onClick={onClose}><Icon icon={LockKeyIcon} />{t('portal_password_title')}</Link>
                <Link className="ui-menu-item" href={PORTAL_SECURITY_PATH} onClick={onClose}><Icon icon={ShieldCheckIcon} />{t('security_settings_nav')}</Link>
            </>}
            {!pendingSetup && notificationsEnabled && <Link className="ui-menu-item" href="/portal/notification-preferences" onClick={onClose}>
                <Icon icon={BellIcon} />{t('portal_notification_preferences')}
            </Link>}
            <div className="ui-menu-rule" />
            <button type="button" className="ui-menu-item" onClick={onSignOut} disabled={signingOut} aria-busy={signingOut}><Icon icon={SignOutIcon} />{t('sign_out')}</button>
        </div>
    )
}

/**
 * The client's area's top bar (DESIGN.md §5.5; CLIENT_PORTAL_PLAN.md §5.3,
 * §12 step 7d-1; PR 334), alone: the company's mark and name at its start, as
 * at the top of the company's side bar; the language switch, bell and account
 * menu at its end. None of the company's app: no dashboard menu button,
 * company picker or search. On a phone the company's name gives way first,
 * and the switch and the account button are as on the company's top bar
 * (components/ui/ui.css).
 */
export function PortalTopBar({ company, person, notificationAccountId, preview = false, pendingSetup = false }: {
    company: { name: string; nameAr?: string | null; logoUrl: string | null }
    person: PortalPerson
    notificationAccountId?: string
    preview?: boolean
    pendingSetup?: boolean
}) {
    const router = useRouter()
    // The company's name in the page's language (PR 409).
    const { locale } = useLanguage()
    const companyName = companyNameIn(locale, company)
    const [open, setOpen] = useState(false)
    const [leaving, setLeaving] = useState(false)
    const box = useRef<HTMLDivElement>(null)
    const button = useRef<HTMLButtonElement>(null)
    const menuId = useId()
    // The account button is named with the person's client where a person's is with their role.
    const who: AccountPerson = { id: '', name: person.name, role: nameIn(locale, { en: person.client, ar: person.clientAr }), companyName: null, photo: null }

    // As the company's people's account menu signs out (components/DashboardHeader.tsx).
    const leave = async () => {
        setLeaving(true)
        await signOut({ redirect: false })
        router.push('/login')
    }

    // The menu closes on a click or a tap outside it (DESIGN.md §5.1).
    useEffect(() => {
        if (!open) return
        const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
        document.addEventListener('pointerdown', outside)
        return () => document.removeEventListener('pointerdown', outside)
    }, [open])

    return (
        <header className="ui-topbar ui-portal-topbar">
            <span className="ui-portal-company">
                <CompanyMark name={companyName} logoUrl={company.logoUrl} />
                <span className="ui-portal-company-name"><bdi>{companyName}</bdi></span>
            </span>
            <span className="ui-topbar-spacer" />
            <ConnectionBadge />
            <LanguageToggleButton localOnly={preview || pendingSetup} />
            {notificationAccountId && <NotificationBell key={notificationAccountId} portalAccountId={notificationAccountId} readOnly={preview} />}
            {/* Escape closes the menu from anywhere in it, the button included,
                and Tab past its last control closes it too, as the company's
                people's does. */}
            {!preview && <div ref={box} className="ui-account"
                onKeyDown={e => { if (e.key === 'Escape') { setOpen(false); button.current?.focus() } }}
                onBlur={e => { if (e.relatedTarget && !box.current?.contains(e.relatedTarget as Node)) setOpen(false) }}>
                <AccountButton person={who} open={open} menuId={menuId} onToggle={() => setOpen(was => !was)} buttonRef={button} />
                {open && <PortalAccountMenu id={menuId} person={person} onClose={() => setOpen(false)} onSignOut={leave} signingOut={leaving} pendingSetup={pendingSetup} notificationsEnabled={!!notificationAccountId} />}
            </div>}
        </header>
    )
}

'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { DeviceMobileIcon, ExportIcon, PlusSquareIcon } from '@phosphor-icons/react/ssr'
import { Button, CompanyMark, Icon } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { companyNameIn, type CompanyNames } from '@/lib/company-name'
import type { InstallChoice } from '@/lib/install-offer'
import { askToInstall, onInstalled, useInstallWay, type InstallWay } from '@/lib/install-offer-client'
import { useBusyAction } from '@/lib/useBusyAction'

/**
 * The offer to install the site under the company's name and icon
 * (THIRD_CHANGES_PLAN.md §1.4; DESIGN.md §5.5): a note above the first page
 * until one of its buttons is pressed. Not now moves it to the bell's panel,
 * and Installed ends it in this browser for good, there or above the page.
 */
type Offer = { way: InstallWay | null; choice: InstallChoice | null; name: string; logoUrl: string | null; choose: (choice: InstallChoice) => void }

const OfferContext = createContext<Offer | null>(null)

/** Null in an office's preview of the client's area, where nothing is offered. */
export const useInstallOffer = () => useContext(OfferContext)

export function InstallOfferProvider({ kept, company, api, children }: {
    /** What the cookie says, read by the server, so nothing is drawn and then taken away. */
    kept: { choice: InstallChoice; old: boolean } | null
    /** What it's installed as, or null for Nizmo (app/manifest.webmanifest/route.ts). */
    company: (CompanyNames & { logoUrl?: string | null }) | null
    api: string
    children: ReactNode
}) {
    const { t, locale } = useLanguage()
    const way = useInstallWay()
    const [choice, setChoice] = useState(kept?.choice ?? null)
    const keep = useCallback((next: InstallChoice) => {
        // Not kept, it's asked again the next time the site is opened.
        fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ choice: next }), keepalive: true }).catch(() => undefined)
    }, [api])
    const choose = useCallback((next: InstallChoice) => { setChoice(next); keep(next) }, [keep])
    useEffect(() => onInstalled(() => choose('done')), [choose])
    // As it was when the page opened: set again, so it lasts while the site is used.
    const renew = useRef(kept?.old ? kept.choice : null)
    useEffect(() => {
        if (!renew.current) return
        keep(renew.current)
        renew.current = null
    }, [keep])

    return <OfferContext.Provider value={{ way, choice, name: company ? companyNameIn(locale, company) : t('app_name'), logoUrl: company?.logoUrl ?? null, choose }}>{children}</OfferContext.Provider>
}

/** An iPhone's or iPad's own steps, as a site can't ask there. */
function InstallSteps() {
    const { t } = useLanguage()
    return (
        <ol className="ui-install-steps">
            <li><Icon icon={ExportIcon} size={20} />{t('device_notices_iphone_share')}</li>
            <li><Icon icon={PlusSquareIcon} size={20} />{t('device_notices_iphone_add')}</li>
            <li><Icon icon={DeviceMobileIcon} size={20} />{t('install_step_open')}</li>
        </ol>
    )
}

const saying = (way: InstallWay) => way === 'ask' ? 'install_offer' : 'install_offer_steps'

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Draws the note into the bell, where it goes. */
async function intoBell(note: HTMLElement | null, bell: HTMLElement | null) {
    if (!note?.animate || !bell || still()) return
    const [from, to] = [note.getBoundingClientRect(), bell.getBoundingClientRect()]
    const x = to.left + to.width / 2 - (from.left + from.width / 2)
    const y = to.top + to.height / 2 - (from.top + from.height / 2)
    await note.animate(
        [{ transform: 'none', opacity: 1 }, { transform: `translate(${x}px, ${y}px) scale(0.05)`, opacity: 0 }],
        { duration: 350, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' },
    ).finished.catch(() => undefined)
}

/** The note itself, on the area's first page alone. */
export function InstallBar({ page }: { page: string }) {
    const { t } = useLanguage()
    const offer = useInstallOffer()
    const pathname = usePathname()
    const action = useBusyAction()
    const box = useRef<HTMLDivElement>(null)
    if (!offer?.way || offer.choice || pathname !== page) return null
    const { way, name, logoUrl, choose } = offer

    // The button pressed goes with the note, so the focus goes where the offer went, or to the page.
    const toPage = () => document.getElementById('main-content')?.focus({ preventScroll: true })
    const ask = async () => {
        await askToInstall()
        toPage()
    }
    const later = async () => {
        const bell = document.querySelector<HTMLElement>('.ui-bell > button')
        await intoBell(box.current, bell)
        choose('bell')
        if (bell) bell.focus({ preventScroll: true })
        else toPage()
    }
    const done = () => {
        choose('done')
        toPage()
    }

    return (
        <div ref={box} className="ui-panel ui-page-note ui-install" data-tone="neutral" role="status">
            <CompanyMark name={name} logoUrl={logoUrl} />
            <div className="ui-install-main">
                <p className="ui-page-note-text">{t(saying(way)).replace('{name}', () => name)}</p>
                {way === 'steps' && <InstallSteps />}
            </div>
            <div className="ui-install-end">
                {way === 'ask' && <Button variant="primary" busy={!!action.is('ask')} disabled={action.running} onClick={() => { void action.run('ask', ask) }}>{t('install_app')}</Button>}
                <Button disabled={action.running} onClick={done}>{t('install_done')}</Button>
                <Button variant="quiet" disabled={action.running} onClick={() => { void action.run('later', later) }}>{t('device_notices_not_now')}</Button>
            </div>
        </div>
    )
}

/** The offer in the bell's panel, under its top, once Not now has moved it there. */
export function InstallAsk({ onDone }: {
    /** The strip goes, with the button the focus was on. */
    onDone: () => void
}) {
    const { t } = useLanguage()
    const offer = useInstallOffer()
    const action = useBusyAction()
    if (!offer?.way || offer.choice !== 'bell') return null
    const { way, name, choose } = offer

    return (
        <div className="ui-notices-ask">
            <span className="ui-notice-icon" aria-hidden="true"><Icon icon={DeviceMobileIcon} size={16} /></span>
            <div>
                <p>{t(saying(way)).replace('{name}', () => name)}</p>
                {way === 'steps' && <InstallSteps />}
                <div className="ui-notices-ask-end">
                    {way === 'ask' && <Button size="sm" variant="primary" busy={!!action.is('ask')} onClick={() => { void action.run('ask', askToInstall) }}>{t('install_app')}</Button>}
                    <Button size="sm" variant={way === 'ask' ? 'quiet' : 'secondary'} disabled={action.running} onClick={() => { choose('done'); onDone() }}>{t('install_done')}</Button>
                </div>
            </div>
        </div>
    )
}

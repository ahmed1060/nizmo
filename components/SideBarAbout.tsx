'use client'

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { InfoIcon, ScrollIcon, ShieldCheckIcon, SparkleIcon } from '@phosphor-icons/react/ssr'
import { Icon } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import VersionLabel from '@/components/VersionLabel'
import { versionNumber, versionTitle, type ReleaseInfo } from '@/lib/version'

/**
 * About Nizmo, at the very bottom of the side bar (LATER_CHANGES_PLAN.md
 * §7.59; the side bar mock-up's E, which the product owner picked on
 * 2026-12-14): one quiet button with the version at its end, which opens a
 * small menu beside the side bar with What's new, then the privacy policy and
 * the terms. They were a row of links and a version label under Company
 * settings.
 *
 * On a phone the menu opens over the button, inside the drawer. The arrow
 * keys move through it; Escape closes it and gives focus back to the button,
 * without closing the drawer; Tab or a click elsewhere closes it.
 */
export default function SideBarAbout({ ruled = false }: {
    /** Draws the line above it, where nothing is pinned above it at the side bar's foot. */
    ruled?: boolean
}) {
    return <VersionLabel render={v => <About {...v} ruled={ruled} />} />
}

function About({ release, whatsNew, openDialog, ruled }: { release: ReleaseInfo | null; whatsNew: boolean; openDialog: () => void; ruled: boolean }) {
    const { t, locale } = useLanguage()
    const [open, setOpen] = useState(false)
    const button = useRef<HTMLButtonElement>(null)
    const menu = useRef<HTMLDivElement>(null)
    const id = useId()

    const close = (refocus: boolean) => {
        setOpen(false)
        if (refocus) button.current?.focus()
    }

    useEffect(() => {
        if (!open) return
        menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
        const outside = (e: Event) => {
            const target = e.target as Node
            if (!menu.current?.contains(target) && !button.current?.contains(target)) setOpen(false)
        }
        document.addEventListener('pointerdown', outside)
        return () => document.removeEventListener('pointerdown', outside)
    }, [open])

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        const all = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
        const at = all.indexOf(document.activeElement as HTMLElement)
        if (e.key === 'ArrowDown') all[(at + 1) % all.length]?.focus()
        else if (e.key === 'ArrowUp') all[(at - 1 + all.length) % all.length]?.focus()
        else if (e.key === 'Home') all[0]?.focus()
        else if (e.key === 'End') all[all.length - 1]?.focus()
        else if (e.key === 'Escape') {
            // The menu's, not the drawer's: the drawer stays open.
            e.stopPropagation()
            close(true)
        }
        else if (e.key === 'Tab') { setOpen(false); return }
        else return
        e.preventDefault()
    }

    // "v1.65", or «١٫٦٥» in Arabic; "Preview" on a preview.
    const number = release?.kind === 'release' ? versionNumber(release, locale) : null
    const version = release ? (number ? t('side_about_version').replace('{n}', number) : t('version_preview')) : null
    // What's new in 1.65, where it's on (System settings); else the version, as the label read.
    const news = !release ? null
        : whatsNew ? (number ? t('side_whats_new_in').replace('{n}', number) : t('version_whats_new'))
        : versionTitle(release, t, locale)

    return (
        <div className={['ui-side-about', ruled && 'ui-side-about-ruled'].filter(Boolean).join(' ')}>
            <button
                ref={button}
                type="button"
                className="ui-side-item ui-side-about-button"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-controls={open ? id : undefined}
                onClick={() => (open ? close(true) : setOpen(true))}
            >
                <Icon icon={InfoIcon} />
                <span className="ui-side-label">{t('side_about')}</span>
                {version && <span className="ui-side-about-version"><bdi>{version}</bdi></span>}
            </button>
            {open && (
                <div ref={menu} id={id} role="menu" aria-label={t('side_about')} className="ui-side-about-menu" onKeyDown={onKeyDown}>
                    {news && (
                        <>
                            <button type="button" role="menuitem" tabIndex={-1} className="ui-menu-item"
                                // Focus back on the button first, so closing the dialog brings it back there.
                                onClick={() => { close(true); openDialog() }}>
                                <Icon icon={SparkleIcon} size={16} />{news}
                            </button>
                            <div role="separator" className="ui-menu-rule" />
                        </>
                    )}
                    {/* The legal documents live here because the app has no footer,
                        and a policy reachable only from Google's consent screen is a
                        link in a console rather than something a person can find. */}
                    <a href="/privacy" role="menuitem" tabIndex={-1} className="ui-menu-item"><Icon icon={ShieldCheckIcon} size={16} />{t('privacy_policy')}</a>
                    <a href="/terms" role="menuitem" tabIndex={-1} className="ui-menu-item"><Icon icon={ScrollIcon} size={16} />{t('terms_of_service')}</a>
                </div>
            )}
        </div>
    )
}

'use client'

import { useEffect, useId, useState } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { Button, Dialog } from '@/components/ui'
import { fetchRetrying } from '@/lib/swr-fetcher'
import { releaseDay, releaseOf, versionTitle, whatsNewFrom, whatsNewOn, type ReleaseInfo } from '@/lib/version'
import { WHATS_NEW } from '@/lib/whats-new'

type Answer = { release: ReleaseInfo | null; whatsNew: boolean }

/** Asked once per page load: the side bar draws the label twice on a phone, the bar and its drawer. */
let asked: Promise<Answer> | null = null
function loadRelease(): Promise<Answer> {
    if (!asked) {
        asked = fetchRetrying('/api/version')
            .then(res => (res.ok ? res.json() : null))
            .catch(() => null)
            .then((body: unknown) => {
                const release = releaseOf(body)
                // Nothing read isn't kept: the next page asks again.
                if (!release) asked = null
                return { release, whatsNew: whatsNewOn(body) }
            })
    }
    return asked
}

/**
 * Whether What's new is on, asked again each time the dialog opens: the
 * Super Admin may have switched it since the page loaded (Codex's review on
 * PR 463). Nothing where the answer can't be read.
 */
function askWhatsNew(): Promise<boolean | null> {
    return fetchRetrying('/api/version', { cache: 'no-store' })
        .then(res => (res.ok ? res.json() : null))
        .then(whatsNewFrom)
        .catch(() => null)
}

/**
 * The version label (LATER_CHANGES_PLAN.md §7.27; DESIGN.md §5.5): "Version
 * 1.56", small and muted, at the bottom of the side bar and under the sign-in
 * box. Hovered or focused, a tip with the day it was released and its short
 * code; clicked, a dialog with both and What's new under them. Where the
 * release can't be read, nothing is drawn rather than a wrong number.
 */
export default function VersionLabel({ className }: { className?: string }) {
    const { t, locale } = useLanguage()
    const [release, setRelease] = useState<ReleaseInfo | null>(null)
    // What's new, unless System settings switches it off (§7.27).
    const [whatsNew, setWhatsNew] = useState(true)
    const [open, setOpen] = useState(false)
    const tipId = useId()

    useEffect(() => {
        let live = true
        void loadRelease().then(found => {
            if (!live) return
            setRelease(found.release)
            setWhatsNew(found.whatsNew)
        })
        return () => { live = false }
    }, [])

    const openDialog = () => {
        setOpen(true)
        void askWhatsNew().then(on => { if (on !== null) setWhatsNew(on) })
    }

    if (!release) return null

    const title = versionTitle(release, t, locale)
    const day = release.builtAt ? releaseDay(release.builtAt, locale) : null
    const isRelease = release.kind === 'release'
    const tip = day && release.code
        ? t(isRelease ? 'version_tip' : 'version_preview_tip').replace('{day}', day).replace('{code}', release.code)
        : null

    return (
        <span className={['ui-version', className].filter(Boolean).join(' ')}>
            <button
                type="button"
                className="ui-version-label"
                aria-describedby={tip ? tipId : undefined}
                aria-haspopup="dialog"
                onClick={openDialog}
            >
                {title}
            </button>
            {tip && <span id={tipId} role="tooltip" className="ui-version-tip"><bdi>{tip}</bdi></span>}
            <Dialog
                open={open}
                onClose={() => setOpen(false)}
                title={title}
                closable
                // Over the phone's drawer, which is itself a dialog the label sits in.
                overModal
                actions={<Button onClick={() => setOpen(false)}>{t('close')}</Button>}
            >
                <div className="ui-dialog-body">
                    {(day || release.code) && (
                        <p className="ui-version-facts">
                            {day && <span>{t(isRelease ? 'version_released' : 'version_built').replace('{day}', day)}</span>}
                            {release.code && <span>{t('version_code').replace('{code}', '')}<code dir="ltr" translate="no">{release.code}</code></span>}
                        </p>
                    )}
                    {whatsNew && (
                        <>
                            <h3 className="ui-section-title">{t('version_whats_new')}</h3>
                            <ul className="ui-version-news">
                                {WHATS_NEW.map(item => (
                                    <li key={`${item.on}-${item.en}`}>
                                        <span className="ui-version-day">{releaseDay(item.on, locale)}</span>
                                        <span>{locale === 'ar' ? item.ar : item.en}</span>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                </div>
            </Dialog>
        </span>
    )
}

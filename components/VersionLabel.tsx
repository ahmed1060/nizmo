'use client'

import { useEffect, useId, useState, type ReactNode } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { Button, Choice, Dialog, StatusBadge } from '@/components/ui'
import { fetchRetrying } from '@/lib/swr-fetcher'
import { adminNewsOf, newsFor, prsText, releaseDay, releaseOf, versionTitle, whatsNewFrom, whatsNewOn, type NewsEntry, type NewsView, type ReleaseInfo } from '@/lib/version'
import { WHATS_NEW } from '@/lib/whats-new'

type Answer = { release: ReleaseInfo | null; whatsNew: boolean }

/**
 * Asked once per page load: the side bar draws the label twice on a phone,
 * the bar and its drawer. It keeps only what anybody may see: the Super
 * Admin's own entries are never kept here, as it outlives a sign-out
 * (Codex's review on PR 520), and come only with the answer asked for when
 * the dialog opens.
 */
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
function askWhatsNew(): Promise<{ on: boolean; adminNews: NewsEntry[] | null } | null> {
    return fetchRetrying('/api/version', { cache: 'no-store' })
        .then(res => (res.ok ? res.json() : null))
        .then((body: unknown) => {
            const on = whatsNewFrom(body)
            // The Super Admin's own entries come with the answer, to a Super Admin only (§7.44).
            return on === null ? null : { on, adminNews: adminNewsOf(body) }
        })
        .catch(() => null)
}

/**
 * The version label (LATER_CHANGES_PLAN.md §7.27; DESIGN.md §5.5): "Version
 * 1.56", small and muted, at the bottom of the side bar and under the sign-in
 * box. Hovered or focused, a tip with the day it was released and its short
 * code; clicked, a dialog with both and What's new under them. Where the
 * release can't be read, nothing is drawn rather than a wrong number.
 */
/**
 * What `render` is given, to draw its own way into the dialog: the side bar's
 * About Nizmo menu (LATER_CHANGES_PLAN.md §7.59). `release` is null where it
 * can't be read, and the dialog isn't there to open.
 */
export type VersionRender = (v: { release: ReleaseInfo | null; whatsNew: boolean; openDialog: () => void }) => ReactNode

export default function VersionLabel({ className, render }: { className?: string; render?: VersionRender }) {
    const { t, locale } = useLanguage()
    const [release, setRelease] = useState<ReleaseInfo | null>(null)
    // What's new, unless System settings switches it off (§7.27).
    const [whatsNew, setWhatsNew] = useState(true)
    // The Super Admin's own entries, sent to a Super Admin only, and which of them the dialog shows (§7.44).
    const [adminNews, setAdminNews] = useState<NewsEntry[] | null>(null)
    const [view, setView] = useState<NewsView>('all')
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
        // Only what this answer says is shown: nothing from an earlier one.
        setAdminNews(null)
        void askWhatsNew().then(answer => {
            if (!answer) return
            setWhatsNew(answer.on)
            setAdminNews(answer.adminNews)
        })
    }

    // The side bar's About Nizmo is drawn without a release too: the legal links are in it.
    if (!release && render) return <>{render({ release: null, whatsNew, openDialog })}</>
    if (!release) return null

    const title = versionTitle(release, t, locale)
    const day = release.builtAt ? releaseDay(release.builtAt, locale) : null
    const isRelease = release.kind === 'release'
    const tip = day && release.code
        ? t(isRelease ? 'version_tip' : 'version_preview_tip').replace('{day}', day).replace('{code}', release.code)
        : null

    const dialog = (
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
                        {adminNews && (
                            <Choice legend={t('version_news_show')} name="version-news" value={view} onChange={setView}
                                options={[
                                    { value: 'all', label: t('version_news_all') },
                                    { value: 'everyone', label: t('version_news_everyone') },
                                    { value: 'superAdmin', label: t('version_news_super_admin') },
                                ]} />
                        )}
                        <ul className="ui-version-news">
                            {newsFor(WHATS_NEW, adminNews, view).map(item => (
                                <li key={`${item.superAdmin ? 'sa' : 'all'}-${item.on}-${item.en}`}>
                                    <span className="ui-version-day">
                                        {releaseDay(item.on, locale)}
                                        {item.superAdmin && <> <StatusBadge tone="neutral">{t('version_news_super_admin_badge')}</StatusBadge></>}
                                    </span>
                                    <span>{locale === 'ar' ? item.ar : item.en}</span>
                                    {item.superAdmin && prsText(item.prs) && (
                                        <span className="ui-hint"><bdi dir="ltr" translate="no">{prsText(item.prs)}</bdi></span>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </>
                )}
            </div>
        </Dialog>
    )

    if (render) return <>{render({ release, whatsNew, openDialog })}{dialog}</>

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
            {dialog}
        </span>
    )
}

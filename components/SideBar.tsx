'use client'

import Link from 'next/link'
import { useId, useState, useSyncExternalStore } from 'react'
import { CaretDownIcon, SlidersIcon, XIcon } from '@phosphor-icons/react/ssr'
import { CompanyMark, Icon } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useDialog } from '@/lib/useDialog'
import { countOf } from '@/lib/plural'
import { isModuleKey, type ResolvedModules } from '@/lib/modules'
import { MODULE_ICONS } from '@/lib/module-icons'
import { PAGES, type SideBarGroup, type SideBarItemKey } from '@/lib/side-bar'
import { ITEM_ICONS } from '@/lib/side-bar-icons'
import SideBarAbout from '@/components/SideBarAbout'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'

/**
 * The side bar (DESIGN.md §5.1), as the mock-up of the app's frame the
 * product owner approved on 2026-11-05 draws it: the company's mark and
 * name, the groups lib/side-bar.ts gives this person, which scroll, and at
 * its foot Settings, which folds open on Company settings and Saved lists,
 * over About Nizmo, the menu with What's new, the privacy policy and the
 * terms (the side bar mock-up's E, picked on 2026-12-14; LATER_CHANGES_PLAN.md
 * §7.59).
 *
 * On a phone it's a drawer from the start side: a dialog while it's open
 * (useDialog keeps focus in it, closes it on Escape and gives focus back to
 * the menu button), and not drawn while it's closed. Where it sits is CSS
 * (.ui-side-bar, components/ui/ui.css), not `drawer`, which is known only
 * once the page has run, so the first paint is already right on both.
 */
/** Where this browser keeps whether Settings is folded. */
const SETTINGS_FOLD_KEY = 'nizmo.sideBar.settings'
// Kept here too, for when storage is refused: the fold still works for this page.
let settingsFoldFallback: 'open' | 'closed' = 'open'
const settingsFoldListeners = new Set<() => void>()
function settingsFoldOpen(): boolean {
    try { return (localStorage.getItem(SETTINGS_FOLD_KEY) ?? settingsFoldFallback) !== 'closed' } catch { return settingsFoldFallback !== 'closed' }
}
function setSettingsFold(open: boolean) {
    settingsFoldFallback = open ? 'open' : 'closed'
    try { localStorage.setItem(SETTINGS_FOLD_KEY, settingsFoldFallback) } catch { /* kept for this page only */ }
    settingsFoldListeners.forEach(l => l())
}
function subscribeSettingsFold(listener: () => void) {
    settingsFoldListeners.add(listener)
    const onStorage = (e: StorageEvent) => { if (e.key === SETTINGS_FOLD_KEY) listener() }
    window.addEventListener('storage', onStorage)
    return () => { settingsFoldListeners.delete(listener); window.removeEventListener('storage', onStorage) }
}

export default function SideBar({ groups, modules, company, pathname, drawer, open, onClose, waiting, waitingTaskRequests }: {
    groups: SideBarGroup[]
    modules: ResolvedModules
    /** The company's name and logo; Nizmo's, for the Super Admin looking at no one company. */
    company: { name: string; logoUrl: string | null }
    pathname: string | null
    /** On a phone or a tablet: the drawer, rather than the side bar beside the page. */
    drawer: boolean
    open: boolean
    onClose: () => void
    /** How many wait on this person under the Requests page's To review tab; not known yet while undefined. */
    waiting?: number
    /** How many task requests wait on this person, to review or to make a task of (§7.55); not known yet while undefined. */
    waitingTaskRequests?: number
}) {
    const { t, locale } = useLanguage()
    const asDialog = drawer && open
    const dialog = useDialog(asDialog, onClose, { label: t('nav_main_menu') })
    // Settings at the foot: open unless this person folded it, which this browser keeps.
    const settingsOpen = useSyncExternalStore(subscribeSettingsFold, settingsFoldOpen, () => true)
    const foldId = useId()
    const toggleSettings = () => setSettingsFold(!settingsOpen)

    // The link for the page you're on says so (aria-current), and is drawn as
    // chosen. The dashboard itself only on its own page, not on every page under /dashboard.
    // A page under another item's is that item's, unless it has its own:
    // Task requests is under Requests' address, and only it is chosen there (§7.55).
    const under = (href: string) => pathname === href || (href !== '/dashboard' && !!pathname?.startsWith(href + '/'))
    const hrefs = groups.flatMap(g => g.items.map(key => isModuleKey(key) ? modules.entry(key).href : PAGES[key].href))
    const here = (href: string) => under(href) && !hrefs.some(other => other.length > href.length && other.startsWith(href + '/') && under(other))
    const currentFor = (href: string) => (here(href) ? { 'aria-current': 'page' as const } : {})

    // What waits on this person: under To review, on Requests (DESIGN.md
    // §5.1), and to review or to make a task of, on Task requests (§7.55);
    // nothing when none does.
    const countFor = (key: SideBarItemKey) => key === 'requests' ? waiting ?? 0 : key === 'taskRequests' ? waitingTaskRequests ?? 0 : 0
    const counted = (key: SideBarItemKey) => countFor(key) > 0
    const digits = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const heard = (key: SideBarItemKey) => key === 'taskRequests'
        ? t('side_bar_task_requests_waiting').replace('{count}', digits(countFor(key)))
        : t('side_bar_to_review').replace('{count}', countOf(t, locale, countFor(key), 'requests'))

    // Requests folds open to show Requests and Task requests, each with its
    // own count, and shows both counts added up while it's folded (§7.55).
    // Open on their pages, folded elsewhere until it's opened.
    const inRequests = under('/dashboard/requests')
    const [requestsOpen, setRequestsOpen] = useState(inRequests)
    useAdjustOnChange([inRequests], () => { if (inRequests) setRequestsOpen(true) })

    const item = (key: SideBarItemKey) => {
        // A module's name and icon are the company's where it chose its own
        // (lib/modules.ts), drawn as the others are (DESIGN.md §6).
        const entry = isModuleKey(key)
            ? { ...modules.entry(key), glyph: MODULE_ICONS[modules.icon(key)].glyph }
            : { href: PAGES[key].href, label: t(PAGES[key].labelKey), glyph: ITEM_ICONS[key] }
        return (
            <Link key={key} href={entry.href} className="ui-side-item" {...currentFor(entry.href)}
                // Picking a page closes the drawer. Prefetch stays on: a small
                // fixed set of links, and the most used way around the app.
                onClick={asDialog ? onClose : undefined}>
                <Icon icon={entry.glyph} weight={here(entry.href) ? 'fill' : 'regular'} />
                {/* The count, heard with the name: the pill beside it is hidden from screen readers. */}
                <span className="ui-side-label"><bdi>{entry.label}</bdi>{counted(key) && <span className="ui-visually-hidden">{heard(key)}</span>}</span>
                {counted(key) && <span className="ui-side-count" aria-hidden="true">{digits(countFor(key))}</span>}
            </Link>
        )
    }

    const requestsFolder = () => {
        const label = modules.entry('requests').label
        const total = countFor('requests') + countFor('taskRequests')
        const folded = !requestsOpen
        return (
            <div key="requestsFolder" className="ui-side-folder">
                <button type="button" className="ui-side-item ui-side-folder-head" aria-expanded={requestsOpen} aria-controls="side-bar-requests"
                    data-here={folded && inRequests ? 'true' : undefined} onClick={() => setRequestsOpen(o => !o)}>
                    <Icon icon={MODULE_ICONS[modules.icon('requests')].glyph} weight={folded && inRequests ? 'fill' : 'regular'} />
                    <span className="ui-side-label"><bdi>{label}</bdi>{folded && total > 0 && <span className="ui-visually-hidden">{t('side_bar_waiting_total').replace('{count}', digits(total))}</span>}</span>
                    {folded && total > 0 && <span className="ui-side-count" aria-hidden="true">{digits(total)}</span>}
                    <Icon icon={CaretDownIcon} size={16} className="ui-side-caret" />
                </button>
                <div id="side-bar-requests" className="ui-side-sub" hidden={folded}>
                    {item('requests')}
                    {item('taskRequests')}
                </div>
            </div>
        )
    }

    // Named for screen readers once: by the group, its name on screen hidden from them.
    // Requests and Task requests together fold into one (§7.55); either alone is an item.
    const group = (g: SideBarGroup) => {
        const folder = g.items.includes('requests') && g.items.includes('taskRequests')
        return (
            <div key={g.key} role={g.labelKey ? 'group' : undefined} aria-label={g.labelKey ? t(g.labelKey) : undefined}>
                {g.labelKey && <p className="ui-side-group-name" aria-hidden="true">{t(g.labelKey)}</p>}
                {g.items.map(key => !folder ? item(key) : key === 'requests' ? requestsFolder() : key === 'taskRequests' ? null : item(key))}
            </div>
        )
    }
    const pinned = groups.filter(g => g.key === 'bottom').flatMap(g => g.items)

    return (
        <>
            {/* Always there on a phone, out of sight while it's closed: it dims with the swipe (components/useSidebarSwipe.ts). */}
            {drawer && <div className="ui-side-scrim" data-open={open ? 'true' : 'false'} aria-hidden="true" onClick={onClose} />}
            <div className="ui-side-bar" data-open={asDialog ? 'true' : 'false'} {...(asDialog ? dialog.panelProps : {})}>
                <div className="ui-side-head">
                    <CompanyMark name={company.name} logoUrl={company.logoUrl} />
                    <span className="ui-side-name"><bdi>{company.name}</bdi></span>
                    {/* The drawer's own; not shown beside the page on a computer. */}
                    <button type="button" className="ui-side-close" aria-label={t('close_menu')} onClick={onClose}>
                        <Icon icon={XIcon} size={22} />
                    </button>
                </div>
                <nav className="ui-side-nav" aria-label={t('nav_main_menu')}>
                    <div className="ui-side-groups">{groups.filter(g => g.key !== 'bottom').map(group)}</div>
                    {pinned.length > 0 && (
                        <div className="ui-side-pinned">
                            {/* How the company is set up, folded under one name (§7.59). */}
                            <button type="button" className="ui-side-item ui-side-fold" aria-expanded={settingsOpen} aria-controls={foldId} onClick={toggleSettings}>
                                <Icon icon={SlidersIcon} />
                                <span className="ui-side-label">{t('side_settings')}</span>
                                <Icon icon={CaretDownIcon} size={16} className="ui-side-caret" />
                            </button>
                            <div id={foldId} className="ui-side-fold-items" role="group" aria-label={t('side_settings')} hidden={!settingsOpen}>
                                {pinned.map(item)}
                            </div>
                        </div>
                    )}
                </nav>
                {/* What's new, the privacy policy and the terms, behind one button;
                    which release this is at its end, to read out when something's
                    wrong (§7.27). */}
                <SideBarAbout ruled={pinned.length === 0} />
            </div>
        </>
    )
}

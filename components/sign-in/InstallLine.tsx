'use client'

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { DeviceMobileIcon } from '@phosphor-icons/react/ssr'
import { Icon } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { inNativeApp } from '@/lib/mobile/native'

/** Long enough to read the line, then it's out of the way. */
const SHOWN_MS = 7_000
const subscribeNever = () => () => {}

/**
 * On a phone or a tablet, that the site is added to the device's screen once
 * signed in, as it takes the company's name and icon only then
 * (THIRD_CHANGES_PLAN.md §1.4): an iPhone's browser offers to add any page,
 * and a site can't stop it. The line goes into its icon after a while, and
 * the icon brings it out and puts it back.
 *
 * Shown by the style sheet, on a touch screen and not in the installed site,
 * so it's there from the first paint. Not in the check-in app.
 */
export function InstallLine() {
    const { t } = useLanguage()
    const id = useId()
    const inApp = useSyncExternalStore(subscribeNever, inNativeApp, () => false)
    const [out, setOut] = useState(true)
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
    useEffect(() => {
        timer.current = setTimeout(() => setOut(false), SHOWN_MS)
        return () => clearTimeout(timer.current)
    }, [])
    if (inApp) return null

    // Brought out by a press, it stays out until the next one.
    const press = () => {
        clearTimeout(timer.current)
        setOut(!out)
    }
    return (
        <div className="ui-signin-install" data-out={out}>
            <button type="button" aria-expanded={out} aria-controls={id} aria-label={t('sign_in_install_label')} onClick={press}>
                <Icon icon={DeviceMobileIcon} size={20} />
            </button>
            <div id={id}><p>{t('sign_in_install_line')}</p></div>
        </div>
    )
}

'use client'

import { useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { BellIcon, CheckCircleIcon, DeviceMobileIcon, ExportIcon, PlusSquareIcon } from '@phosphor-icons/react/ssr'
import { Button, Icon } from '@/components/ui'
import { useInstallOffer } from '@/components/install/InstallOffer'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { turnOnHere, useThisDevice } from '@/lib/device-notices-client'
import { fetcher } from '@/lib/swr-fetcher'
import { useBusyAction } from '@/lib/useBusyAction'

/** What the server says of whoever is signed in (NoticeDeviceService.settings). */
type Offer = { data?: { offered: boolean; publicKey?: string } }

/** Set once they said Not now in this browser: the settings page still has it. */
const NOT_NOW = 'nizmo-device-notices-not-now'
const notNow = () => { try { return localStorage.getItem(NOT_NOW) === '1' } catch { return false } }
const subscribeNever = () => () => {}

/** What an iPhone or iPad takes first, as its browser lets only a site on the home screen send any. */
export function AddToHomeSteps() {
    const { t } = useLanguage()
    return (
        <>
            <p>{t('device_notices_iphone')}</p>
            <ol>
                <li><Icon icon={ExportIcon} size={20} />{t('device_notices_iphone_share')}</li>
                <li><Icon icon={PlusSquareIcon} size={20} />{t('device_notices_iphone_add')}</li>
                <li><Icon icon={BellIcon} size={20} />{t('device_notices_iphone_open')}</li>
            </ol>
        </>
    )
}

/**
 * The bell's offer to turn notifications on for this device, at the top of
 * its panel (LATER_CHANGES_PLAN.md §7.76): there while it can be taken up, and
 * gone for good in this browser on Not now. Nothing where the company hasn't
 * turned them on, or the browser can't.
 */
export function DeviceAsk({ api, settings, onNotNow }: {
    api: string
    /** Where they choose what reaches their devices. */
    settings: string
    /** The strip goes, with the button the focus was on. */
    onNotNow: () => void
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const action = useBusyAction()
    const { data: here, mutate } = useThisDevice(api)
    const before = useSyncExternalStore(subscribeNever, notNow, () => true)
    const [gone, setGone] = useState(false)
    const [on, setOn] = useState(false)
    // An iPhone's steps are the offer to install's own: once that's in the panel, or done, they aren't said twice.
    const steps = !useInstallOffer()?.choice
    const possible = !!here && !here.id && (here.support === 'ok' || (here.support === 'add-to-home' && steps)) && !before && !gone
    const { data: offer } = useSWR<Offer>(possible ? api : null, fetcher)

    if (on) {
        return (
            <div className="ui-notices-ask" role="status">
                <span className="ui-notice-icon" aria-hidden="true"><Icon icon={CheckCircleIcon} size={16} /></span>
                <div>
                    <p>{t('device_notices_on_here')}</p>
                    <div className="ui-notices-ask-end"><Link className="ui-field-link" href={settings}>{t('device_notices_settings')}</Link></div>
                </div>
            </div>
        )
    }
    const key = offer?.data?.offered ? offer.data.publicKey : undefined
    if (!possible || !key) return null

    const turnOn = async () => {
        const result = await turnOnHere(api, key)
        if (typeof result === 'string') {
            showToast(t(result === 'refused' ? 'device_notices_refused' : 'device_notices_failed'), 'error')
            // Refused for good, it can be allowed only in the browser: the strip goes.
            void mutate()
            return
        }
        setOn(true)
        void mutate({ support: 'ok', id: result.id }, { revalidate: false })
    }
    const later = () => {
        try { localStorage.setItem(NOT_NOW, '1') } catch { /* Asked again next time. */ }
        setGone(true)
        onNotNow()
    }

    return (
        <div className="ui-notices-ask">
            <span className="ui-notice-icon" aria-hidden="true"><Icon icon={DeviceMobileIcon} size={16} /></span>
            <div>
                {here.support === 'ok' ? <p>{t('device_notices_offer')}</p> : <AddToHomeSteps />}
                <div className="ui-notices-ask-end">
                    {here.support === 'ok' && <Button size="sm" variant="primary" busy={!!action.is('on')} onClick={() => { void action.run('on', turnOn) }}>{t('device_notices_enable')}</Button>}
                    <Button size="sm" variant="quiet" disabled={action.running} onClick={later}>{t('device_notices_not_now')}</Button>
                </div>
            </div>
        </div>
    )
}

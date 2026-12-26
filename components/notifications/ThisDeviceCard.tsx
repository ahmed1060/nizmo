'use client'

import { Button, Card, Row, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { turnOffHere, turnOnHere, useThisDevice } from '@/lib/device-notices-client'
import { useBusyAction } from '@/lib/useBusyAction'
import { AddToHomeSteps } from './DeviceAsk'

/**
 * Notifications on the device in hand: on or off, with one to try
 * (LATER_CHANGES_PLAN.md §7.76). Where the browser can't, or was told not to,
 * what to do about it stands in the buttons' place.
 */
export function ThisDeviceCard({ api, publicKey, onChanged }: { api: string; publicKey: string; onChanged?: () => void }) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const action = useBusyAction()
    const { data: here, error, isValidating, mutate } = useThisDevice(api)
    const on = !!here?.id

    const turnOn = async () => {
        const result = await turnOnHere(api, publicKey)
        if (typeof result === 'string') showToast(t(result === 'refused' ? 'device_notices_refused' : 'device_notices_failed'), 'error')
        await mutate()
        onChanged?.()
    }
    const turnOff = async () => {
        if (!here?.id || !(await turnOffHere(api, here.id))) return showToast(t('error_generic'), 'error')
        await mutate({ support: here.support, id: null }, { revalidate: false })
        onChanged?.()
    }
    const test = async () => {
        const res = await fetch(`${api}/${here?.id}/test`, { method: 'POST' }).catch(() => null)
        if (res?.ok) return showToast(t('device_notices_test_sent'), 'success')
        showToast(res ? apiErrorText(await res.text(), t('error_generic')) : t('error_generic'), 'error')
        // Found to be off meanwhile, it's shown so.
        await mutate()
        onChanged?.()
    }

    const why = here?.support === 'blocked' ? t('device_notices_blocked')
        : here?.support === 'unsupported' ? t('device_notices_unsupported')
        : here?.support === 'app' ? t('device_notices_in_app') : null

    return (
        <Card title={t('device_notices_this')}>
            {here?.support === 'add-to-home' ? <div className="ui-notices-steps"><AddToHomeSteps /></div> : (
                <ul className="ui-rows ui-rows-flush" aria-label={t('device_notices_this')}>
                    <Row title={t('device_notices_here')} detail={error ? t('error_generic') : why ?? undefined}
                        end={error ? <Button size="sm" busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>
                            : !here ? <StatusBadge tone="neutral">{t('loading')}</StatusBadge> : <>
                                <StatusBadge tone={on ? 'good' : 'neutral'}>{t(on ? 'advances_on' : 'advances_off_badge')}</StatusBadge>
                                {on && <Button size="sm" variant="quiet" busy={!!action.is('test')} disabled={action.running} onClick={() => { void action.run('test', test) }}>{t('device_notices_test')}</Button>}
                                {on ? <Button size="sm" variant="secondary" busy={!!action.is('off')} disabled={action.running} onClick={() => { void action.run('off', turnOff) }}>{t('settings_turn_off')}</Button>
                                    : here.support === 'ok' && <Button size="sm" variant="primary" busy={!!action.is('on')} disabled={action.running} onClick={() => { void action.run('on', turnOn) }}>{t('settings_turn_on')}</Button>}
                            </>} />
                </ul>
            )}
        </Card>
    )
}

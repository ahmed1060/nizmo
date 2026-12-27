'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { Button, StatusBadge, type StatusTone } from '@/components/ui'
import type { NoticeKind } from '@/lib/tax-notices'

/** What a line from the Tax Authority is drawn with, on a client's page and in the client's own portal. */

const TONE: Record<NoticeKind, StatusTone> = { LETTERS: 'progress', ALERTS: 'waiting', BELL: 'neutral' }

export function NoticeKindBadge({ kind }: { kind: NoticeKind }) {
    const { t } = useLanguage()
    return <StatusBadge tone={TONE[kind]}>{t(`tax_notice_${kind}`)}</StatusBadge>
}

/** A letter's number, as it's typed into the portal. */
export function LetterNumber({ number }: { number: string }) {
    const { t } = useLanguage()
    const [before, after = ''] = t('tax_notice_number').split('{number}')
    return <div className="ui-hint">{before}<bdi dir="ltr" className="ui-num">{number}</bdi>{after}</div>
}

/** What an alert or a notification says, in the portal's own words: two lines of it, and Show more where that cuts it. */
export function NoticeText({ text }: { text: string }) {
    const { t } = useLanguage()
    const id = useId()
    const box = useRef<HTMLDivElement>(null)
    const [open, setOpen] = useState(false)
    const [cut, setCut] = useState(false)
    // Measured, as what fits in two lines depends on the screen. Open, it isn't cut, so what was found stands.
    useEffect(() => {
        const el = box.current
        if (!el || open) return
        const observer = new ResizeObserver(() => { if (el.clientHeight) setCut(el.scrollHeight > el.clientHeight + 1) })
        observer.observe(el)
        return () => observer.disconnect()
    }, [open, text])
    return (
        <>
            <div ref={box} id={id} className={`ui-hint${open ? '' : ' ui-clamp'}`}><bdi>{text}</bdi></div>
            {(cut || open) && <Button variant="quiet" size="sm" className="ui-notice-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{t(open ? 'tax_notice_less' : 'tax_notice_more')}</Button>}
        </>
    )
}

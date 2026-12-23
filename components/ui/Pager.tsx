'use client'

import { useEffect, useId, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { CaretLeftIcon, CaretRightIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useAddressPage } from '@/components/filters/useAddressState'
import { Icon } from './Icon'

/**
 * The pages to offer: the first, the last, and the current one with its
 * neighbours; `null` where pages are skipped. Never more than seven entries,
 * so the row fits a phone.
 */
export function pageWindow(page: number, pageCount: number): (number | null)[] {
    if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1)
    const near = [page - 1, page, page + 1].filter(p => p > 1 && p < pageCount)
    // At either end, show three in a row so the row keeps its length.
    const middle = page <= 3 ? [2, 3, 4] : page >= pageCount - 2 ? [pageCount - 3, pageCount - 2, pageCount - 1] : near
    const out: (number | null)[] = [1]
    if (middle[0] > 2) out.push(null)
    out.push(...middle)
    if (middle[middle.length - 1] < pageCount - 1) out.push(null)
    out.push(pageCount)
    return out
}

/**
 * The page to show when the pages have changed under it: the same one, or
 * the last there is now. Deleting the only item on the last page leaves that
 * page empty, and an empty list shows its empty state without the pager, so
 * there'd be no way back.
 */
export function pageInRange(page: number, pageCount: number): number {
    return Math.max(1, Math.min(page, pageCount))
}

/** One page of a list the screen already has whole: the page asked for, or the last there is. */
export function pageOf<T>(rows: readonly T[], asked: number, limit: number): { shown: T[]; page: number; pageCount: number } {
    const pageCount = Math.ceil(rows.length / limit)
    const page = pageInRange(asked, pageCount)
    return { shown: rows.slice((page - 1) * limit, page * limit), page, pageCount }
}

/**
 * Such a list a page at a time, as a client's sections are: the rows to
 * show, and what its Pager needs. Its page is in the address under `key`,
 * so coming back to the screen finds it as it was left.
 */
export function usePaged<T>(rows: readonly T[], limit: number, key: string) {
    const [asked, setPage] = useAddressPage(key)
    return { ...pageOf(rows, asked, limit), setPage }
}

/**
 * The page a typed number names, or null when it names none: a whole number
 * from 1 to the last page. Arabic-Indic and Persian digits count, since an
 * Arabic keyboard types them.
 */
export function typedPage(text: string, pageCount: number): number | null {
    const latin = text.trim()
        .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
        .replace(/[\u06f0-\u06f9]/g, d => String(d.charCodeAt(0) - 0x06f0))
    if (!/^\d+$/.test(latin)) return null
    const n = Number(latin)
    return n >= 1 && n <= pageCount ? n : null
}

/**
 * The box that takes a page number in place of the dots (or, on a phone, of
 * "Page 2 of 9"). Enter or Go goes there; Escape, or leaving the box, puts
 * the dots back. A number outside the pages marks the box and says the range.
 */
function PageJump({ pageCount, onGo, onClose }: {
    pageCount: number
    onGo: (page: number) => void
    /** `refocus` when the opener should take the focus back (Escape). */
    onClose: (refocus: boolean) => void
}) {
    const { t, locale } = useLanguage()
    const num = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const [text, setText] = useState('')
    const [invalid, setInvalid] = useState(false)
    const input = useRef<HTMLInputElement>(null)
    const errorId = useId()
    useEffect(() => { input.current?.focus() }, [])

    const range = t('ui_page_jump_invalid').replace('{first}', num(1)).replace('{last}', num(pageCount))
    const submit = (e: FormEvent) => {
        e.preventDefault()
        const target = typedPage(text, pageCount)
        if (target === null) {
            setInvalid(true)
            input.current?.select()
            return
        }
        onGo(target)
    }
    const onKeyDown = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        onClose(true)
    }
    // Focus moving within the box (to Go) keeps it open; anywhere else closes it.
    const onBlur = (e: FocusEvent<HTMLFormElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onClose(false)
    }
    return (
        <form className="ui-pager-jump" onSubmit={submit} onKeyDown={onKeyDown} onBlur={onBlur} noValidate>
            <input
                ref={input}
                className="ui-input ui-pager-jump-input"
                type="text"
                inputMode="numeric"
                enterKeyHint="go"
                autoComplete="off"
                aria-label={t('ui_page_jump_number')}
                placeholder={`${num(1)}–${num(pageCount)}`}
                title={range}
                value={text}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? errorId : undefined}
                onChange={e => { setText(e.target.value); setInvalid(false) }}
            />
            {/* Pressing Go mustn't take the focus first: on a phone the box would close before the tap lands. */}
            <button type="submit" className="ui-pager-page ui-pager-jump-go" onMouseDown={e => e.preventDefault()}>
                {t('ui_page_jump_go')}
            </button>
            {invalid && <span id={errorId} className="ui-visually-hidden" role="alert">{range}</span>}
        </form>
    )
}

/**
 * A list's footer (DESIGN.md §5.4): how many items, on the start side, and the
 * pages on the end side. Previous and next point the reading direction's way.
 * On a phone the numbers give way to "Page 2 of 9" between previous and next,
 * which fits however many pages there are at full touch size.
 *
 * The dots where pages are skipped, and on a phone "Page 2 of 9", open a box
 * to type any page's number and go there, so a page in the middle is one
 * step away.
 */
export function Pager({ page, pageCount, onPage, summary }: {
    page: number
    pageCount: number
    onPage: (page: number) => void
    /** Such as "18 tasks". */
    summary?: ReactNode
}) {
    const { t, locale } = useLanguage()
    const num = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const label = (p: number) => t('ui_page_of').replace('{page}', num(p)).replace('{pages}', num(pageCount))
    /** Which opener's box is open: `gap-<index>` for dots, `where` for the phone's "Page 2 of 9". */
    const [jumpAt, setJumpAt] = useState<string | null>(null)
    /** The opener to take the focus back once its box closes with Escape. */
    const refocus = useRef<string | null>(null)
    const opener = (key: string) => (el: HTMLButtonElement | null) => {
        if (el && refocus.current === key) {
            refocus.current = null
            el.focus()
        }
    }
    const close = (key: string) => (back: boolean) => {
        if (back) refocus.current = key
        setJumpAt(open => (open === key ? null : open))
    }
    const go = (target: number) => {
        setJumpAt(null)
        if (target !== page) onPage(target)
    }
    const jump = (key: string) => <PageJump pageCount={pageCount} onGo={go} onClose={close(key)} />
    return (
        <div className="ui-pager">
            <span>{summary}</span>
            {pageCount > 1 && (
                <nav className="ui-pager-pages" aria-label={label(page)}>
                    <button type="button" className="ui-pager-page" aria-label={t('previous_page')} disabled={page <= 1} onClick={() => onPage(page - 1)}>
                        <Icon icon={CaretLeftIcon} size={16} directional />
                    </button>
                    <span className="ui-pager-numbers">
                        {pageWindow(page, pageCount).map((p, i) => {
                            if (p !== null) return (
                                <button key={p} type="button" className="ui-pager-page" aria-label={label(p)} aria-current={p === page ? 'page' : undefined} onClick={() => onPage(p)}>
                                    {num(p)}
                                </button>
                            )
                            const key = `gap-${i}`
                            return jumpAt === key
                                ? <span key={key} className="ui-pager-jump-slot">{jump(key)}</span>
                                : (
                                    <button key={key} ref={opener(key)} type="button" className="ui-pager-page ui-pager-gap" aria-label={t('ui_page_jump')} title={t('ui_page_jump')} onClick={() => setJumpAt(key)}>
                                        …
                                    </button>
                                )
                        })}
                    </span>
                    {/* A phone has no room for the numbers: where you are, between previous and next, and a tap to go to any page. */}
                    {jumpAt === 'where'
                        ? <span className="ui-pager-where-slot">{jump('where')}</span>
                        : (
                            <button ref={opener('where')} type="button" className="ui-pager-where" aria-label={t('ui_page_jump_where').replace('{where}', label(page))} onClick={() => setJumpAt('where')}>
                                {label(page)}
                            </button>
                        )}
                    <button type="button" className="ui-pager-page" aria-label={t('next_page')} disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
                        <Icon icon={CaretRightIcon} size={16} directional />
                    </button>
                </nav>
            )}
        </div>
    )
}

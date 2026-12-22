'use client'

import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type Ref } from 'react'
import { CheckIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { Icon } from './Icon'
import { cx } from './cx'
import type { FieldControlProps } from './Field'

/** A code's length: the six digits an authenticator app shows and Nizmo's emails send. */
export const CODE_BOXES = 6

/**
 * How long a right code shows its check before what it opens goes on: long
 * enough to see, short enough not to wait on (§7.58).
 */
export const VERIFIED_PAUSE_MS = 500

/** Typed or pasted, to its digits: Arabic ones as a phone's Arabic keyboard types them, nothing else. */
export function digitsOf(typed: string): string {
    return typed
        .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
        .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0))
        .replace(/\D/g, '')
}

/** A code as its six boxes, each a digit or empty. */
export function codeCells(code: string): string[] {
    const digits = digitsOf(code).slice(0, CODE_BOXES)
    return Array.from({ length: CODE_BOXES }, (_, i) => digits[i] ?? '')
}

/** Whether every box has its digit. */
export function codeComplete(cells: string[]): boolean {
    return cells.length === CODE_BOXES && cells.every(c => c !== '')
}

/**
 * A box's new text, as the browser gives it: the boxes after it, and the box
 * to go to next (or null, to stay).
 *
 * - Nothing: that box is emptied, and the focus stays.
 * - One digit: it's the box's, and the focus moves on.
 * - Two, in a box that had one: the one typed over the old, as a box whose
 *   digit wasn't selected gets it beside the old one.
 * - Six or more, as a phone fills the code from its message: the whole code,
 *   the last six (a phone adds it after what was there).
 * - A few more: typed fast or pasted, from this box on.
 */
export function typedInto(cells: string[], at: number, typed: string): { cells: string[]; next: number | null } {
    const digits = digitsOf(typed)
    const out = cells.slice()
    if (!digits) {
        out[at] = ''
        return { cells: out, next: null }
    }
    if (digits.length >= CODE_BOXES) return { cells: codeCells(digits.slice(-CODE_BOXES)), next: CODE_BOXES - 1 }
    if (digits.length === 1) {
        out[at] = digits
        return { cells: out, next: Math.min(at + 1, CODE_BOXES - 1) }
    }
    if (digits.length === 2 && cells[at]) {
        out[at] = digits[0] === cells[at] ? digits[1] : digits[0]
        return { cells: out, next: Math.min(at + 1, CODE_BOXES - 1) }
    }
    return spread(cells, at, digits)
}

/**
 * Pasted into a box: a whole code fills every box, whichever box it was
 * pasted into, "123 456" too; part of one, from that box on.
 */
export function pastedInto(cells: string[], at: number, pasted: string): { cells: string[]; next: number | null } {
    const digits = digitsOf(pasted)
    if (!digits) return { cells, next: null }
    if (digits.length >= CODE_BOXES) return { cells: codeCells(digits), next: CODE_BOXES - 1 }
    return spread(cells, at, digits)
}

/**
 * A key that types again the digit its box already shows, as a code typed
 * again from the start after a wrong one: the box's text doesn't change, so
 * the browser sends no change, and the key has to move the focus on (and
 * send a full code) itself. Any other key is left to the box.
 */
export function retypedDigit(cells: string[], at: number, key: string): string | null {
    const digit = key.length === 1 ? digitsOf(key) : ''
    return digit && cells[at] === digit ? digit : null
}

/** The first box to the page's own ref, as either kind of ref. */
function assignRef(ref: Ref<HTMLInputElement> | undefined, el: HTMLInputElement | null) {
    if (typeof ref === 'function') ref(el)
    else if (ref) ref.current = el
}

function spread(cells: string[], at: number, digits: string): { cells: string[]; next: number | null } {
    const out = cells.slice()
    let i = at
    for (const d of digits) {
        if (i >= CODE_BOXES) break
        out[i++] = d
    }
    return { cells: out, next: Math.min(i, CODE_BOXES - 1) }
}

/**
 * Whether an edit sends the code by itself: when it fills the last empty box,
 * when it's a whole code pasted or filled in, or when the last box is typed
 * over, as after a wrong code typed again from the start. A digit put right
 * in the middle of a full code waits for Verify, or Enter.
 */
export function sendsItself(before: string[], after: string[], at: number, whole: boolean): boolean {
    if (!codeComplete(after)) return false
    return whole || !codeComplete(before) || at === CODE_BOXES - 1
}

/**
 * A code of six digits as six boxes (DESIGN.md §5.3; LATER_CHANGES_PLAN.md
 * §7.58), for every code Nizmo asks for: signing in, the step-up dialog, two
 * factor's setup, an email's and a new password's.
 *
 * Each box takes one digit and moves the focus on; a pasted or filled-in
 * code fills them all; Backspace in an empty box goes back. Once the sixth
 * is typed, the code is sent by itself: the form round it is submitted, as
 * Verify would, which stays for anybody who'd rather press it. `autoSend`
 * off, as a new password's form needs the passwords after it, leaves it to
 * the form's button.
 *
 * Motion, small and quick (§8): a box settles in as it's filled, the one
 * being typed in glows, they rise in turn while the code is checked, a wrong
 * one shakes the row, a right one turns them green with a check. "Reduce
 * motion" keeps the colours and drops the movement.
 *
 * The first box takes the Field's label, hint and error; the others are
 * named by their place. The row is left to right in either language, as a
 * code is read.
 */
export function CodeBoxes({ value, onChange, field, name, autoFocus = false, autoSend = true, checking = false, verified = false, error = null, disabled = false, inputRef }: {
    value: string
    onChange: (code: string) => void
    /** The Field's id, hint and error for the first box. */
    field: FieldControlProps
    /** The first box's name, for what goes back to it, as `input[name="code"]`. */
    name?: string
    autoFocus?: boolean
    /** Send the code once the sixth digit is in (default), or leave it to the form's button. */
    autoSend?: boolean
    /** The code is being checked: the boxes can't be changed, and rise in turn. */
    checking?: boolean
    /** The code was right: green, with a check. */
    verified?: boolean
    /** What's wrong with the code, as a stable key or text: each new one shakes the row. */
    error?: string | null
    disabled?: boolean
    /** The first box, for a page that moves the focus to it. */
    inputRef?: Ref<HTMLInputElement>
}) {
    const { t } = useLanguage()
    const row = useRef<HTMLDivElement>(null)
    const boxes = useRef<(HTMLInputElement | null)[]>([])
    // Sent once the page has the new code: its form reads its own copy. Each
    // edit that sends asks again, so the same whole code pasted after a wrong
    // try is sent too; an edit that doesn't send drops what was asked.
    const sendNext = useRef(false)
    const [sendAsks, setSendAsks] = useState(0)

    // The boxes as shown, with a gap where a digit was deleted; the page's
    // code is their digits. A code the page changes itself, as emptied for a
    // new one, is shown as it is.
    const [cells, setCells] = useState(() => codeCells(value))
    if (cells.join('') !== digitsOf(value).slice(0, CODE_BOXES)) setCells(codeCells(value))

    // Each new error, and each check that ended with one still there, shakes
    // the row once; two names for the shake, so a second starts again.
    const [seen, setSeen] = useState({ error, checking, shakes: 0 })
    if (seen.error !== error || seen.checking !== checking) {
        const shake = !!error && (error !== seen.error || (seen.checking && !checking))
        setSeen({ error, checking, shakes: seen.shakes + (shake ? 1 : 0) })
    }

    const locked = checking || verified || disabled

    useEffect(() => {
        if (!sendNext.current) return
        sendNext.current = false
        if (!codeComplete(codeCells(value)) || locked) return
        const form = row.current?.closest('form')
        if (!form) return
        if (typeof form.requestSubmit === 'function') form.requestSubmit()
        else form.querySelector<HTMLButtonElement>('button[type="submit"]')?.click()
    }, [value, locked, sendAsks])

    const focusBox = (i: number) => {
        const box = boxes.current[Math.max(0, Math.min(CODE_BOXES - 1, i))]
        box?.focus()
        box?.select()
    }

    const apply = (next: { cells: string[]; next: number | null }, at: number, whole: boolean) => {
        sendNext.current = autoSend && sendsItself(cells, next.cells, at, whole)
        if (sendNext.current) setSendAsks(n => n + 1)
        setCells(next.cells)
        onChange(next.cells.join(''))
        if (next.next !== null) focusBox(next.next)
    }

    const onKey = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
        if (locked) return
        const again = e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing ? null : retypedDigit(cells, i, e.key)
        if (again) {
            e.preventDefault()
            apply(typedInto(cells, i, again), i, false)
        } else if (e.key === 'Backspace' && !cells[i] && i > 0) {
            e.preventDefault()
            sendNext.current = false
            const out = cells.slice()
            out[i - 1] = ''
            setCells(out)
            onChange(out.join(''))
            focusBox(i - 1)
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault()
            focusBox(i - 1)
        } else if (e.key === 'ArrowRight') {
            e.preventDefault()
            focusBox(i + 1)
        } else if (e.key === 'Home') {
            e.preventDefault()
            focusBox(0)
        } else if (e.key === 'End') {
            e.preventDefault()
            focusBox(CODE_BOXES - 1)
        }
    }

    const onPaste = (i: number, e: ClipboardEvent<HTMLInputElement>) => {
        e.preventDefault()
        if (locked) return
        const pasted = e.clipboardData.getData('text')
        apply(pastedInto(cells, i, pasted), i, digitsOf(pasted).length >= CODE_BOXES)
    }

    return (
        <div className="ui-code-entry">
            <div ref={row} dir="ltr" className={cx('ui-code-row', checking && 'is-checking', verified && 'is-verified', seen.shakes > 0 && `ui-code-shake-${seen.shakes % 2}`)}
                aria-busy={checking || undefined}>
                {cells.map((digit, i) => (
                    <input key={i}
                        ref={el => {
                            boxes.current[i] = el
                            if (i === 0) assignRef(inputRef, el)
                        }}
                        id={i === 0 ? field.id : undefined}
                        name={i === 0 ? name : undefined}
                        className={cx('ui-code-box', digit && 'is-filled')}
                        type="text" inputMode="numeric" pattern="[0-9]*" dir="ltr" spellCheck={false}
                        // The phone offers the code from its message in the first box; the others take one digit.
                        autoComplete={i === 0 ? 'one-time-code' : 'off'}
                        aria-label={i === 0 ? undefined : t('code_digit').replace('{n}', String(i + 1)).replace('{total}', String(CODE_BOXES))}
                        aria-describedby={field['aria-describedby']}
                        aria-invalid={field['aria-invalid']}
                        autoFocus={autoFocus && i === 0}
                        readOnly={checking || verified}
                        disabled={disabled}
                        value={digit}
                        onChange={e => { if (!locked) apply(typedInto(cells, i, e.target.value), i, digitsOf(e.target.value).length >= CODE_BOXES) }}
                        onKeyDown={e => onKey(i, e)}
                        onPaste={e => onPaste(i, e)}
                        onFocus={e => e.target.select()} />
                ))}
            </div>
            {verified && (
                <p className="ui-code-verified" role="status">
                    <Icon icon={CheckIcon} size={16} weight="bold" />
                    {t('code_verified')}
                </p>
            )}
        </div>
    )
}

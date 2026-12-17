'use client'

import { useEffect, useRef, useState, type FormEvent, type Ref } from 'react'
import { useSession } from 'next-auth/react'
import { Button, ButtonLink, CodeBoxes, Dialog, DialogActions, Field, VERIFIED_PAUSE_MS } from '@/components/ui'
import { stepUpWaiting } from '@/lib/step-up-waiting'
import { stepUpCheck, stepUpWait } from '@/lib/step-up-check'
import { codeDigits, isCode } from '@/lib/security-forms'
import { SignInWait } from '@/components/SignInWait'
import { countOf } from '@/lib/plural'
import { useLanguage } from '@/context/LanguageContext'

/**
 * Step-up confirmation for high-risk actions (ROLES_PLAN.md §6.15), for every
 * screen at once.
 *
 * A high-risk route answers 403 with `code: STEP_UP_REQUIRED` when the session
 * has not confirmed recently. This catches that answer, asks for the
 * authenticator code, has the server check it (a session update — the server
 * writes the time into the signed token, never the browser), and sends the
 * original request again; the screen that asked gets that second answer and
 * never knows. Cancelling hands it the refusal. `MFA_ENROL_REQUIRED` says to
 * set up two-factor authentication first. After five codes in fifteen
 * minutes the server checks none until they're over, and the session says
 * how long is left: that's counted down under the code, never said as a
 * wrong code (PR 267).
 *
 * On the building blocks' dialog, above every other one (DESIGN.md §5.5,
 * Dialog; PR 217): it was the last of the older pages' windows.
 */

type Ask = { kind: 'code' | 'enrol'; minutes: number }
/** What's said under the code: not six digits, not right, or not checked. */
export type CodeError = 'invalid' | 'wrong' | 'unchecked'

const ERROR_TEXT = { invalid: 'security_mfa_code_invalid', wrong: 'security_mfa_code_wrong', unchecked: 'step_up_unchecked' } as const

export default function StepUpInterceptor() {
    const { data: current, update } = useSession()
    const [ask, setAsk] = useState<Ask | null>(null)
    // Every request waiting on the prompt, settled together by its answer.
    const [waiting] = useState(stepUpWaiting)
    const [code, setCode] = useState('')
    const [error, setError] = useState<CodeError | null>(null)
    // When codes are checked again, after too many, by this browser's clock;
    // then, once that's past, that a code can be tried again.
    const [pausedUntil, setPausedUntil] = useState<number | null>(null)
    const [again, setAgain] = useState(false)
    const [checking, setChecking] = useState(false)
    // A right code, its check shown for a moment before the dialog closes (§7.58).
    const [verified, setVerified] = useState(false)
    // The code's field, to go back to with what's wrong under it.
    const field = useRef<HTMLInputElement>(null)
    // The latest update() for the patched fetch, which is installed once.
    const updateRef = useRef(update)
    useEffect(() => { updateRef.current = update }, [update])
    // What the session said before asking: a confirmation is a new time, not
    // one compared against this browser's clock, which may not agree.
    const previousRef = useRef<number | null>(null)
    useEffect(() => { previousRef.current = (current?.user as { stepUpAt?: number | null } | undefined)?.stepUpAt ?? null }, [current])

    useEffect(() => {
        const { fetch: inner } = window
        const waitFor = (kind: Ask['kind'], minutes: number) => waiting.wait(() => setAsk({ kind, minutes }))

        window.fetch = async (input, init) => {
            // A Request's body can be read once; keep a copy to send again.
            const again = input instanceof Request ? input.clone() : input
            const res = await inner(input, init)
            if (res.status !== 403) return res
            const body = await res.clone().json().catch(() => null)
            if (body?.code === 'MFA_ENROL_REQUIRED') {
                await waitFor('enrol', body.minutes ?? 60)
                return res
            }
            if (body?.code !== 'STEP_UP_REQUIRED') return res
            const confirmed = await waitFor('code', body.minutes ?? 60)
            return confirmed ? inner(again, init) : res
        }
        return () => { window.fetch = inner }
    }, [waiting])

    // What was typed is never kept: each time it opens, the field is empty.
    const close = (confirmed: boolean) => {
        waiting.settle(confirmed)
        setAsk(null)
        setCode('')
        setError(null)
        setPausedUntil(null)
        setAgain(false)
        setVerified(false)
    }
    // Not while the code is checked: its answer decides.
    const cancel = () => { if (!checking && !verified) close(false) }
    // The latest thing said under the code is the one shown.
    const wrongly = (problem: CodeError) => {
        setError(problem)
        setPausedUntil(null)
        setAgain(false)
        field.current?.focus()
    }

    const confirm = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (checking || verified) return
        // Said under the code before anything is sent, as signing in's is.
        if (!isCode(code)) return wrongly('invalid')
        setChecking(true)
        setError(null)
        try {
            const session = await updateRef.current({ stepUpCode: code.trim() })
            const check = stepUpCheck(session, previousRef.current)
            if (check === 'confirmed') {
                setVerified(true)
                setTimeout(() => close(true), VERIFIED_PAUSE_MS)
            } else if (check === 'paused') {
                // How long, as the server counted it, from this browser's own now.
                setPausedUntil(Date.now() + (stepUpWait(session) ?? 0) * 1000)
                setAgain(false)
                field.current?.focus()
            } else wrongly(check)
        } finally {
            setChecking(false)
        }
    }

    if (!ask) return null
    if (ask.kind === 'enrol') return <StepUpEnrolDialog onClose={() => close(false)} />
    return (
        <StepUpCodeDialog minutes={ask.minutes} code={code} error={error} checking={checking} verified={verified} field={field}
            pausedUntil={pausedUntil} again={again} onPauseOver={() => { setPausedUntil(null); setAgain(true) }}
            onCode={value => setCode(codeDigits(value))} onSubmit={confirm} onCancel={cancel} />
    )
}

/**
 * The code (DESIGN.md §5.5, Dialog): a form over the confirmation that sent
 * the action, which waits, open, for its answer. Why, and for how long it
 * won't be asked again, in the page's digits; the code's six digits in six
 * boxes left to right, sent by itself once the sixth is in (§7.58), what's
 * wrong said under them, a right one's check shown for a moment before it
 * closes; then Cancel and Confirm, in the form, Confirm for anybody who'd
 * rather press it.
 * After too many codes, the time until they're checked again is counted
 * down there instead, in even-width digits, then that a code can be tried
 * again. Confirm can still be pressed: the server says how long is left.
 */
export function StepUpCodeDialog({ minutes, code, error, checking, verified = false, field, pausedUntil = null, again = false, onPauseOver, onCode, onSubmit, onCancel }: {
    minutes: number
    code: string
    error: CodeError | null
    checking: boolean
    /** The code was right: its check, for a moment, before the dialog closes. */
    verified?: boolean
    field?: Ref<HTMLInputElement>
    pausedUntil?: number | null
    again?: boolean
    onPauseOver?: () => void
    onCode: (value: string) => void
    onSubmit: (e: FormEvent<HTMLFormElement>) => void
    onCancel: () => void
}) {
    const { t, locale } = useLanguage()
    return (
        <Dialog open onClose={onCancel} title={t('step_up_title')} aboveAll>
            <form className="ui-form" noValidate onSubmit={onSubmit}>
                <p>{t('step_up_hint').replace('{minutes}', countOf(t, locale, minutes, 'minutes'))}</p>
                <Field label={t('step_up_code')} hint={again ? <span role="status">{t('step_up_wait_over')}</span> : undefined} error={pausedUntil
                    ? <span className="ui-num"><SignInWait kind="code" until={pausedUntil} onOver={() => onPauseOver?.()} /></span>
                    : error ? t(ERROR_TEXT[error]) : undefined}>{p => (
                    // The one thing it asks for, so it takes the focus as it opens. Six digits at most by
                    // what's kept (codeDigits), not by the field: cut at six, "123 456" pasted lost its 6.
                    <CodeBoxes field={p} inputRef={field} name="code" autoFocus value={code} onChange={onCode}
                        checking={checking} verified={verified} error={pausedUntil ? null : error} />
                )}</Field>
                <DialogActions>
                    <Button onClick={onCancel} disabled={checking || verified}>{t('cancel')}</Button>
                    <Button type="submit" variant="primary" busy={checking} disabled={verified}>{t('step_up_confirm')}</Button>
                </DialogActions>
            </form>
        </Dialog>
    )
}

/** For an account without two-factor sign-in: the action needs it, with Cancel and the way to set it up. */
export function StepUpEnrolDialog({ onClose }: { onClose: () => void }) {
    const { t } = useLanguage()
    return (
        <Dialog open onClose={onClose} title={t('step_up_enrol_title')} aboveAll actions={<>
            <Button onClick={onClose}>{t('cancel')}</Button>
            <ButtonLink variant="primary" href="/dashboard/security-settings" onClick={onClose}>{t('step_up_enrol_go')}</ButtonLink>
        </>}>
            <p>{t('step_up_enrol_hint')}</p>
        </Dialog>
    )
}

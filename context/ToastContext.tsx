'use client'

import React, { createContext, useContext, useState, useCallback, useEffect, useRef, Suspense } from 'react'
import { createPortal } from 'react-dom'
import { usePathname, useSearchParams } from 'next/navigation'
import { CheckCircleIcon, InfoIcon, WarningCircleIcon, WarningIcon, XIcon } from '@phosphor-icons/react/ssr'
import { useHydrated } from '@/lib/useHydrated'
import { useLanguage } from '@/context/LanguageContext'
import { Icon, type PhosphorIcon } from '@/components/ui/Icon'

type ToastType = 'success' | 'error' | 'info' | 'warning'

export interface Toast {
    id: string
    message: string
    type: ToastType
    /** How many times it came again while showing (withToast). */
    repeat?: number
    /** When it was last shown or came again, in the list's own order (withToast). */
    seen?: number
    /** Says a save failed for want of a connection (components/ConnectionStatus.tsx). */
    connection?: boolean
    /** When it was added, in milliseconds (withToast). */
    at?: number
}

interface ToastContextType {
    showToast: (message: string, type?: ToastType, options?: { connection?: boolean }) => void
}

const ToastContext = createContext<ToastContextType | undefined>(undefined)

/**
 * How long a toast stays up, or null for an error, which has no clock: it may
 * say what to fix, and no clock suits everyone reading it, a screen reader's
 * virtual cursor among them, which moves neither pointer nor focus (WCAG
 * 2.2.1; accessibility audit of 4 October 2026, M1; review on #49). It goes
 * instead once the person moves on (afterMovingOn). The others go after five
 * seconds of not being looked at: the clock stops while the pointer, a finger
 * or focus is on the toast.
 */
export function toastLifetime(type: ToastType): number | null {
    return type === 'error' ? null : 5000
}

/**
 * The toasts left once the person moves on: a tap or click anywhere but on a
 * toast, or another page. Errors go then. They used to stay until their ✕
 * was found, over a phone's buttons; the tap that does something else now
 * takes them away. The others keep their own clock.
 */
export function afterMovingOn(list: Toast[]): Toast[] {
    return list.some(t => t.type === 'error') ? list.filter(t => t.type !== 'error') : list
}

/** At most this many toasts show at once; the oldest goes first. */
export const MAX_TOASTS = 5

/**
 * How close together a connection toast and another error come from the same
 * failed save. Offline, a save is stopped before it leaves the browser, which
 * says so (connection_save_offline), and then the screen's own catch shows its
 * "Something went wrong" too: two errors for one save (review on #489).
 */
export const SAME_FAILURE_MS = 2000

/**
 * The list with a new toast added. The same message of the same kind
 * doesn't stack a copy (a retried action that fails again): the one already
 * showing stays, where it is and under its own key, and counts the repeat,
 * which starts its clock again and reads its text out again. Replaced by a
 * new one, it was taken down and put up again, and focus on its ✕ was lost
 * (review on #37). The list keeps only the MAX_TOASTS shown most recently:
 * errors stay until the person moves on, so without a limit a burst of them
 * piled up past the bottom of the screen (Codex review on #37). A toast that
 * came again counts from then, though it keeps its place: counted by place,
 * the next new toast took down the one just repeated (Codex review on #49).
 */
export function withToast(list: Toast[], toast: Toast): Toast[] {
    if (toast.type === 'error') {
        const near = (t: Toast) => t.type === 'error' && Math.abs((toast.at ?? 0) - (t.at ?? 0)) < SAME_FAILURE_MS
        // A screen's own error right after a connection toast says less about the same failure: it's dropped.
        if (!toast.connection && list.some(t => t.connection && near(t))) return list
        // The connection toast after a screen's own error: that error goes, and this one says why.
        if (toast.connection) list = list.filter(t => t.connection || !near(t))
    }
    const seen = list.reduce((n, t) => Math.max(n, t.seen ?? 0), 0) + 1
    const same = list.find(t => t.type === toast.type && t.message === toast.message)
    // Its time is the latest: a connection toast that came again stands for the retry's failure too (Codex review on #510).
    if (same) return list.map(t => (t === same ? { ...t, repeat: (t.repeat ?? 0) + 1, seen, ...(toast.at !== undefined && { at: toast.at }) } : t))
    const next = [...list, { ...toast, seen }]
    if (next.length <= MAX_TOASTS) return next
    // The ones shown longest ago go; among those never counted, the first in the list.
    const newest = next.map((t, i) => ({ t, i })).sort((a, b) => (b.t.seen ?? 0) - (a.t.seen ?? 0) || b.i - a.i)
    const kept = new Set(newest.slice(0, MAX_TOASTS).map(({ t }) => t))
    return next.filter(t => kept.has(t))
}

/**
 * Calls onMove when the page changes, its query included: a tab or a filter
 * is often only the query, and moving to one with the keyboard, or Back,
 * left an error over the new view (review on #49). Its own component, in
 * its own Suspense boundary: reading the query in the provider would hold
 * the whole app back for it.
 */
function PageChanges({ onMove }: { onMove: () => void }) {
    const page = `${usePathname()}?${useSearchParams().toString()}`
    const shown = useRef(page)
    useEffect(() => {
        if (page === shown.current) return
        shown.current = page
        onMove()
    }, [page, onMove])
    return null
}

/**
 * Each kind's meaning (DESIGN.md §2.3), its colour a bar on the toast's
 * start edge, and its icon before the words, so the colour is never the
 * only signal.
 */
const LOOKS: Record<ToastType, { tone: 'good' | 'problem' | 'waiting' | 'neutral'; icon: PhosphorIcon }> = {
    success: { tone: 'good', icon: CheckCircleIcon },
    error: { tone: 'problem', icon: WarningCircleIcon },
    warning: { tone: 'waiting', icon: WarningIcon },
    info: { tone: 'neutral', icon: InfoIcon },
}

/**
 * One toast (DESIGN.md §5.5, "Toast"): its own clock, paused while hovered
 * or focused. Its look is the building blocks' (components/ui/ui.css): it
 * was white whatever the theme, its bar on the left in Arabic too, and its
 * ✕ a letter.
 */
export function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: string) => void }) {
    const { t } = useLanguage()
    const lifetime = toastLifetime(toast.type)
    // Pointer and focus each hold the clock; it runs again only when neither
    // is on the toast (leaving with one shouldn't restart it while the other
    // stays: Codex review on #37).
    const [hovered, setHovered] = useState(false)
    const [focused, setFocused] = useState(false)
    const paused = hovered || focused
    const remaining = useRef(lifetime ?? 0)
    const repeat = toast.repeat ?? 0
    const counted = useRef(repeat)
    useEffect(() => {
        if (lifetime === null || paused) return
        // Come again: a whole lifetime from now.
        if (counted.current !== repeat) { counted.current = repeat; remaining.current = lifetime }
        const started = Date.now()
        const timer = setTimeout(() => onDismiss(toast.id), remaining.current)
        return () => {
            clearTimeout(timer)
            remaining.current = Math.max(0, remaining.current - (Date.now() - started))
        }
    }, [lifetime, paused, onDismiss, toast.id, repeat])
    // In view when it comes, and when it comes again: a stack taller than a small screen scrolls,
    // and the newest was below what showed (review on #37).
    const box = useRef<HTMLDivElement>(null)
    useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }) }, [repeat])

    const look = LOOKS[toast.type]
    return (
        <div
            ref={box}
            className="ui-toast"
            data-tone={look.tone}
            // Pointer events: a finger on a phone holds the clock as a mouse does.
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            // Only when focus leaves the toast, not when it moves within it.
            onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false) }}
        >
            <Icon icon={look.icon} size={20} className="ui-toast-icon" />
            {/* Keyed by the repeat: only the text is put up again, so a screen reader reads it again while
                focus on Close stays where it is. */}
            <p key={repeat} className="ui-toast-text">{toast.message}</p>
            <button type="button" className="ui-toast-close" aria-label={t('close')} onClick={() => onDismiss(toast.id)}>
                <Icon icon={XIcon} size={16} />
            </button>
        </div>
    )
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
    const [toasts, setToasts] = useState<Toast[]>([])
    const mounted = useHydrated()

    const showToast = useCallback((message: string, type: ToastType = 'info', options?: { connection?: boolean }) => {
        const id = Math.random().toString(36).substring(2, 9)
        const toast: Toast = { id, message, type, at: Date.now(), ...(options?.connection ? { connection: true } : {}) }
        setToasts(prev => withToast(prev, toast))
    }, [])

    const removeToast = useCallback((id: string) => {
        setToasts(prev => prev.filter(t => t.id !== id))
    }, [])

    // Errors go once the person moves on (afterMovingOn): another page, or the same one with another
    // query (PageChanges)...
    const movedOn = useCallback(() => setToasts(afterMovingOn), [])
    // ...or a tap or click anywhere but on a toast. Listened for only while an error shows, and from the
    // next one on: the tap that led to the error came before it.
    const region = useRef<HTMLDivElement>(null)
    const showingError = toasts.some(t => t.type === 'error')
    useEffect(() => {
        if (!showingError) return
        const onDown = (e: PointerEvent) => {
            if (!region.current?.contains(e.target as Node)) setToasts(afterMovingOn)
        }
        document.addEventListener('pointerdown', onDown, true)
        return () => document.removeEventListener('pointerdown', onDown, true)
    }, [showingError])

    return (
        <ToastContext.Provider value={{ showToast }}>
            <Suspense fallback={null}><PageChanges onMove={movedOn} /></Suspense>
            {children}
            {mounted && createPortal(
                // At the screen's top end corner, over every dialog; never taller than the screen, a long
                // stack scrolls rather than running off it, and clicks go through where there's no toast
                // (components/ui/ui.css).
                <div ref={region} className="ui-toasts">
                    {/* Announced as they arrive (WCAG 4.1.3): the regions are always in the
                        page, so a screen reader is already listening when a toast is added.
                        Errors interrupt; the rest wait their turn. Not atomic (alert and
                        status are by default): only the toast just added is read, not every
                        one still showing (Codex review on #37). */}
                    <div role="alert" aria-atomic="false" className="ui-toasts-group">
                        {toasts.filter(t => t.type === 'error').map(toast => <ToastItem key={toast.id} toast={toast} onDismiss={removeToast} />)}
                    </div>
                    <div role="status" aria-atomic="false" className="ui-toasts-group">
                        {toasts.filter(t => t.type !== 'error').map(toast => <ToastItem key={toast.id} toast={toast} onDismiss={removeToast} />)}
                    </div>
                </div>,
                document.body
            )}
        </ToastContext.Provider>
    )
}

export function useToast() {
    const context = useContext(ToastContext)
    if (context === undefined) {
        throw new Error('useToast must be used within a ToastProvider')
    }
    return context
}

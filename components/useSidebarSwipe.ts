'use client'

import { useEffect } from 'react'
import { flushSync } from 'react-dom'
import { EDGE_KEPT, HELD_MS, endsOpen, opensFrom, shownAt, speedOf, wayOf, type Sample } from '@/lib/drawer-swipe'
import { inIphoneApp } from '@/lib/mobile/native'

/** Whether the finger is on something that itself moves sideways, such as a wide table or a row of tabs: the swipe is that thing's. */
function movesSideways(target: Element): boolean {
    if (target.closest('input[type="range"], [role="slider"], [contenteditable]')) return true
    // A field being typed in: the finger is moving its cursor.
    if (target === document.activeElement && target.matches('input, textarea')) return true
    for (let element: Element | null = target; element; element = element.parentElement) {
        // Past a pixel: a width that isn't whole rounds to one more than there is.
        if (element.scrollWidth > element.clientWidth + 1 && /^(auto|scroll)$/.test(getComputedStyle(element).overflowX)) return true
    }
    return false
}

/** Whether the finger rested until the phone had it pick text, and is now stretching what's picked. */
const pickingText = (rested: number) => rested > HELD_MS && window.getSelection()?.isCollapsed === false

type Swipe = {
    id: number
    /** Where the finger is counted from: where it touched, then where it was found to be going sideways. */
    x: number
    y: number
    since: number
    /** The side bar and the dimmed page, once they're under the finger. */
    held: { bar: HTMLElement; scrim: HTMLElement | null; width: number; from: number; shown: number } | null
    samples: Sample[]
}

/**
 * The side bar under the finger, on a phone (DESIGN.md §5.1): it opens with a
 * swipe from anywhere in the first third of the screen, on its own side, and
 * closes with one back. It's moved here, not by React, which would draw the
 * page's frame again for every pixel; React is told only where it ended.
 */
export function useSidebarSwipe(enabled: boolean, open: boolean, rtl: boolean, setOpen: (open: boolean) => void) {
    // The page leaves sideways swipes to this (touch-action in ui.css), but
    // not while it's zoomed in, when a finger moves around it every way.
    useEffect(() => {
        const view = window.visualViewport
        if (!enabled || !view) return
        const mark = () => document.documentElement.toggleAttribute('data-zoomed', view.scale > 1.01)
        mark()
        view.addEventListener('resize', mark)
        return () => {
            view.removeEventListener('resize', mark)
            document.documentElement.removeAttribute('data-zoomed')
        }
    }, [enabled])

    useEffect(() => {
        if (!enabled) return
        const opening = rtl ? -1 : 1
        // An iPhone's app has no back swipe of its own; everywhere else the edge has one.
        const kept = inIphoneApp() ? 0 : EDGE_KEPT
        let swipe: Swipe | null = null

        const show = (held: NonNullable<Swipe['held']>, shown: number) => {
            held.shown = shown
            held.bar.style.transform = `translateX(${(shown - 1) * 100 * opening}%)`
            if (held.scrim) held.scrim.style.opacity = String(shown)
        }

        /** Lets go of the side bar, which slides on its own from there to where it ends. */
        const letGo = (ends: boolean) => {
            const held = swipe?.held
            swipe = null
            window.removeEventListener('touchmove', move)
            if (!held) return
            // Drawn first, so the slide starts from the finger.
            if (ends !== open) flushSync(() => setOpen(ends))
            for (const part of [held.bar, held.scrim]) {
                part?.removeAttribute('data-held')
                part?.style.removeProperty('transform')
                part?.style.removeProperty('opacity')
            }
        }

        const hold = () => {
            const bar = document.querySelector<HTMLElement>('.ui-side-bar')
            if (!bar) return null
            const scrim = document.querySelector<HTMLElement>('.ui-side-scrim')
            // From where it is, which is on its way when it's caught sliding.
            const at = bar.getBoundingClientRect()
            const inView = rtl ? document.documentElement.clientWidth - at.left : at.right
            const from = shownAt(0, inView, at.width)
            for (const part of [bar, scrim]) part?.setAttribute('data-held', 'true')
            return { bar, scrim, width: at.width, from, shown: from }
        }

        function move(event: TouchEvent) {
            if (!swipe) return
            const touch = event.touches[0]
            if (event.touches.length !== 1 || touch.identifier !== swipe.id) return letGo(open)
            if (!swipe.held) {
                const along = (touch.clientX - swipe.x) * opening
                const way = wayOf(along, touch.clientY - swipe.y)
                if (!way) return
                if (way === 'page' || (!open && along < 0) || pickingText(event.timeStamp - swipe.since)) return letGo(open)
                swipe.held = hold()
                if (!swipe.held) return letGo(open)
                swipe.x = touch.clientX
            }
            // The page doesn't scroll under a swipe, and what's under the finger isn't tapped.
            if (event.cancelable) event.preventDefault()
            const along = (touch.clientX - swipe.x) * opening
            swipe.samples.push({ along, at: event.timeStamp })
            if (swipe.samples.length > 20) swipe.samples.shift()
            show(swipe.held, shownAt(swipe.held.from, along, swipe.held.width))
        }

        const begin = (event: TouchEvent) => {
            // A second finger: not a swipe any more.
            if (swipe) return letGo(open)
            const target = event.target
            if (event.touches.length !== 1 || !(target instanceof Element) || document.documentElement.hasAttribute('data-zoomed')) return
            const touch = event.touches[0]
            const dialog = target.closest('dialog[open], [aria-modal="true"]')
            if (open) {
                // On the side bar or the page beside it, not on a dialog opened from it.
                if (dialog ? !dialog.matches('.ui-side-bar') : !target.closest('.ui-side-scrim')) return
            } else {
                if (dialog || document.querySelector('dialog[open], [aria-modal="true"]')) return
                const screen = document.documentElement.clientWidth
                if (!opensFrom(rtl ? screen - touch.clientX : touch.clientX, screen, kept)) return
            }
            if (movesSideways(target)) return
            swipe = { id: touch.identifier, x: touch.clientX, y: touch.clientY, since: event.timeStamp, held: null, samples: [] }
            window.addEventListener('touchmove', move, { passive: false })
        }

        const end = (event: TouchEvent) => {
            if (!swipe) return
            letGo(swipe.held ? endsOpen(open, swipe.held.shown, speedOf(swipe.samples, event.timeStamp)) : open)
        }
        // The phone took the finger, as for its own back swipe: nothing was asked of the side bar.
        const cancel = () => letGo(open)

        window.addEventListener('touchstart', begin, { passive: true })
        window.addEventListener('touchend', end, { passive: true })
        window.addEventListener('touchcancel', cancel, { passive: true })
        return () => {
            cancel()
            window.removeEventListener('touchstart', begin)
            window.removeEventListener('touchend', end)
            window.removeEventListener('touchcancel', cancel)
        }
    }, [enabled, open, rtl, setOpen])
}

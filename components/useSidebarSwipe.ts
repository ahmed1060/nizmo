'use client'

import { useEffect } from 'react'

// Leave the outermost pixels for system or browser back gestures.
const EDGE_GAP = 16
const EDGE_ZONE = 40
const DIRECTION_DISTANCE = 12
const SWIPE_DISTANCE = 56
const HORIZONTAL_RATIO = 1.5

function insideHorizontalScroll(target: Element): boolean {
    for (let element: Element | null = target; element; element = element.parentElement) {
        if (element.scrollWidth > element.clientWidth && /^(auto|scroll)$/.test(getComputedStyle(element).overflowX)) {
            return true
        }
    }
    return false
}

/** Open from the page's start edge and close with an outward swipe on the drawer. */
export function useSidebarSwipe(enabled: boolean, open: boolean, rtl: boolean, setOpen: (open: boolean) => void) {
    useEffect(() => {
        if (!enabled) return
        const direction = (rtl ? -1 : 1) * (open ? -1 : 1)
        let start: Touch | undefined
        let horizontal = false

        const reset = () => {
            start = undefined
            horizontal = false
            window.removeEventListener('touchmove', move)
        }
        const movement = (touch: Touch, initial: Touch) => ({
            along: (touch.clientX - initial.clientX) * direction,
            across: Math.abs(touch.clientY - initial.clientY),
        })

        function move(event: TouchEvent) {
            if (!start || event.touches.length !== 1) return reset()
            const touch = event.touches[0]
            if (touch.identifier !== start.identifier) return reset()
            const { along, across } = movement(touch, start)
            if (!horizontal) {
                if (Math.max(Math.abs(along), across) < DIRECTION_DISTANCE) return
                if (along < across * HORIZONTAL_RATIO || along < DIRECTION_DISTANCE) return reset()
                horizontal = true
            }
            // Once the swipe is committed, prevent a stray tap on a drawer link.
            if (event.cancelable) event.preventDefault()
        }

        const begin = (event: TouchEvent) => {
            reset()
            if (event.touches.length !== 1 || !(event.target instanceof Element)) return
            const target = event.target
            const touch = event.touches[0]
            if (target.closest('input, textarea, select, [contenteditable], [role="slider"]') || insideHorizontalScroll(target)) return

            if (open) {
                if (!target.closest('.ui-side-bar[data-open="true"]')) return
            } else {
                if (document.querySelector('dialog[open], [aria-modal="true"]')) return
                const edge = rtl ? document.documentElement.clientWidth - touch.clientX : touch.clientX
                if (edge < EDGE_GAP || edge > EDGE_ZONE) return
            }

            start = touch
            window.addEventListener('touchmove', move, { passive: false })
        }

        const end = (event: TouchEvent) => {
            const initial = start
            if (!initial) return
            const touch = Array.from(event.changedTouches).find(t => t.identifier === initial.identifier)
            const committed = horizontal
            reset()
            if (!touch || !committed || event.touches.length) return
            const { along, across } = movement(touch, initial)
            if (along >= SWIPE_DISTANCE && along >= across * HORIZONTAL_RATIO) setOpen(!open)
        }

        window.addEventListener('touchstart', begin, { passive: true })
        window.addEventListener('touchend', end, { passive: true })
        window.addEventListener('touchcancel', reset, { passive: true })
        return () => {
            reset()
            window.removeEventListener('touchstart', begin)
            window.removeEventListener('touchend', end)
            window.removeEventListener('touchcancel', reset)
        }
    }, [enabled, open, rtl, setOpen])
}

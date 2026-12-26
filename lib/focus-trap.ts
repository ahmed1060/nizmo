/**
 * Keeping Tab inside an open dialog (WCAG 2.4.3, Focus Order). Tab from the
 * last focusable element goes to the first, and Shift+Tab from the first to
 * the last, so focus never walks into the page behind, which a user can't
 * see while the dialog is up.
 */

// A page inside the dialog too: the browser's PDF viewer, in a file's window.
const FOCUSABLE = 'a[href], button, input, select, textarea, iframe, [tabindex]'

type Focusable = { tabIndex: number; focus: () => void; hasAttribute: (name: string) => boolean; getAttribute: (name: string) => string | null; disabled?: boolean; type?: string }
type Container = { querySelectorAll: (selector: string) => ArrayLike<unknown> }

/** The elements in `container` that Tab can reach, in order. */
export function focusables(container: Container): Focusable[] {
    return Array.from(container.querySelectorAll(FOCUSABLE) as ArrayLike<Focusable>).filter(el =>
        !el.disabled && el.tabIndex >= 0 && el.type !== 'hidden' && !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true')
}

/**
 * Call from a dialog's keydown. Returns true when it moved focus (and so
 * stopped the browser's own Tab), false otherwise.
 */
export function trapTab(
    e: { key: string; shiftKey: boolean; preventDefault: () => void },
    container: Container | null,
    active: unknown,
): boolean {
    if (e.key !== 'Tab' || !container) return false
    const items = focusables(container)
    if (items.length === 0) { e.preventDefault(); return true }
    const first = items[0], last = items[items.length - 1]
    const inside = items.includes(active as Focusable)
    if (e.shiftKey && (active === first || !inside)) { e.preventDefault(); last.focus(); return true }
    if (!e.shiftKey && (active === last || !inside)) { e.preventDefault(); first.focus(); return true }
    return false
}

/**
 * A dialog's keydown: Escape closes it, Tab stays inside. Only for keys
 * pressed inside it: a key in a pop-up opened from it (a date picker, or a
 * confirmation drawn elsewhere on the page) also reaches it through React,
 * and handling that one too would pull focus back out of the pop-up.
 * Returns what it did.
 */
export function dialogKeyDown(
    e: { key: string; shiftKey: boolean; target: unknown; preventDefault: () => void; stopPropagation: () => void },
    panel: (Container & { contains: (node: never) => boolean }) | null,
    active: unknown,
    close: (() => void) | undefined,
): 'closed' | 'trapped' | 'ignored' {
    if (!panel || !panel.contains(e.target as never)) return 'ignored'
    if (e.key === 'Escape' && close) {
        e.stopPropagation()
        close()
        return 'closed'
    }
    return trapTab(e, panel, active) ? 'trapped' : 'ignored'
}

/**
 * Takes focus back into an open dialog when it's been lost to the page, as
 * happens when the focused button turns itself off while busy (a failed
 * delete that leaves its dialog open). Not when focus is anywhere else: in
 * the dialog, or in a pop-up opened from it. Returns whether it moved focus
 * (Codex review of PR 168).
 */
export function regainFocus(panel: { focus: () => void } | null, active: unknown, body: unknown): boolean {
    if (!panel || (active && active !== body)) return false
    panel.focus()
    return true
}

/**
 * Whether a pop-up that has just closed, such as a date field's calendar,
 * should give the focus back to what opened it: when the focus went with it
 * (nothing, the page's body, or a node no longer on the page has it), not
 * when a click outside it has moved the focus on to another field.
 */
export function returnsFocus(active: unknown, body: unknown): boolean {
    if (!active || active === body) return true
    return (active as { isConnected?: boolean }).isConnected === false
}

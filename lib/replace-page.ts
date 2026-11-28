/**
 * Loads another page in place of this one without the browser's own question
 * about unsaved edits (LATER_CHANGES_PLAN.md §7.23 point 6; review on PR 451).
 * For a way out that has already done what it went for on the server, a
 * preview started or ended: answered "Stay", the question kept a page that no
 * longer matched the session, with no note while a preview was on, or one
 * while it wasn't. The edits it leaves have nothing to keep: Preview has asked
 * about them already, in the page, and nothing can be saved in a preview.
 *
 * For the browser: it reaches nothing on the server.
 */

/** Set once, by replacePage: until then, and when what it went for failed, every question stays. */
let replacing = false

/** Stops every other question about unsaved edits once the page is being replaced; asks nothing itself. */
export function stopQuestions(event: Pick<Event, 'stopImmediatePropagation'>) {
    if (replacing) event.stopImmediatePropagation()
}

// Listening as soon as this is loaded, with the dashboard's shell: before every
// page's own question, which listens only once there are edits. The browser
// runs a window's listeners in the order they were added (Chromium, even in
// the capturing order), or the capturing ones first (the standard's order): first
// either way.
if (typeof window !== 'undefined') window.addEventListener('beforeunload', stopQuestions, { capture: true })

export function replacePage(href: string, go: (href: string) => void = to => window.location.replace(to)) {
    replacing = true
    go(href)
}

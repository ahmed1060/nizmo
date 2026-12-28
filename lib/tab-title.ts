import { APP_NAME } from "@/lib/page-title"

const WHAT_CHANGES = { childList: true, characterData: true, subtree: true }

/**
 * Puts a title in the browser's tab and keeps it there until told to stop.
 *
 * Next.js sends a page's own title after its content, so one set once gave way
 * to it: a page reached by a link was named "Nizmo" alone (found in #356).
 * It's put back whenever another takes its place.
 *
 * Once stopped, the tab is Nizmo's again unless something has named it since:
 * signing out moves to the sign-in page without loading it afresh, and the
 * title sent with it can be the one React has already drawn, which it
 * wouldn't draw again.
 */
export function keepTitle(title: string, doc: Document = document, Watcher: typeof MutationObserver = MutationObserver): () => void {
    // As the browser gives it back. Compared any other way, a name with two
    // spaces in it would never be the one asked for.
    const wanted = title.replace(/[\t\n\f\r ]+/g, " ").trim()
    const keep = () => {
        if (doc.title !== wanted) doc.title = wanted
        // The element too: one sent after the page's content stays outside the head.
        const element = doc.querySelector("title")
        if (element) watcher.observe(element, WHAT_CHANGES)
    }
    const watcher = new Watcher(keep)
    watcher.observe(doc.head, WHAT_CHANGES)
    keep()
    return () => {
        watcher.disconnect()
        if (doc.title === wanted) doc.title = APP_NAME
    }
}

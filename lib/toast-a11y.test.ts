import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { afterMovingOn, toastLifetime, withToast, MAX_TOASTS, SAME_FAILURE_MS, type Toast } from "@/context/ToastContext"

/**
 * "Saved", "Deleted" and error toasts had no live region, so screen readers
 * never announced them, and every one vanished after five seconds, even
 * while being read (WCAG 4.1.3, 2.2.1; accessibility audit of 4 October
 * 2026, M1). Errors then stayed until closed, over a phone's buttons; they
 * now go when the person moves on, with no clock.
 */
const SRC = readFileSync("context/ToastContext.tsx", "utf8")

describe("toasts", () => {
    it("an error has no clock, which a screen reader's virtual cursor wouldn't stop (review on #49); the others go after five seconds", () => {
        expect(toastLifetime("error")).toBeNull()
        expect(toastLifetime("success")).toBe(5000)
        expect(toastLifetime("info")).toBe(5000)
        expect(toastLifetime("warning")).toBe(5000)
    })

    it("an error goes once the person moves on: a tap anywhere but on a toast, or another page", () => {
        const list: Toast[] = [{ id: "a", message: "Couldn't save", type: "error" }, { id: "b", message: "Saved", type: "success" }]
        // It used to stay until its ✕ was found, over a phone's buttons.
        expect(afterMovingOn(list).map(t => t.id)).toEqual(["b"])
        // Nothing to take away: the same list, so nothing renders again.
        const calm = [list[1]]
        expect(afterMovingOn(calm)).toBe(calm)
        expect(SRC).toContain("document.addEventListener('pointerdown', onDown, true)")
        expect(SRC).toContain("if (!region.current?.contains(e.target as Node)) setToasts(afterMovingOn)")
    })

    it("goes on another page, the query included: a tab or a filter moved to with the keyboard, or Back (review on #49)", () => {
        // The page is its path and its query; the provider hears of a change to either.
        expect(SRC).toContain("const page = `${usePathname()}?${useSearchParams().toString()}`")
        expect(SRC).toMatch(/if \(page === shown\.current\) return\s*shown\.current = page\s*onMove\(\)/)
        expect(SRC).toContain("const movedOn = useCallback(() => setToasts(afterMovingOn), [])")
        // In its own Suspense boundary, so reading the query doesn't hold the whole app back.
        expect(SRC).toContain("<Suspense fallback={null}><PageChanges onMove={movedOn} /></Suspense>")
    })

    it("are announced: errors in an alert region, the rest in a status region, both always present", () => {
        expect(SRC).toMatch(/<div role="alert"[^>]*>\s*\{toasts\.filter\(t => t\.type === 'error'\)/)
        expect(SRC).toMatch(/<div role="status"[^>]*>\s*\{toasts\.filter\(t => t\.type !== 'error'\)/)
        // Only the new toast is read, not every one still showing (Codex review on #37).
        expect(SRC).toContain('<div role="alert" aria-atomic="false"')
        expect(SRC).toContain('<div role="status" aria-atomic="false"')
    })

    it("stop their clock while the pointer, a finger or focus is on them, and restart only when both have left", () => {
        // One shared flag let leaving with the pointer restart the clock while
        // focus was still on the toast, and the other way round (Codex review on #37).
        // Pointer events, not mouse events: on a phone a finger holds it too.
        for (const h of ["onPointerEnter={() => setHovered(true)}", "onPointerLeave={() => setHovered(false)}", "onFocus={() => setFocused(true)}"]) {
            expect(SRC).toContain(h)
        }
        expect(SRC).toContain("const paused = hovered || focused")
        expect(SRC).toMatch(/onBlur=\{e => \{ if \(!e\.currentTarget\.contains\(e\.relatedTarget/)
    })

    it("a save that failed for want of a connection shows one error, not the screen's own too (review on #489)", () => {
        const offline: Toast = { id: "c", message: "No connection, so this wasn't saved.", type: "error", connection: true, at: 1000 }
        const generic = (id: string, at: number): Toast => ({ id, message: "Something went wrong", type: "error", at })
        // The connection toast first, then the screen's catch: the second is dropped.
        expect(withToast([offline], generic("g", 1100)).map(t => t.id)).toEqual(["c"])
        // The other way round: the screen's error goes, the connection toast says why.
        expect(withToast([generic("g", 1000)], { ...offline, at: 1100 }).map(t => t.id)).toEqual(["c"])
        // A later error is another failure, and shows.
        expect(withToast([offline], generic("g", 1000 + SAME_FAILURE_MS)).map(t => t.id)).toEqual(["c", "g"])
        // Retried later with the first still showing: the toast counts the retry, and the screen's error after it is dropped (Codex review on #510).
        const again = withToast([offline], { ...offline, id: "c2", at: 5000 })
        expect(again.map(t => t.id)).toEqual(["c"])
        expect(withToast(again, generic("g", 5100)).map(t => t.id)).toEqual(["c"])
        // Not an error: a success or a notice still shows.
        expect(withToast([offline], { id: "s", message: "Saved", type: "success", at: 1100 }).length).toBe(2)
        expect(readFileSync("components/ConnectionStatus.tsx", "utf8")).toContain("'error', { connection: true })")
    })

    it("have a dismiss button that says what it does", () => {
        expect(SRC).toContain("aria-label={t('close')}")
    })

    it("never pile up: a repeated message counts on the one showing, and only the newest few show (Codex review on #37)", () => {
        const err = (id: string, message = "Couldn't save"): Toast => ({ id, message, type: "error" })
        // The same failure again: one toast.
        expect(withToast([err("a")], err("b")).length).toBe(1)
        // A different message, or the same words as a different kind, both stay.
        expect(withToast([err("a")], err("b", "Other")).map(t => t.id)).toEqual(["a", "b"])
        expect(withToast([err("a")], { id: "b", message: "Couldn't save", type: "info" }).length).toBe(2)
        // Past the limit, the oldest goes.
        let list: Toast[] = []
        for (let i = 0; i < MAX_TOASTS + 3; i++) list = withToast(list, err(`e${i}`, `m${i}`))
        expect(list.length).toBe(MAX_TOASTS)
        expect(list[0].id).toBe("e3")
        // A stack taller than the screen scrolls (DESIGN.md §5.5, "Toast").
        expect(readFileSync("components/ui/ui.css", "utf8")).toMatch(/\n\.ui-toasts \{[^}]*max-block-size: calc\(100dvh - 2 \* var\(--space-4\) - var\(--connection-banner-height, 0px\)\);[^}]*overflow-y: auto;/)
    })

    it("keep a repeated toast where it is, under its own key, so focus on its ✕ stays (review on #37)", () => {
        // Replaced by a new one, it was taken down and put up again, and a keyboard
        // user's focus on its ✕ fell back to the page.
        const err = (id: string, message = "Couldn't save"): Toast => ({ id, message, type: "error" })
        const list = [err("a"), err("b", "Other")]
        const again = withToast(list, err("c"))
        expect(again.map(t => t.id)).toEqual(["a", "b"])
        expect(again[0].repeat).toBe(1)
        expect(withToast(again, err("d"))[0].repeat).toBe(2)
        // Its text is put up again, keyed by the repeat, so it is read out again,
        // and its clock starts again.
        expect(SRC).toContain('<p key={repeat} className="ui-toast-text">')
        expect(SRC).toContain("if (counted.current !== repeat) { counted.current = repeat; remaining.current = lifetime }")
    })

    it("count a toast that came again as just shown when the oldest goes, in its own place (Codex review on #49)", () => {
        // Counted by place, the next new toast took down the one just repeated, and focus on its ✕ with it.
        const err = (id: string, message: string): Toast => ({ id, message, type: "error" })
        let list: Toast[] = []
        for (const id of ["a", "b", "c", "d", "e"]) list = withToast(list, err(id, `m-${id}`))
        list = withToast(list, err("a2", "m-a"))
        expect(list.map(t => t.id)).toEqual(["a", "b", "c", "d", "e"])
        list = withToast(list, err("f", "m-f"))
        expect(list.map(t => t.id)).toEqual(["a", "c", "d", "e", "f"])
        expect(list[0].repeat).toBe(1)
        // Then it is the oldest again only once four more have come since.
        for (const id of ["g", "h", "i"]) list = withToast(list, err(id, `m-${id}`))
        expect(list.map(t => t.id)).toEqual(["a", "f", "g", "h", "i"])
        list = withToast(list, err("j", "m-j"))
        expect(list.map(t => t.id)).toEqual(["f", "g", "h", "i", "j"])
    })

    it("bring a toast into view when it comes, and when it comes again (review on #37)", () => {
        // A stack taller than a small screen scrolls; the newest was below what showed.
        expect(SRC).toContain("useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }) }, [repeat])")
        expect(SRC).toContain("ref={box}")
    })
})

describe("the skip link's target (review on #37)", () => {
    it("stops below the sticky header, not under it", () => {
        const css = readFileSync("app/globals.css", "utf8")
        const ui = readFileSync("components/ui/ui.css", "utf8")
        const shell = readFileSync("components/DashboardShell.tsx", "utf8")
        // The top bar (PR 205): 60px tall, in a frame sticky at the top, and
        // 16px down from it once it floats, as it does once the page has scrolled.
        expect(ui).toMatch(/\n\.ui-topbar-frame \{\s*position: sticky;\s*inset-block-start: var\(--connection-banner-height, 0px\);\s*z-index: \d+;\s*block-size: 60px;\s*\}/)
        expect(ui).toMatch(/\n\.ui-topbar-frame\[data-floating="true"\] \.ui-topbar \{\s*inset-block-start: var\(--space-4\);/)
        expect(shell).toContain('<div className="ui-topbar-frame" data-floating={isScrolled ? \'true\' : \'false\'}>')
        expect(css).toMatch(/#main-content \{\s*scroll-margin-top: calc\(60px \+ 16px\);/)
    })

    // Told what's wrong, a field at the window's top edge took the focus
    // where it was, under the header (PR 193, browser flows).
    it("and so does whatever takes the focus or is scrolled to, on every page of the dashboard", () => {
        const css = readFileSync("app/globals.css", "utf8")
        expect(css).toMatch(/\nhtml:has\(#main-content\) \{\s*scroll-padding-top: calc\(60px \+ 16px \+ 1rem\);\s*\}/)
    })
})

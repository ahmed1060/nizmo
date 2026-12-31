import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { stripComments } from "./strip-comments"
import { PHONE_SCREEN_SCRIPT } from "./phone-screen"

/** The phone's whole screen (DESIGN.md §5.1; UI_PLAN.md §4.7). */

type Tag = { name: string; content: string; isConnected: boolean }

/** The page's head and the phone around it, as much as the script asks of them. */
function page({ app, standalone, installed = false, touch = true, theme = "light" }: {
    app?: object; standalone?: boolean; installed?: boolean; touch?: boolean; theme?: string
} = {}) {
    const tags: Tag[] = [{ name: "viewport", content: "width=device-width, initial-scale=1", isConnected: true }]
    const watchers: { run: (changes: { attributeName?: string }[]) => void; of: unknown }[] = []
    const root = { dataset: { theme } as Record<string, string> }
    const head = {
        append(tag: Tag) {
            const at = tags.indexOf(tag)
            if (at > -1) tags.splice(at, 1)
            tag.isConnected = true
            tags.push(tag)
        },
        querySelectorAll: () => tags.filter(t => t.name === "viewport"),
    }
    const doc = { documentElement: root, head, createElement: () => ({ name: "", content: "", isConnected: false }), addEventListener: () => { } }
    class Observer {
        constructor(private run: (changes: { attributeName?: string }[]) => void) { }
        observe(of: unknown) { watchers.push({ run: this.run, of }) }
    }
    const matchMedia = (query: string) => ({ matches: query.includes("standalone") ? installed : touch })
    const colours: Record<string, string> = { light: " #f6f9fc", dark: " #0a1220" }
    new Function("window", "document", "navigator", "matchMedia", "getComputedStyle", "MutationObserver", PHONE_SCREEN_SCRIPT)(
        { Capacitor: app, addEventListener: () => { } }, doc, { standalone }, matchMedia, () => ({ getPropertyValue: () => colours[root.dataset.theme] }), Observer,
    )
    return {
        tags, root, head,
        changed: (of: unknown, attributeName?: string) => watchers.filter(w => w.of === of).forEach(w => w.run([{ attributeName }])),
        lastViewport: () => tags.filter(t => t.name === "viewport").at(-1)!.content,
    }
}
const settle = () => new Promise(done => setTimeout(done, 0))
function nizmoApp(plugins: object) {
    return { isNativePlatform: () => true, Plugins: plugins }
}

describe("a page in a browser's tab", () => {
    it("is left as it always was", () => {
        for (const drawn of [page(), page({ standalone: false }), page({ installed: true, touch: false }), page({ app: { isNativePlatform: () => false } })]) {
            expect(drawn.root.dataset.screen).toBeUndefined()
            expect(drawn.tags).toHaveLength(1)
        }
    })
})

describe("the site on a phone's home screen", () => {
    it("reaches the screen's edges, on an iPhone and on Android", () => {
        for (const drawn of [page({ standalone: true }), page({ installed: true })]) {
            expect(drawn.root.dataset.screen).toBe("home")
            expect(drawn.lastViewport()).toBe("width=device-width, initial-scale=1, viewport-fit=cover")
        }
    })

    it("has the clock on the page's colour, following Nizmo's theme", () => {
        const drawn = page({ standalone: true })
        const bar = () => drawn.tags.filter(t => t.name === "theme-color").map(t => t.content)
        expect(bar()).toEqual(["#f6f9fc"])
        drawn.root.dataset.theme = "dark"
        drawn.changed(drawn.root, "data-theme")
        expect(bar()).toEqual(["#0a1220"])
    })

    it("stays so when Next puts its own viewport back, or React draws <html> again", () => {
        const drawn = page({ standalone: true })
        drawn.head.append({ name: "viewport", content: "width=device-width, initial-scale=1", isConnected: false })
        drawn.changed(drawn.head)
        expect(drawn.lastViewport()).toContain("viewport-fit=cover")
        delete drawn.root.dataset.screen
        drawn.changed(drawn.root, "data-screen")
        expect(drawn.root.dataset.screen).toBe("home")
    })
})

describe("the Nizmo app", () => {
    it("has the clock's ink and the ground behind the page follow Nizmo's theme", async () => {
        const said: unknown[] = []
        const app = nizmoApp({
            SystemBars: { setStyle: async (o: object) => { said.push(o) } },
            NizmoScreen: { setGround: async (o: object) => { said.push(o) } },
        })
        const drawn = page({ app })
        await settle()
        expect(drawn.root.dataset.screen).toBe("app")
        expect(said).toEqual([{ style: "LIGHT" }, { colour: "#f6f9fc" }])
        drawn.root.dataset.theme = "dark"
        drawn.changed(drawn.root, "data-theme")
        await settle()
        expect(said.slice(2)).toEqual([{ style: "DARK" }, { colour: "#0a1220" }])
        expect(drawn.tags.some(t => t.name === "theme-color")).toBe(false)
    })

    it("goes without what its build doesn't have, or refuses", async () => {
        for (const plugins of [{}, { SystemBars: { setStyle: async () => { throw new Error("no") } } }]) {
            expect(page({ app: nizmoApp(plugins) }).root.dataset.screen).toBe("app")
            await settle()
        }
    })
})

describe("the page's look (components/ui/ui.css)", () => {
    const raw = readFileSync("components/ui/ui.css", "utf8")
    const css = stripComments(raw.slice(raw.indexOf("/* ── The phone's whole screen"), raw.indexOf("/* end of the phone's whole screen */")))
    const globals = stripComments(readFileSync("app/globals.css", "utf8"))

    it("touches no page in a browser's tab: every rule asks for data-screen", () => {
        const selectors = [...css.matchAll(/(?:^|[{}])\s*([^{}@]+?)\s*\{/g)].map(m => m[1].trim())
        expect(selectors.length).toBeGreaterThan(15)
        for (const selector of selectors) for (const one of selector.split(/,\s*(?=html)/)) expect(one).toMatch(/^html\[data-screen/)
        expect(globals).toMatch(/html\[data-screen\] \{\s*--safe-area-inset-top: env\(safe-area-inset-top, 0px\);/)
        for (const side of ["top", "right", "bottom", "left"]) expect(globals).toMatch(new RegExp(`:root[^}]*--safe-${side}: 0px;`))
    })

    it("lets the page pass behind the clock in the app, blurred in its colour, and not on the home screen", () => {
        expect(css).toMatch(/html\[data-screen\] body::after \{[^}]*block-size: var\(--safe-top\);[^}]*background: var\(--page\);/)
        expect(css).toMatch(/html\[data-screen="app"\] body::after \{[^}]*color-mix\(in srgb, var\(--page\) 72%, transparent\);[^}]*blur\(14px\)/)
        expect(css).not.toContain('html[data-screen="home"] body::after')
    })

    it("keeps the top bar, the side bar's drawer, dialogs and toasts clear of the clock", () => {
        expect(css).toMatch(/\.ui-topbar-frame \.ui-topbar \{\s*inset-block-start: var\(--safe-top\);/)
        expect(css).toMatch(/padding-block: calc\(var\(--space-2\) \+ var\(--safe-top\)\) max\(var\(--space-4\), var\(--space-2\) \+ var\(--safe-bottom\)\);/)
        for (const over of [".ui-dialog-backdrop", ".ui-cover", ".ui-toasts", ".ui-calendar-layer"]) expect(css, over).toContain(`html[data-screen] ${over} {`)
    })
})

describe("the app around it (mobile/)", () => {
    it("gives the page the whole screen, on iPhone and Android", () => {
        const iphone = readFileSync("mobile/ios/App/App/NizmoViewController.swift", "utf8")
        expect(iphone).not.toContain("safeAreaLayoutGuide")
        const android = readFileSync("mobile/android/app/src/main/java/com/shsd/nizmo/MainActivity.java", "utf8")
        expect(android).toContain("registerPlugin(NizmoScreenPlugin.class);")
        expect(android.indexOf("EdgeToEdge.enable(this);")).toBeGreaterThan(android.indexOf("super.onCreate(savedInstanceState);"))
        expect(readFileSync("mobile/www/index.html", "utf8")).toContain("viewport-fit=cover")
    })
})

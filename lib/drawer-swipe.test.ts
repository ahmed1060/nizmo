import { describe, it, expect, vi, afterEach } from "vitest"
import { EDGE_KEPT, endsOpen, opensFrom, shownAt, speedOf, wayOf } from "./drawer-swipe"

// The hook runs as it's called: what it asks of React is only to run its effects, and to draw at once.
vi.mock("react", () => ({ useEffect: (run: () => void) => { run() } }))
vi.mock("react-dom", () => ({ flushSync: (run: () => void) => { run() } }))
afterEach(() => { vi.unstubAllGlobals() })

/** The side bar's swipe on a phone (DESIGN.md §5.1; UI_PLAN.md §4.8). */
describe("where the swipe starts", () => {
    it("is anywhere in the first third of the screen, past the phone's own edge", () => {
        expect(opensFrom(EDGE_KEPT - 1, 390, EDGE_KEPT)).toBe(false)
        for (const x of [EDGE_KEPT, 60, 130]) expect(opensFrom(x, 390, EDGE_KEPT), String(x)).toBe(true)
        expect(opensFrom(131, 390, EDGE_KEPT)).toBe(false)
    })

    it("is the very edge too where nothing else takes it, as in the iPhone's app", () => {
        expect(opensFrom(0, 390, 0)).toBe(true)
    })
})

describe("which way a finger goes", () => {
    it("isn't known before 8px, then is the way it went more", () => {
        expect(wayOf(7, 5)).toBe(null)
        expect(wayOf(9, 6)).toBe("sideways")
        expect(wayOf(-9, 6)).toBe("sideways")
        expect(wayOf(6, 9)).toBe("page")
        expect(wayOf(8, 8)).toBe("page")
    })
})

describe("the side bar under the finger", () => {
    it("shows as much as the finger drew out, never more than all of it nor less than none", () => {
        expect(shownAt(0, 148, 296)).toBe(0.5)
        expect(shownAt(1, -74, 296)).toBe(0.75)
        expect(shownAt(0, 400, 296)).toBe(1)
        expect(shownAt(0, -20, 296)).toBe(0)
        expect(shownAt(0.3, 10, 0)).toBe(0.3)
    })

    it("ends open past 40% of its width, and closed past 40% back", () => {
        expect(endsOpen(false, 0.41, 0)).toBe(true)
        expect(endsOpen(false, 0.4, 0)).toBe(false)
        expect(endsOpen(true, 0.61, 0)).toBe(true)
        expect(endsOpen(true, 0.6, 0)).toBe(false)
    })

    it("goes the way of a quick swipe, however short", () => {
        expect(endsOpen(false, 0.1, 0.8)).toBe(true)
        expect(endsOpen(true, 0.95, -0.8)).toBe(false)
        expect(endsOpen(false, 0.7, -0.8)).toBe(false)
    })

    it("measures the speed over the last tenth of a second, so a finger that stopped has none", () => {
        const samples = [{ along: 0, at: 0 }, { along: 10, at: 40 }, { along: 40, at: 80 }]
        expect(speedOf(samples, 90)).toBe(0.5)
        expect(speedOf(samples, 300)).toBe(0)
        expect(speedOf([], 10)).toBe(0)
    })
})

describe("the swipe on the page (components/useSidebarSwipe.ts)", () => {
    /** An element, as much as the hook asks of one: what it's in, and whether it scrolls sideways. */
    class FakeElement {
        style: Record<string, unknown> = { removeProperty(name: string) { delete (this as Record<string, unknown>)[name] } }
        attributes = new Set<string>()
        scrollWidth = 100
        clientWidth = 100
        left = 0
        constructor(public kind: string, public parentElement: FakeElement | null = null) { }
        matches(selector: string) { return selector.split(", ").includes(this.kind) }
        closest(selector: string): FakeElement | null { return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null }
        setAttribute(name: string) { this.attributes.add(name) }
        removeAttribute(name: string) { this.attributes.delete(name) }
        hasAttribute(name: string) { return this.attributes.has(name) }
        toggleAttribute(name: string, on: boolean) { if (on) this.attributes.add(name); else this.attributes.delete(name) }
        getBoundingClientRect() { return { left: this.left, right: this.left + 296, width: 296 } }
    }

    /** A 390px phone with the side bar closed or open, and a finger on it. */
    async function phone({ rtl = false, open = false, iphoneApp = false, picked = false }: { rtl?: boolean; open?: boolean; iphoneApp?: boolean; picked?: boolean } = {}) {
        const root = new FakeElement("html"), bar = new FakeElement('[aria-modal="true"]'), scrim = new FakeElement(".ui-side-scrim")
        root.clientWidth = 390
        bar.matches = (selector: string) => selector.split(", ").some(one => one === ".ui-side-bar" || (open && one === '[aria-modal="true"]'))
        bar.left = rtl ? (open ? 94 : 390) : (open ? 0 : -296)
        const listeners: Record<string, ((e: unknown) => void)[]> = {}
        const ended: boolean[] = []
        vi.stubGlobal("Element", FakeElement)
        vi.stubGlobal("getComputedStyle", (e: FakeElement) => ({ overflowX: e.kind === "table" ? "auto" : "visible" }))
        vi.stubGlobal("document", {
            documentElement: root, activeElement: null,
            querySelector: (s: string) => s === ".ui-side-bar" ? bar : s === ".ui-side-scrim" ? scrim : null,
        })
        vi.stubGlobal("window", {
            getSelection: () => ({ isCollapsed: !picked }),
            Capacitor: iphoneApp ? { isNativePlatform: () => true, getPlatform: () => "ios" } : undefined,
            addEventListener: (name: string, run: (e: unknown) => void) => { (listeners[name] ??= []).push(run) },
            removeEventListener: (name: string, run: (e: unknown) => void) => { listeners[name] = (listeners[name] ?? []).filter(l => l !== run) },
        })
        const { useSidebarSwipe: watch } = await import("@/components/useSidebarSwipe")
        watch(true, open, rtl, to => { ended.push(to) })
        let prevented = 0
        const send = (name: string, x: number, y: number, at: number, target: FakeElement) => {
            const touch = { identifier: 1, clientX: x, clientY: y }
            const event = { target, touches: name === "touchend" ? [] : [touch], changedTouches: [touch], timeStamp: at, cancelable: true, preventDefault: () => { prevented++ } }
            for (const run of [...(listeners[name] ?? [])]) run(event)
        }
        return {
            bar, scrim, ended, root,
            prevented: () => prevented,
            /** From one point to another in ten steps of `step` ms, then let go, or taken by the phone. */
            swipe([x0, y0]: [number, number], [x1, y1]: [number, number], { on = new FakeElement("div"), step = 40, last = "touchend" }: { on?: FakeElement; step?: number; last?: string } = {}) {
                send("touchstart", x0, y0, 0, on)
                for (let i = 1; i <= 10; i++) send("touchmove", x0 + (x1 - x0) * i / 10, y0 + (y1 - y0) * i / 10, i * step, on)
                const under = { transform: bar.style.transform, opacity: scrim.style.opacity, held: bar.hasAttribute("data-held") }
                send(last, x1, y1, 10 * step + 200, on)
                return under
            },
        }
    }

    it("opens with a slow swipe past 40%, the side bar under the finger as it goes", async () => {
        const at = await phone()
        const under = at.swipe([100, 300], [270, 310])
        // 153px of its 296 out: the swipe is counted from where it was found to be one.
        expect(under.held).toBe(true)
        expect(under.opacity).toBe(String(153 / 296))
        expect(under.transform).toBe(`translateX(${(153 / 296 - 1) * 100}%)`)
        expect(at.prevented()).toBe(10)
        expect(at.ended).toEqual([true])
        // Let go: its own slide takes it from there.
        expect(at.bar.hasAttribute("data-held")).toBe(false)
        expect(at.bar.style.transform).toBeUndefined()
        expect(at.scrim.style.opacity).toBeUndefined()
    })

    it("goes back when let go early, and back out of the way when the phone takes the finger", async () => {
        const early = await phone()
        expect(early.swipe([100, 300], [180, 300]).held).toBe(true)
        expect(early.ended).toEqual([])
        expect(early.bar.hasAttribute("data-held")).toBe(false)
        const taken = await phone()
        taken.swipe([100, 300], [330, 300], { last: "touchcancel" })
        expect(taken.ended).toEqual([])
        expect(taken.bar.hasAttribute("data-held")).toBe(false)
    })

    it("opens from the right in Arabic, and closes back to it", async () => {
        const opening = await phone({ rtl: true })
        const under = opening.swipe([290, 300], [120, 300])
        expect(under.transform).toBe(`translateX(${(1 - 153 / 296) * 100}%)`)
        expect(opening.ended).toEqual([true])
        const wrongSide = await phone({ rtl: true })
        expect(wrongSide.swipe([60, 300], [250, 300]).held).toBe(false)
        const closing = await phone({ rtl: true, open: true })
        closing.swipe([150, 300], [340, 300], { on: closing.bar })
        expect(closing.ended).toEqual([false])
    })

    it("leaves the page's own scroll, up and down or sideways, alone", async () => {
        const down = await phone()
        expect(down.swipe([100, 300], [130, 500]).held).toBe(false)
        const table = new FakeElement("table")
        table.scrollWidth = 700
        const sideways = await phone()
        expect(sideways.swipe([100, 300], [330, 300], { on: new FakeElement("td", table) }).held).toBe(false)
        const outward = await phone()
        expect(outward.swipe([100, 300], [20, 300]).held).toBe(false)
        for (const left of [down, sideways, outward]) expect([left.prevented(), left.ended]).toEqual([0, []])
    })

    it("leaves the edge to the phone's back swipe, but in the iPhone's app, which has none", async () => {
        expect((await phone()).swipe([5, 300], [250, 300]).held).toBe(false)
        const app = await phone({ iphoneApp: true })
        app.swipe([5, 300], [250, 300])
        expect(app.ended).toEqual([true])
    })

    it("is off while the page is zoomed in, past the first third, and for a finger picking text", async () => {
        const zoomed = await phone()
        zoomed.root.setAttribute("data-zoomed")
        expect(zoomed.swipe([100, 300], [330, 300]).held).toBe(false)
        expect((await phone()).swipe([140, 300], [380, 300]).held).toBe(false)
        expect((await phone({ picked: true })).swipe([100, 300], [330, 300], { step: 600 }).held).toBe(false)
        // One that only rested first still swipes.
        expect((await phone()).swipe([100, 300], [330, 300], { step: 600 }).held).toBe(true)
    })
})

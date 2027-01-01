import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { HomeFile } from "./mobile/home-files"

/**
 * What a press on a file does on an iPhone's home screen (components/AppFiles.tsx,
 * lib/mobile/home-files.ts; LATER_CHANGES_PLAN.md §7.77): the component's own
 * listeners, run without React, over a stand-in for the phone's share sheet,
 * and what the window it draws is given.
 */
let drawn: (HomeFile | null)[] = []
let refs: { current: unknown }[] = []
vi.mock("react", () => ({
    useRef: (current: unknown) => { const ref = { current }; refs.push(ref); return ref },
    useState: (first: unknown) => [first, (now: HomeFile | null) => { drawn.push(now) }],
    useEffect: (run: () => unknown) => { run() },
}))
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard/payroll" }))
vi.mock("@/components/ui/FileComing", () => ({ FileComing: () => null }))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => { throw new Error("The window says it, not a toast.") } }) }))

const HERE = "https://nizmo.example.com/dashboard/payroll"
const EXPORT = "https://nizmo.example.com/api/payroll/2026/12/export"
const STORED = "https://nizmo.example.com/api/files/c/tasks/1760000000000-ab.docx"
const wait = (ms = 0) => new Promise(done => setTimeout(done, ms))
/** Longer than a file may take before the window comes. */
const SLOW = 340
const refusal = (name: string) => Object.assign(new Error(name), { name })
const answer = (body: BodyInit = "file", headers: Record<string, string> = {}) =>
    new Response(body, { headers: { "Content-Type": "application/vnd.ms-excel", "Content-Disposition": 'attachment; filename="payroll.xlsx"', ...headers } })

describe("a press on a file, on an iPhone's home screen", () => {
    let press: (href?: string) => { prevented: boolean }
    let shared: string[]
    let asked: string[]
    let signal: AbortSignal | undefined
    let share: () => Promise<void>
    let send: () => Promise<Response>
    let listeners: Record<string, (e: unknown) => void>
    type Home = { open(): void; again(): void; dismiss(): void }
    const home = () => refs.find(r => (r.current as Home | null)?.dismiss)!.current as Home
    const last = () => drawn.at(-1)
    const states = () => drawn.map(d => d?.state ?? null)

    beforeEach(async () => {
        drawn = []
        refs = []
        shared = []
        asked = []
        share = async () => { }
        send = async () => answer()
        listeners = {}
        vi.stubGlobal("window", {
            location: { href: HERE }, matchMedia: () => ({ matches: true }), removeEventListener: () => { },
            addEventListener: (name: string, run: (e: unknown) => void) => { listeners[name] = run },
            dispatchEvent: (e: CustomEvent) => { listeners[e.type](e) },
        })
        vi.stubGlobal("navigator", {
            userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X)", maxTouchPoints: 5, standalone: true, canShare: () => true,
            share: (data: { files: File[] }) => { shared.push(data.files[0].name); return share() },
        })
        vi.stubGlobal("fetch", (url: string, init?: { signal?: AbortSignal }) => { asked.push(url); signal = init?.signal; return send() })
        const { default: AppFiles } = await import("@/components/AppFiles")
        AppFiles()
        press = (href = EXPORT) => {
            const link = { href, target: "", dataset: {}, getAttribute: () => "", hasAttribute: (name: string) => name === "download" }
            const said = { prevented: false }
            listeners.click({ target: { closest: () => link }, preventDefault: () => { said.prevented = true } })
            return said
        }
    })
    afterEach(() => { vi.unstubAllGlobals() })

    it("never leaves the page: one that's there at once goes to the share sheet with no window", async () => {
        expect(press().prevented).toBe(true)
        await wait(20)
        expect(asked).toEqual([EXPORT])
        expect(shared).toEqual(["payroll.xlsx"])
        expect(drawn).toEqual([])
    })

    it("closing the sheet is back on the page, and the next press works even if the phone never said it closed", async () => {
        share = async () => { throw refusal("AbortError") }
        press()
        await wait(20)
        share = () => new Promise(() => { })
        press()
        await wait(20)
        press()
        await wait(20)
        expect(shared).toHaveLength(3)
        expect(drawn).toEqual([])
    })

    it("one that takes a while has the window, and the sheet opens by itself as it comes", async () => {
        send = async () => { await wait(SLOW); return answer() }
        share = () => new Promise(() => { })
        press()
        press()
        await wait(SLOW + 60)
        expect(asked).toHaveLength(1)
        expect(states()[0]).toBe("coming")
        expect(shared).toEqual(["payroll.xlsx"])
        // Under the sheet, though the phone never says how that ended.
        await wait(560)
        expect(last()).toBeNull()
        press()
        await wait(20)
        expect(asked).toHaveLength(2)
        home().dismiss()
    })

    it("says how much has come, only where Nizmo said the file's size", async () => {
        const parts = (headers: Record<string, string>) => async () => answer(new ReadableStream({
            async start(to) {
                to.enqueue(new Uint8Array(30))
                await wait(SLOW)
                to.enqueue(new Uint8Array(30))
                await wait(20)
                to.enqueue(new Uint8Array(40))
                to.close()
            },
        }), headers)
        send = parts({ "X-File-Size": "100" })
        press(STORED)
        await wait(SLOW + 80)
        const got = drawn.flatMap(d => (d?.state === "coming" ? [[d.got, d.size, d.name]] : []))
        expect(got).toEqual([[30, 100, "payroll.xlsx"], [60, 100, "payroll.xlsx"], [100, 100, "payroll.xlsx"]])
        expect(shared).toEqual(["payroll.xlsx"])
        drawn = []
        send = parts({})
        press(STORED)
        await wait(SLOW + 80)
        expect(drawn.every(d => d?.state !== "coming" || d.size === undefined)).toBe(true)
    })

    it("came too late for its press: the window has the file, and its button opens it at once", async () => {
        share = async () => { throw refusal("NotAllowedError") }
        press()
        await wait(20)
        const ready = last()
        expect(ready?.state === "ready" && ready.ready.name).toBe("payroll.xlsx")
        // The page is under the window: nothing else is brought meanwhile.
        press()
        share = async () => { }
        home().open()
        // Before anything is waited for, or the press wouldn't count.
        expect(shared).toHaveLength(2)
        await wait(20)
        expect(asked).toHaveLength(1)
        expect(last()).toBeNull()
    })

    it("refused straight from a press too, it says it failed", async () => {
        share = async () => { throw refusal("NotAllowedError") }
        press()
        await wait(20)
        home().open()
        await wait(20)
        expect(states()).toEqual(["ready", "failed"])
    })

    it("one that couldn't be had says so, and Try again brings it, the window staying", async () => {
        send = async () => new Response("{}", { status: 403, headers: { "Content-Type": "application/json" } })
        press()
        await wait(20)
        expect(states()).toEqual(["failed"])
        send = async () => answer()
        home().again()
        expect(last()?.state).toBe("coming")
        await wait(20)
        expect(asked).toHaveLength(2)
        expect(shared).toEqual(["payroll.xlsx"])
        expect(last()).toBeNull()
    })

    it("cancelled, or the page left, it's let go: nothing opens later", async () => {
        send = async () => { await wait(SLOW + 40); return answer() }
        press()
        await wait(SLOW)
        home().dismiss()
        expect(signal?.aborted).toBe(true)
        expect(last()).toBeNull()
        await wait(100)
        expect(shared).toEqual([])
        expect(last()).toBeNull()
        // Let go of before its window had come, it doesn't come.
        press()
        await wait(20)
        home().dismiss()
        await wait(SLOW)
        expect(last()).toBeNull()
        // Closed while the phone was still refusing it: the window doesn't come back.
        send = async () => answer()
        share = async () => { await wait(40); throw refusal("NotAllowedError") }
        press()
        await wait(20)
        home().dismiss()
        await wait(60)
        expect(last()).toBeNull()
    })

    it("a file the page makes itself has the same window, and is made again only by Try again", async () => {
        const { saveMade } = await import("./mobile/files")
        let made = 0
        const make = async () => { made++; if (made === 1) throw new Error("No connection."); return new Blob(["file"]) }
        await saveMade(make, "names.xlsx")
        await wait(20)
        expect(states()).toEqual(["failed"])
        share = async () => { throw refusal("NotAllowedError") }
        home().again()
        await wait(20)
        expect(last()?.state).toBe("ready")
        share = async () => { }
        home().open()
        await wait(20)
        expect(made).toBe(2)
        expect(shared).toEqual(["names.xlsx", "names.xlsx"])
        expect(asked).toEqual([])
    })
})

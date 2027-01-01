import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * What a press on a file does on an iPhone's home screen (components/AppFiles.tsx;
 * LATER_CHANGES_PLAN.md §7.77): the component's own listeners, run without
 * React, over a stand-in for the phone's share sheet.
 */
const toasts: string[] = []
vi.mock("react", () => ({
    useRef: (current: unknown) => ({ current }),
    useEffect: (run: () => unknown) => { run() },
}))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: (message: string) => { toasts.push(message) } }) }))

const HERE = "https://nizmo.example.com/dashboard/payroll"
const EXPORT = "https://nizmo.example.com/api/payroll/2026/12/export"
const settle = () => new Promise(done => setTimeout(done, 0))
const refusal = (name: string) => Object.assign(new Error(name), { name })

describe("a press on a file, on an iPhone's home screen", () => {
    let press: (href?: string) => { prevented: boolean }
    let shared: string[]
    let asked: string[]
    let share: () => Promise<void>
    let listeners: Record<string, (e: unknown) => void>

    beforeEach(async () => {
        toasts.length = 0
        shared = []
        asked = []
        share = async () => { }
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
        vi.stubGlobal("fetch", async (url: string) => {
            asked.push(url)
            return new Response("file", { headers: { "Content-Type": "application/vnd.ms-excel", "Content-Disposition": 'attachment; filename="payroll.xlsx"' } })
        })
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

    it("never leaves the page: the file goes to the share sheet", async () => {
        expect(press().prevented).toBe(true)
        await settle()
        expect(asked).toEqual([EXPORT])
        expect(shared).toEqual(["payroll.xlsx"])
        expect(toasts).toEqual([])
    })

    it("says nothing when the sheet is closed, and the next press works even if the phone never said so", async () => {
        share = async () => { throw refusal("AbortError") }
        press()
        await settle()
        expect(toasts).toEqual([])
        share = () => new Promise(() => { })
        press()
        await settle()
        press()
        await settle()
        expect(shared).toHaveLength(3)
    })

    it("brings a file once while it's on its way", async () => {
        press()
        press()
        await settle()
        expect(asked).toHaveLength(1)
        expect(shared).toHaveLength(1)
    })

    it("came too late for its press: the next one opens it at once, without asking for it again", async () => {
        share = async () => { throw refusal("NotAllowedError") }
        press()
        await settle()
        expect(toasts).toEqual(["app_file_ready"])
        share = async () => { }
        press()
        // Before anything is waited for, or the press wouldn't count.
        expect(shared).toHaveLength(2)
        expect(asked).toHaveLength(1)
        await settle()
        // Once only: after that it's asked for again, by whoever is signed in then.
        press()
        await settle()
        expect(asked).toHaveLength(2)
    })

    it("so does a file the page makes itself, which isn't made again for it", async () => {
        const { openWaiting, saveBlob } = await import("./mobile/files")
        let made = 0
        // As the usernames' and the expense statement's buttons do.
        const pressButton = async (of: string) => {
            if (openWaiting(of)) return
            await settle()
            made++
            saveBlob(new Blob(["file"]), "names.xlsx", of)
        }
        share = async () => { throw refusal("NotAllowedError") }
        await pressButton("/api/names?companyId=a")
        await settle()
        expect(toasts).toEqual(["app_file_ready"])
        share = async () => { }
        void pressButton("/api/names?companyId=a")
        expect(shared).toEqual(["names.xlsx", "names.xlsx"])
        expect(made).toBe(1)
        await settle()
        // Once only, and never for another company's, of the same name.
        await pressButton("/api/names?companyId=a")
        await settle()
        expect(made).toBe(2)
        share = async () => { throw refusal("NotAllowedError") }
        await pressButton("/api/names?companyId=a")
        await settle()
        await pressButton("/api/names?companyId=b")
        expect(made).toBe(4)
    })

    it("another file isn't given the one that waits", async () => {
        share = async () => { throw refusal("NotAllowedError") }
        press()
        await settle()
        press(`${EXPORT}?locale=ar`)
        await settle()
        expect(asked).toEqual([EXPORT, `${EXPORT}?locale=ar`])
    })

    it("refused straight from a press, or not had at all: says it failed", async () => {
        share = async () => { throw refusal("NotAllowedError") }
        press()
        await settle()
        press()
        await settle()
        expect(toasts).toEqual(["app_file_ready", "app_file_failed"])
        vi.stubGlobal("fetch", async () => new Response("{}", { status: 403, headers: { "Content-Type": "application/json" } }))
        press()
        await settle()
        expect(toasts.at(-1)).toBe("app_file_failed")
        expect(shared).toHaveLength(2)
    })
})

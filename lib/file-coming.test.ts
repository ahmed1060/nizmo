import { beforeEach, describe, expect, it, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import type { HomeFile } from "./mobile/home-files"
import { ar } from "./translations/ar"
import { en } from "./translations/en"
import { stripComments } from "./strip-comments"

/**
 * The window for a file on its way, on an iPhone's home screen
 * (components/ui/FileComing.tsx; DESIGN.md §5.5), as it's drawn in each state.
 */
let locale: "en" | "ar" = "en"
vi.mock("react-dom", async importOriginal => ({ ...await importOriginal<typeof import("react-dom")>(), createPortal: (node: unknown) => node }))
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale, t: (key: string) => (locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }),
}))

const { FileComing } = await import("@/components/ui/FileComing")
const PAYROLL = { from: "https://nizmo.example.com/api/payroll/2026/12/export", save: true }
const LEASE = { from: "https://nizmo.example.com/api/files/c/tasks/1760000000000-ab.docx", name: "عقد الإيجار.docx", save: true }
const MB = 1024 * 1024

describe("the window for a file on its way", () => {
    const draw = (now: HomeFile | null) => {
        vi.stubGlobal("document", { body: {} })
        const html = renderToStaticMarkup(h(FileComing, { now, onOpen: () => { }, onAgain: () => { }, onClose: () => { } }))
        vi.unstubAllGlobals()
        return html
    }
    const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map(m => m[1])
    beforeEach(() => { locale = "en" })

    it("is a dialog named by its title, over any other, and nothing where no file is on its way", () => {
        expect(draw(null)).toBe("")
        const html = draw({ state: "coming", file: PAYROLL })
        expect(html).toMatch(/^<div class="ui-dialog-backdrop is-over-modal"><div role="dialog"/)
        const title = /<h2 id="([^"]+)" class="ui-dialog-title">Preparing the file<\/h2>/.exec(html)?.[1]
        expect(html).toContain(`aria-modal="true" aria-labelledby="${title}"`)
        expect(html).toContain(`role="progressbar" aria-labelledby="${title}"`)
    })

    it("gives no amount it doesn't know: the payroll file has no size until it's made", () => {
        const html = draw({ state: "coming", file: PAYROLL })
        expect(html).toContain('data-state="coming"')
        expect(html).not.toMatch(/aria-valuenow|%|\bMB\b/)
        // Drawn as the Excel sheet it will be.
        expect(html).toContain("is-sheet")
        expect(html.match(/<i /g)).toHaveLength(24)
        expect(buttons(html)).toEqual(["Cancel"])
    })

    it("says how much of an attachment has come, and writes as much of its page", () => {
        locale = "ar"
        const html = draw({ state: "coming", file: LEASE, name: LEASE.name, got: 1.9 * MB, size: 3.8 * MB })
        expect(html).toContain('data-state="sized"')
        expect(html).toContain('aria-valuenow="50"')
        expect(html).toContain("<bdi>١٫٩ MB</bdi> من <bdi>٣٫٨ MB</bdi>")
        expect(html).toContain("<bdi>عقد الإيجار</bdi>")
        expect(html).not.toContain("is-sheet")
        expect(html).toContain("--written:4.5")
        expect(html.match(/<i /g)).toHaveLength(9)
        expect(buttons(html)).toEqual(["إلغاء"])
    })

    it("has Open the file once it's ready too late for its press, and Try again when it couldn't be had", () => {
        const ready = draw({ state: "ready", file: PAYROLL, ready: new File([new Uint8Array(10240)], "payroll_2026-12_approved_en.xlsx") })
        expect(ready).toContain("<bdi>payroll_2026-12_approved_en</bdi>")
        expect(ready).toContain("Excel file · <bdi>10 KB</bdi>")
        expect(buttons(ready)).toEqual(["Close", "Open the file"])
        locale = "ar"
        const failed = draw({ state: "failed", file: PAYROLL })
        expect(failed).toContain("يُرجى التحقق من الاتصال بالإنترنت، ثم إعادة المحاولة.")
        expect(failed).not.toContain("progressbar")
        expect(buttons(failed)).toEqual(["إغلاق", "إعادة المحاولة"])
    })

    it("without motion, stays half written in place of being written over and over", () => {
        const css = stripComments(readFileSync("components/ui/ui.css", "utf8"))
        const still = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"))
        expect(still).toMatch(/\.ui-coming\[data-state="coming"\] \.ui-coming-cells > i::after \{\s*opacity: 0\.4;\s*animation: none;\s*\}/)
    })
})

describe("a stored file, as it's sent", () => {
    it("says its size, which is how the window knows it", () => {
        expect(readFileSync("lib/services/stored-file.ts", "utf8")).toContain("[FILE_SIZE_HEADER]: String(data.size),")
        expect(readFileSync("lib/mobile/files.ts", "utf8")).toContain("res.headers.get(FILE_SIZE_HEADER)")
    })
})

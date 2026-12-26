import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { downloadName, FILE_KIND_KEYS, fileKind, fileOpens, isStoredName, nameOr, shownFileName } from "./file-kind"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/** A file's name as it's shown, its type, and how it opens (LATER_CHANGES_PLAN.md §7.77, PR 2). */

describe("a file's type", () => {
    it("is what its extension says, whatever its case", () => {
        for (const [name, kind] of [["a.jpg", "photo"], ["a.JPEG", "photo"], ["a.webp", "photo"], ["عقد.PDF", "pdf"], ["a.docx", "word"], ["a.xls", "excel"], ["a.pptx", "powerpoint"], ["a.csv", "csv"], ["a.zip", "file"], ["a", "file"], ["", "file"]]) expect(fileKind(name), name).toBe(kind)
        // Never a name every object has.
        expect(fileKind("a.constructor")).toBe("file")
    })

    it("is its address's where its name doesn't say", () => {
        expect(fileKind("Receipt", "/api/files/c1/receipts/1-a.jpg")).toBe("photo")
        expect(fileKind(undefined, "/api/files/c1/misc/1-a.pdf?x=1")).toBe("pdf")
        expect(fileKind("a.pdf", "/api/files/c1/misc/1-a.jpg")).toBe("pdf")
    })

    it("has words in both languages, with no extension in them", () => {
        for (const key of Object.values(FILE_KIND_KEYS)) {
            for (const words of [en[key], ar[key]]) {
                expect(words, key).toBeTruthy()
                expect(words, key).not.toMatch(/\./)
            }
        }
    })
})

describe("a file's name on screen", () => {
    it("has no extension", () => {
        expect(shownFileName("Invoice 12.pdf")).toBe("Invoice 12")
        expect(shownFileName("report.v2.DOCX")).toBe("report.v2")
        expect(shownFileName(" فاتورة المورد.jpg ")).toBe("فاتورة المورد")
    })

    it("stays as it is where what follows the dot isn't a file's type, or nothing would be left", () => {
        for (const name of ["Mr. Adel", "v1.2", "Invoice", ".pdf", ""]) expect(shownFileName(name)).toBe(name)
    })

    it("tells a made-up stored name from a person's own", () => {
        expect(isStoredName("1766563200000-k3j9x2.jpg")).toBe(true)
        for (const name of ["gate.jpg", "2026-12-24.jpg", "1766563200000.jpg", "1766563200000-صورة.jpg"]) expect(isStoredName(name), name).toBe(false)
    })
})

describe("an attachment with no name of its own", () => {
    it("has its place among the others, in the page's digits", () => {
        expect(nameOr("gate.jpg", en.file_unnamed, 1, "en")).toBe("gate.jpg")
        expect(nameOr("1766563200000-k3j9x2.jpg", en.file_unnamed, 2, "en")).toBe("Attachment 2")
        expect(nameOr(undefined, ar.file_unnamed, 2, "ar")).toBe("مرفق ٢")
    })
})

describe("how a file opens", () => {
    it("a photo or a PDF Nizmo sends, in the window; any other it sends, as a download; another address, in a tab", () => {
        expect(fileOpens("/api/files/c1/misc/1-a.jpg", "photo")).toBe("window")
        expect(fileOpens("/api/portal/documents/r1/0", "pdf")).toBe("window")
        expect(fileOpens("/api/files/c1/misc/1-a.xlsx", "excel")).toBe("download")
        expect(fileOpens("https://files.test/a.jpg", "photo")).toBe("tab")
        expect(fileOpens("/api/templates/raw?locale=en", "excel")).toBe("tab")
    })

    it("a download keeps its extension, or takes its stored file's", () => {
        expect(downloadName("Invoice.pdf", "/api/files/c1/misc/1-a.pdf")).toBe("Invoice.pdf")
        expect(downloadName("Receipt", "/api/files/c1/receipts/1-a.jpg")).toBe("Receipt.jpg")
        expect(downloadName("Licence", "/api/portal/documents/r1/0")).toBe("Licence")
        expect(downloadName("Receipt 3", "/api/portal/statements/s1/receipts/3", "pdf")).toBe("Receipt 3.pdf")
    })

    it("only Nizmo's own pages may frame a file, and nothing else of Nizmo's may be framed", () => {
        const config = readFileSync("next.config.mjs", "utf8")
        expect(config).toContain("const FILE_ROUTES = ['/api/files/:path*', '/api/portal/documents/:path*', '/api/portal/statements/:path*'];")
        expect(config.match(/value: 'SAMEORIGIN'/g)?.length).toBe(1)
        expect(config).toContain("{ key: 'X-Frame-Options', value: 'DENY' }")
    })
})

describe("the window", () => {
    const WINDOW = readFileSync("components/ui/FileWindow.tsx", "utf8")

    it("is a dialog over the page, or over another dialog, whose presses don't reach what it was opened from", () => {
        expect(WINDOW).toContain("createPortal(")
        expect(WINDOW).toContain("useDialog(true, onClose)")
        expect(WINDOW).toContain('className="ui-dialog-backdrop is-over-modal ui-file-window-backdrop" onClick={e => { e.stopPropagation();')
    })

    it("leaves a press with a key held to the browser, which opens a tab", () => {
        expect(WINDOW).toContain("if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return\n        e.preventDefault()")
    })

    it("Tab reaches a PDF's viewer, and goes round to the start after it", () => {
        expect(WINDOW).toContain('className="ui-file-window-end" tabIndex={0} aria-hidden="true"')
    })

    it("a statement's PDF receipt opens in it for a client too, whose address doesn't say it's one", () => {
        expect(fileKind("Receipt 3", "/api/portal/statements/s1/receipts/3")).toBe("file")
        expect(fileOpens("/api/portal/statements/s1/receipts/3", "pdf")).toBe("window")
        expect(readFileSync("components/charges/ClientStatement.tsx", "utf8")).toContain('<FileChip name={receiptName(n)} kind="pdf" href={receipt.url} />')
    })

    it("a receipt opens in it from every list of costs", () => {
        for (const file of ["ExpensesTab", "MyCosts", "ReviewDialog"]) expect(readFileSync(`components/expenses/${file}.tsx`, "utf8"), file).toMatch(/<FileLink [^>]*href=\{\w+\.receiptUrl!?\}/)
        expect(readFileSync("components/expenses/ClientExpensesTab.tsx", "utf8")).toContain("{fileWindow}")
    })
})

describe("a task's attachments", () => {
    it("are sent with their own names, who and when being the server's to say", () => {
        expect(readFileSync("app/(dashboard)/dashboard/tasks/[id]/client.tsx", "utf8")).toContain("uploadedFilesSent.push({ url: data.url, name: file.name })")
        const service = readFileSync("lib/services/task.service.ts", "utf8")
        const saved = service.slice(service.indexOf("const formattedNew ="), service.indexOf("finalAttachments = [...finalAttachments, ...formattedNew]"))
        expect(saved).toContain("attachmentsIn(newAttachments).map(({ url, name }) => ({")
        expect(saved).toContain("uploadedById: userId,")
        expect(saved).not.toContain("...att")
    })
})

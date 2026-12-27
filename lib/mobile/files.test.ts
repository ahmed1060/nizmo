import { afterEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { filesPlugin, giveToApp, handOver, phoneFileName, pressedFile, sentName, type FilesPlugin, type LinkLike } from "./files"

/**
 * Files inside the app (LATER_CHANGES_PLAN.md §7.77): which pressed links are
 * the phone's, what they're named there, and what the app is handed. The
 * plugin itself is native; no Android SDK or Xcode here, so its sources are
 * read for the rules, and a pull request that changes them builds both apps.
 */
const HERE = "https://nizmo.example.com/dashboard/tasks/1"
const link = (href: string, more: { target?: string; download?: string; data?: Record<string, string> } = {}): LinkLike => ({
    href, target: more.target ?? "", dataset: more.data ?? {},
    getAttribute: name => (name === "download" ? more.download ?? null : null),
    hasAttribute: name => name === "download" && more.download !== undefined,
})

describe("a link pressed in the app", () => {
    it("is the phone's when it downloads, or opens a file Nizmo sends in a tab", () => {
        expect(pressedFile(link("/api/files/c/receipts/1.pdf", { download: "Receipt.pdf" }), HERE))
            .toEqual({ from: "https://nizmo.example.com/api/files/c/receipts/1.pdf", name: "Receipt.pdf", save: true })
        // An export names itself as it's sent.
        expect(pressedFile(link("/api/payroll/2026/12/export", { download: "" }), HERE))
            .toEqual({ from: "https://nizmo.example.com/api/payroll/2026/12/export", name: undefined, save: true })
        expect(pressedFile(link("/api/files/c/tasks/1.pdf", { target: "_blank", data: { openName: "Contract.pdf" } }), HERE))
            .toEqual({ from: "https://nizmo.example.com/api/files/c/tasks/1.pdf", name: "Contract.pdf", save: false })
        expect(pressedFile(link("/api/templates/download?locale=ar", { target: "_blank" }), HERE)?.save).toBe(false)
    })

    it("is left alone when it opens the file's window, a page, or another site", () => {
        expect(pressedFile(link("/api/files/c/tasks/1.jpg", { target: "_blank", data: { fileName: "Photo.jpg" } }), HERE)).toBeNull()
        expect(pressedFile(link("/portal/statements/1", { target: "_blank" }), HERE)).toBeNull()
        expect(pressedFile(link("/dashboard/usernames"), HERE)).toBeNull()
        expect(pressedFile(link("https://maps.example.org/api/x", { target: "_blank" }), HERE)).toBeNull()
        expect(pressedFile(link("https://maps.example.org/api/x", { download: "x" }), HERE)).toBeNull()
        expect(pressedFile(link("http://["), HERE)).toBeNull()
    })
})

describe("a file's name on the phone", () => {
    it("is the one Nizmo sent it under", () => {
        expect(sentName("inline; filename*=UTF-8''%D8%B9%D9%82%D8%AF.pdf")).toBe("عقد.pdf")
        expect(sentName('attachment; filename="payroll-2026-12.xlsx"')).toBe("payroll-2026-12.xlsx")
        expect(sentName(`attachment; filename="a.xlsx"; filename*=UTF-8''b%20c.xlsx`)).toBe("b c.xlsx")
        expect(sentName(`attachment; filename="a.xlsx"; filename*=UTF-8''%E0%A4%A`)).toBe("a.xlsx")
        expect(sentName("inline")).toBeNull()
        expect(sentName(null)).toBeNull()
    })

    it("has nothing a file's name can't, and keeps its extension however long it is", () => {
        expect(phoneFileName("كشف 1/12: مراجعة.xlsx")).toBe("كشف 1-12- مراجعة.xlsx")
        expect(phoneFileName("../../secret.pdf")).not.toMatch(/[/\\]|^\./)
        expect(phoneFileName(".pdf")).toMatch(/^[^.]/)
        expect(phoneFileName("")).toBe("Nizmo")
        const long = phoneFileName("م".repeat(300) + ".pdf")
        expect(long.endsWith("م.pdf")).toBe(true)
        expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(210)
    })
})

describe("handing a file over", () => {
    const phone = (over: Partial<FilesPlugin> = {}) => {
        const calls: unknown[] = []
        const plugin: FilesPlugin = {
            open: async o => { calls.push(["open", o]) },
            save: async o => { calls.push(["save", o]); return { saved: true } },
            ...over,
        }
        return { plugin, calls }
    }
    const sends = (type: string, disposition?: string, status = 200) => ({
        get: async () => new Response("file", { status, headers: { "Content-Type": type, ...(disposition ? { "Content-Disposition": disposition } : {}) } }),
        encode: async (blob: Blob) => Buffer.from(await blob.arrayBuffer()).toString("base64"),
    })
    const url = "https://nizmo.example.com/api/files/c/tasks/1760000000000-ab.pdf"
    const data = Buffer.from("file").toString("base64")

    it("opens a PDF, under a name that says it's one", async () => {
        const { plugin, calls } = phone()
        expect(await handOver(plugin, { from: url, name: "Receipt", save: false }, sends("application/pdf"))).toBe("opened")
        expect(calls).toEqual([["open", { name: "Receipt.pdf", data }]])
    })

    it("saves a PDF by Download, and any other file however it's pressed", async () => {
        const { plugin, calls } = phone()
        expect(await handOver(plugin, { from: url, name: "Receipt.pdf", save: true }, sends("application/pdf"))).toBe("saved")
        expect(await handOver(plugin, { from: url, save: false }, sends("application/octet-stream", 'attachment; filename="t.xlsx"'))).toBe("saved")
        expect(calls).toEqual([
            ["save", { name: "Receipt.pdf", type: "application/pdf", data }],
            ["save", { name: "t.xlsx", type: "application/octet-stream", data }],
        ])
    })

    it("saves what the page made itself", async () => {
        const { plugin, calls } = phone({})
        await handOver(plugin, { from: new Blob(["file"], { type: "text/csv;charset=utf-8" }), name: "names.csv", save: true }, sends(""))
        expect(calls).toEqual([["save", { name: "names.csv", type: "text/csv", data }]])
    })

    it("says when the person closes the Save screen, and when no app opens PDFs", async () => {
        expect(await handOver(phone({ save: async () => ({ saved: false }) }).plugin, { from: url, save: true }, sends("application/pdf"))).toBe("closed")
        const none = phone({ open: async () => { throw Object.assign(new Error("none"), { code: "NO_VIEWER" }) } })
        expect(await handOver(none.plugin, { from: url, save: false }, sends("application/pdf"))).toBe("no-viewer")
        const broken = phone({ open: async () => { throw Object.assign(new Error("x"), { code: "FILE_UNAVAILABLE" }) } })
        await expect(handOver(broken.plugin, { from: url, save: false }, sends("application/pdf"))).rejects.toThrow()
    })

    it("hands over nothing that isn't the file: a refusal, or a page sent in its place", async () => {
        const { plugin, calls } = phone()
        await expect(handOver(plugin, { from: url, save: true }, sends("application/pdf", undefined, 404))).rejects.toThrow()
        await expect(handOver(plugin, { from: url, save: true }, sends("text/html; charset=utf-8"))).rejects.toThrow()
        await expect(handOver(plugin, { from: url, save: true }, sends("application/json"))).rejects.toThrow()
        expect(calls).toEqual([])
    })
})

describe("where there's no plugin", () => {
    afterEach(() => { vi.unstubAllGlobals() })

    it("a browser and an older build do as they did", () => {
        expect(filesPlugin()).toBeNull()
        vi.stubGlobal("window", {})
        expect(giveToApp({ from: "https://nizmo.example.com/api/files/a/b/c", save: true })).toBe(false)
        vi.stubGlobal("window", { Capacitor: { isNativePlatform: () => true, Plugins: { NizmoCheckIn: {} } } })
        expect(filesPlugin()).toBeNull()
        const NizmoFiles = {}
        vi.stubGlobal("window", { Capacitor: { isNativePlatform: () => true, Plugins: { NizmoFiles } } })
        expect(filesPlugin()).toBe(NizmoFiles)
    })
})

describe("the app's side", () => {
    const java = readFileSync("mobile/android/app/src/main/java/com/shsd/nizmo/NizmoFilesPlugin.java", "utf8")
    const swift = readFileSync("mobile/ios/App/App/NizmoFilesPlugin.swift", "utf8")

    it("is in both apps", () => {
        expect(readFileSync("mobile/android/app/src/main/java/com/shsd/nizmo/MainActivity.java", "utf8")).toContain("registerPlugin(NizmoFilesPlugin.class);")
        expect(readFileSync("mobile/ios/App/App/NizmoViewController.swift", "utf8")).toContain("registerPluginInstance(NizmoFilesPlugin())")
        expect(readFileSync("mobile/ios/App/App.xcodeproj/project.pbxproj", "utf8")).toContain("NizmoFilesPlugin.swift in Sources")
        expect(java).toContain('@CapacitorPlugin(name = "NizmoFiles")')
        expect(swift).toContain('jsName = "NizmoFiles"')
    })

    it("keeps a file where no other app reads it, lets a PDF app read that one alone, and asks the person where to save", () => {
        expect(java).toContain("getContext().getCacheDir()")
        expect(java).not.toMatch(/getExternal|MediaStore|WRITE_EXTERNAL|FLAG_GRANT_WRITE|FLAG_GRANT_PERSISTABLE/)
        expect(java).toContain("Intent.ACTION_CREATE_DOCUMENT")
        expect(swift).toContain("FileManager.default.temporaryDirectory")
        expect(swift).toContain("UIDocumentPickerViewController(forExporting: [file], asCopy: true)")
        const manifest = readFileSync("mobile/android/app/src/main/AndroidManifest.xml", "utf8")
        expect(manifest).not.toMatch(/EXTERNAL_STORAGE|READ_MEDIA/)
        expect(manifest).toMatch(/FileProvider"[\s\S]*?android:exported="false"/)
    })

    it("on Android, takes the file out of the call before a screen opens, which would close the app over its size", () => {
        const keep = java.slice(java.indexOf("private File keep"), java.indexOf("private static String safeName"))
        expect(keep).toContain('call.getData().remove("data");')
    })
})

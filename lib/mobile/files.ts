/**
 * Files inside the Nizmo app (LATER_CHANGES_PLAN.md §7.77). The app's web
 * view neither shows a PDF nor downloads a file, so there the page fetches
 * the file itself, from Nizmo's own address and with the person's session as
 * for anything else on it, and hands it to the app's own plugin, NizmoFiles
 * (mobile/): a PDF opens on the phone, and any other file, or a PDF by
 * Download, is saved where the person says.
 *
 * The site added to an iPhone's or an iPad's home screen has no plugin, but
 * goes the same way. iOS opens a file there over the whole page with nothing
 * that closes it or goes back (WebKit bugs 236943 and 290847), so the page
 * hands it to the phone's own share sheet instead, which opens or saves it
 * and closes back to the page.
 *
 * In a browser's tab, on Android's home screen, and in a build of the app
 * from before the plugin, every link works as it did.
 */

import { inNativeApp, onAppleHomeScreen } from "@/lib/mobile/native"

export interface FilesPlugin {
    /** Shows a PDF; refused with NO_VIEWER where an Android phone has no app for one. */
    open(options: { name: string; data: string }): Promise<void>
    /** Asks where to save the file; `saved` is false when the person closes that. */
    save(options: { name: string; type: string; data: string }): Promise<{ saved: boolean }>
}

/** The app's plugin; null in a browser, and in a build without it. */
export function filesPlugin(): FilesPlugin | null {
    if (typeof window === "undefined") return null
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> } }).Capacitor
    return cap?.isNativePlatform?.() ? (cap.Plugins?.NizmoFiles as FilesPlugin | undefined) ?? null : null
}

/**
 * A file to hand to the app: where Nizmo sends it from, or what the page made
 * itself, such as an Excel sheet. `of` says what that one was made from, such
 * as the address of its rows, company included, as its name doesn't.
 */
export type AppFile = { from: string | Blob; name?: string; of?: string; save: boolean }

export type LinkLike = { href: string; target: string; dataset: DOMStringMap; getAttribute(name: string): string | null; hasAttribute(name: string): boolean }

/**
 * The file a pressed link gives, or null for any other link: one marked as a
 * download, or one that opens a file Nizmo sends (/api/) in a new tab. A link
 * that opens the file's window (FileWindow.tsx) is the window's, not this.
 */
export function pressedFile(link: LinkLike, here: string): AppFile | null {
    let to: URL
    try {
        to = new URL(link.href, here)
    } catch {
        return null
    }
    if (to.origin !== new URL(here).origin || !to.pathname.startsWith("/api/")) return null
    if (link.hasAttribute("download")) return { from: to.href, name: link.getAttribute("download") || undefined, save: true }
    if (link.target !== "_blank" || link.dataset.fileName !== undefined) return null
    return { from: to.href, name: link.dataset.openName || undefined, save: false }
}

/** The name Nizmo sent the file under (Content-Disposition), or null. */
export function sentName(disposition: string | null): string | null {
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? "")?.[1]
    if (encoded) {
        try {
            return decodeURIComponent(encoded.trim())
        } catch {
            // Not written as it should be: the plain one, if there is one.
        }
    }
    return /filename="?([^";]+)"?/i.exec(disposition ?? "")?.[1]?.trim() || null
}

/** Android's own limit is 255 bytes, and Arabic letters take two each; its Save screen may add " (1)". */
const NAME_BYTES = 200

/** A name a phone can keep a file under: no slashes or other marks file names can't have, not hidden, not too long, its extension kept. */
export function phoneFileName(name: string): string {
    // Half of a character, which can't be written to disk. Older phones have no toWellFormed.
    const whole = [...name].filter(ch => !/^[\ud800-\udfff]$/.test(ch)).join("")
    // eslint-disable-next-line no-control-regex -- the control characters are what's taken out
    const clean = whole.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, "-").trim().replace(/^\.+/, "")
    const [, base, ext] = /^(.*?)(\.[A-Za-z0-9]{1,10})?$/.exec(clean) ?? [null, clean, ""]
    const bytes = (text: string) => new TextEncoder().encode(text).length
    let short = [...base]
    while (bytes(short.join("")) > NAME_BYTES) short = short.slice(0, -1)
    return (short.join("").trim() || "Nizmo") + (ext ?? "")
}

/** The file's bytes in base64, as the app's bridge carries them. */
function base64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).replace(/^[^,]*,/, ""))
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(blob)
    })
}

type Get = (url: string) => Promise<Response>

/**
 * The file itself, its type, and its name on the phone. Throws when it
 * couldn't be had: a refusal, no connection, or a page in place of a file,
 * as an ended session may send.
 */
async function bring(file: AppFile, get: Get): Promise<{ blob: Blob; type: string; name: string }> {
    let blob: Blob, sent: string | null = null
    if (typeof file.from === "string") {
        const res = await get(file.from)
        if (!res.ok) throw new Error(`The file wasn't sent (${res.status}).`)
        blob = await res.blob()
        sent = sentName(res.headers.get("Content-Disposition"))
    } else blob = file.from
    const type = blob.type.split(";")[0].trim().toLowerCase()
    if (typeof file.from === "string" && (type === "text/html" || type === "application/json")) throw new Error("That isn't a file.")

    const last = typeof file.from === "string" ? new URL(file.from).pathname.split("/").pop() : undefined
    let name = phoneFileName(file.name ?? sent ?? last ?? "")
    // What opens it on the phone goes by its extension.
    if (type === "application/pdf" && !/\.pdf$/i.test(name)) name += ".pdf"
    return { blob, type, name }
}

/** Gets the file and hands it to the app, saying how it ended. Throws when it couldn't be had. */
export async function handOver(plugin: FilesPlugin, file: AppFile, { get = fetch, encode = base64 }: {
    get?: Get; encode?: (blob: Blob) => Promise<string>
} = {}): Promise<"opened" | "saved" | "closed" | "no-viewer"> {
    const { blob, type, name } = await bring(file, get)
    const data = await encode(blob)
    if (type === "application/pdf" && !file.save) {
        try {
            await plugin.open({ name, data })
            return "opened"
        } catch (e) {
            if ((e as { code?: unknown } | null)?.code === "NO_VIEWER") return "no-viewer"
            throw e
        }
    }
    const { saved } = await plugin.save({ name, type: type || "application/octet-stream", data })
    return saved ? "saved" : "closed"
}

/** The phone's share sheet, as the browser gives it. */
export type ShareSheet = Pick<Navigator, "share" | "canShare">

/** The share sheet, on an iPhone's or an iPad's home screen alone; null anywhere else, and on one too old to share a file. */
export function homeShareSheet(): ShareSheet | null {
    if (typeof window === "undefined" || inNativeApp() || !onAppleHomeScreen()) return null
    if (typeof navigator.share !== "function" || typeof navigator.canShare !== "function") return null
    return navigator.canShare({ files: [new File(["%PDF-"], "a.pdf", { type: "application/pdf" })] }) ? navigator : null
}

/** The file as the share sheet takes it. Throws when it couldn't be had, as handOver does. */
export async function fileToShare(file: AppFile, get: Get = fetch): Promise<File> {
    const { blob, type, name } = await bring(file, get)
    return new File([blob], name, { type: type || "application/octet-stream" })
}

/**
 * Opens the share sheet with the file, saying how it ended. "press-again"
 * when the press was too long ago: a browser opens it only within seconds of
 * one, which a slow connection can use up while the file comes. Nothing may
 * be awaited between that second press and this.
 */
export async function shareFile(sheet: ShareSheet, file: File): Promise<"shared" | "closed" | "press-again"> {
    try {
        await sheet.share({ files: [file] })
        return "shared"
    } catch (e) {
        const why = (e as { name?: unknown } | null)?.name
        if (why === "AbortError") return "closed"
        if (why === "NotAllowedError") return "press-again"
        throw e
    }
}

/** How long a file that came too late for its press waits for the next one. */
const WAITS_MS = 60_000

let waiting: { key: string | undefined; file: File; until: number } | null = null

/** What says it's the same file pressed again: where it comes from, or what the page made it from. */
const keyOf = (file: AppFile) => (typeof file.from === "string" ? file.from : file.of)

/** Keeps a file that came too late for its press ("press-again"), for the next press on it. */
export function keepWaiting(file: AppFile, ready: File): void {
    waiting = { key: keyOf(file), file: ready, until: Date.now() + WAITS_MS }
}

/** The file that waits, where it's this one, or null. It's given once: after that it's had again. */
export function takeWaiting(file: AppFile): File | null {
    const kept = waiting
    waiting = null
    return kept && kept.key !== undefined && kept.key === keyOf(file) && Date.now() < kept.until ? kept.file : null
}

/**
 * Opens the file the page made from this, if it came too late for its press
 * and waits. Asked first thing in the press, before the page makes it again,
 * which would be too late again.
 */
export function openWaiting(of: string): boolean {
    if (waiting?.key !== of || Date.now() >= waiting.until) return false
    return giveToApp({ from: waiting.file, name: waiting.file.name, of, save: true })
}

/** What components/AppFiles.tsx listens for, beside presses on links. */
export const APP_FILE_EVENT = "nizmo:app-file"

/** Inside the app, and on an iPhone's home screen, hands over a file no pressed link gives; false in a browser, which does it its own way. */
export function giveToApp(file: AppFile): boolean {
    if (!filesPlugin() && !homeShareSheet()) return false
    window.dispatchEvent(new CustomEvent<AppFile>(APP_FILE_EVENT, { detail: file }))
    return true
}

/** Saves what the page made, such as an Excel sheet, under this name. Its press asks openWaiting(of) first. */
export function saveBlob(blob: Blob, name: string, of: string): void {
    if (giveToApp({ from: blob, name, of, save: true })) return
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = name
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
}

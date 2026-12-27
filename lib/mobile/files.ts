/**
 * Files inside the Nizmo app (LATER_CHANGES_PLAN.md §7.77). The app's web
 * view neither shows a PDF nor downloads a file, so there the page fetches
 * the file itself, from Nizmo's own address and with the person's session as
 * for anything else on it, and hands it to the app's own plugin, NizmoFiles
 * (mobile/): a PDF opens on the phone, and any other file, or a PDF by
 * Download, is saved where the person says. In a browser, and in a build of
 * the app from before the plugin, there's none, and every link works as it did.
 */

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

/** A file to hand to the app: where Nizmo sends it from, or what the page made itself, such as an Excel sheet. */
export type AppFile = { from: string | Blob; name?: string; save: boolean }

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

/**
 * Gets the file and hands it to the app, saying how it ended. Throws when it
 * couldn't be had: a refusal, no connection, or a page in place of a file,
 * as an ended session may send.
 */
export async function handOver(plugin: FilesPlugin, file: AppFile, { get = fetch, encode = base64 }: {
    get?: (url: string) => Promise<Response>; encode?: (blob: Blob) => Promise<string>
} = {}): Promise<"opened" | "saved" | "closed" | "no-viewer"> {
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
    const pdf = type === "application/pdf"
    let name = phoneFileName(file.name ?? sent ?? last ?? "")
    // What opens it on the phone goes by its extension.
    if (pdf && !/\.pdf$/i.test(name)) name += ".pdf"
    const data = await encode(blob)
    if (pdf && !file.save) {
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

/** What components/AppFiles.tsx listens for, beside presses on links. */
export const APP_FILE_EVENT = "nizmo:app-file"

/** Inside the app, hands it a file no pressed link gives; false in a browser, which does it its own way. */
export function giveToApp(file: AppFile): boolean {
    if (!filesPlugin()) return false
    window.dispatchEvent(new CustomEvent<AppFile>(APP_FILE_EVENT, { detail: file }))
    return true
}

/** Saves what the page made, such as an Excel sheet, under this name. */
export function saveBlob(blob: Blob, name: string): void {
    if (giveToApp({ from: blob, name, save: true })) return
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = name
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
}

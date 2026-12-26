import { afterEach, describe, it, expect, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { cameraPhoto } from "./camera-photo"
import { drawnSize, fileToSend, moves, pickMaxBytes, pickMaxText, smallerFile, worthIt } from "./smaller-file"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/** Photos made smaller before they're uploaded, and the camera button (LATER_CHANGES_PLAN.md §7.77, PR 3). */

const KB = 1024, MB = 1024 * KB
const file = (name: string, size: number) => new File([new Uint8Array(size)], name)

/** A browser that draws a photo of this size, and saves it in this many bytes. */
function browser({ width = 4032, height = 3024, bytes = 400 * KB, through = false }: { width?: number; height?: number; bytes?: number; through?: boolean } = {}) {
    const drawn: { width: number; height: number }[] = []
    vi.stubGlobal("createImageBitmap", async () => ({ width, height, close: () => {} }))
    vi.stubGlobal("document", {
        createElement: () => {
            const canvas = {
                width: 0, height: 0,
                getContext: () => ({
                    fillRect: () => {}, drawImage: () => {},
                    getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, through ? 0 : 255]) }),
                }),
                toBlob: (done: (blob: Blob) => void, type: string, quality: number) => {
                    drawn.push({ width: canvas.width, height: canvas.height })
                    expect([type, quality]).toEqual(["image/jpeg", 0.8])
                    done(new Blob([new Uint8Array(bytes)], { type }))
                },
            }
            return canvas
        },
    })
    return drawn
}
afterEach(() => { vi.unstubAllGlobals() })

describe("a photo to upload", () => {
    it("is drawn with its longer side at 2400, as a JPEG under its own name", async () => {
        const drawn = browser()
        const sent = await smallerFile(file("فاتورة المورد.PNG", 3 * MB))
        expect(drawn).toEqual([{ width: 2400, height: 1800 }])
        expect([sent.name, sent.type, sent.size]).toEqual(["فاتورة المورد.jpg", "image/jpeg", 400 * KB])
    })

    it("is made once, however often it's asked for", async () => {
        const drawn = browser()
        const picked = file("a.jpg", 3 * MB)
        expect(await smallerFile(picked)).toBe(await smallerFile(picked))
        expect(drawn).toHaveLength(1)
    })

    it("is a person's own at 800", async () => {
        const drawn = browser()
        await smallerFile(file("me.jpg", 3 * MB), 800)
        expect(drawn).toEqual([{ width: 800, height: 600 }])
    })

    it("goes as it is where that saves little, or it's small, see-through or another kind", async () => {
        browser({ bytes: 950 * KB })
        const near = file("a.jpg", 1000 * KB)
        expect(await smallerFile(near)).toBe(near)
        browser({ bytes: 10 })
        for (const same of [file("a.jpg", 200 * KB), file("a.gif", 2 * MB), file("a.pdf", 2 * MB), file("a.docx", 2 * MB)]) expect(await smallerFile(same), same.name).toBe(same)
        browser({ through: true })
        const stamp = file("stamp.png", 2 * MB)
        expect(await smallerFile(stamp)).toBe(stamp)
    })

    it("goes as it is where the browser can't read it, and the next is still made smaller", async () => {
        vi.stubGlobal("createImageBitmap", async () => { throw new Error("unreadable") })
        const broken = file("broken.jpg", 2 * MB)
        expect(await smallerFile(broken)).toBe(broken)
        browser()
        expect((await smallerFile(file("next.jpg", 2 * MB))).size).toBe(400 * KB)
    })
})

describe("one that still can't go", () => {
    const words = (key: string) => (en as Record<string, string>)[key]
    const arabic = (key: string) => (ar as Record<string, string>)[key]

    it("is refused in words where it couldn't be made smaller", async () => {
        vi.stubGlobal("createImageBitmap", async () => { throw new Error("unreadable") })
        await expect(fileToSend(file("gate.jpg", 6 * MB), words, "en")).rejects.toThrow("gate couldn't be made smaller, and it's larger than 4 MB. Choose a smaller photo.")
        // Small enough as it is, it goes.
        const small = file("gate.jpg", 2 * MB)
        expect(await fileToSend(small, words, "en")).toBe(small)
    })

    it("is refused by its kind's own limit where it was never to be made smaller", async () => {
        await expect(fileToSend(file("scan.pdf", 6 * MB), words, "en")).rejects.toThrow("scan is larger than 4 MB.")
        await expect(fileToSend(file("gate.jpg", 16 * MB), arabic, "ar")).rejects.toThrow("حجم gate أكبر من ١٥ ميجابايت.")
    })
})

describe("what decides it", () => {
    it("never draws a photo larger than it was", () => {
        expect(drawnSize(1200, 900, 2400)).toEqual({ width: 1200, height: 900 })
        expect(drawnSize(3024, 4032, 2400)).toEqual({ width: 1800, height: 2400 })
        expect(drawnSize(10_000, 1, 2400)).toEqual({ width: 2400, height: 1 })
    })

    it("a tenth smaller is worth it, and any smaller where it's too large to send", () => {
        expect(worthIt(1000, 900)).toBe(true)
        expect(worthIt(1000, 901)).toBe(false)
        expect(worthIt(5 * MB, 5 * MB - 1)).toBe(true)
    })

    it("a moving WebP or PNG is told by what it says before its first picture", async () => {
        const bytes = (text: string) => new Uint8Array([...text].map(c => c.charCodeAt(0)))
        const webp = (flags: number) => new Blob([bytes("RIFF\0\0\0\0WEBPVP8X\0\0\0\0"), new Uint8Array([flags])])
        expect(await moves(webp(0x02))).toBe(true)
        expect(await moves(webp(0x10))).toBe(false)
        const part = (kind: string, length: number) => {
            const whole = new Uint8Array(12 + length)
            new DataView(whole.buffer).setUint32(0, length)
            whole.set(bytes(kind), 4)
            return whole
        }
        const png = (...parts: Uint8Array<ArrayBuffer>[]) => new Blob([bytes("\x89PNG\r\n\x1a\n"), part("IHDR", 13), ...parts])
        expect(await moves(png(part("acTL", 8), part("IDAT", 100)))).toBe(true)
        // However much is written before it (Codex on PR 620).
        expect(await moves(png(part("iCCP", 9000), part("acTL", 8), part("IDAT", 100)))).toBe(true)
        // Not one said inside another part, or after the picture.
        expect(await moves(png(part("IDAT", 100), part("acTL", 8)))).toBe(false)
        expect(await moves(png(part("tEXt", 50)))).toBe(false)
        expect(await moves(new Blob([bytes("not one")]))).toBe(false)
    })

    it("a photo can be picked up to 15 MB, and anything else up to what the route takes", () => {
        expect(readFileSync("app/api/upload/route.ts", "utf8")).toContain("const MAX_SIZE = 4 * 1024 * 1024")
        for (const name of ["a.jpg", "a.PNG", "a.webp"]) expect(pickMaxBytes({ name }), name).toBe(15 * MB)
        for (const name of ["a.gif", "a.pdf", "a.xlsx"]) expect(pickMaxBytes({ name }), name).toBe(4 * MB)
        expect([pickMaxText({ name: "a.jpg" }, "en"), pickMaxText({ name: "a.pdf" }, "ar")]).toEqual(["15", "٤"])
    })
})

describe("every place that uploads", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? files(join(dir, d.name)) : /\.tsx?$/.test(d.name) && !/\.test\.ts$/.test(d.name) ? [join(dir, d.name)] : [])

    it("sends a photo made smaller", () => {
        const places = [...files("app"), ...files("components"), ...files("lib")].filter(f => /fetch\('\/api\/upload'/.test(readFileSync(f, "utf8")))
        expect(places).toHaveLength(8)
        for (const place of places) {
            const src = readFileSync(place, "utf8")
            const sent = src.match(/\.append\('file', .*/g) ?? []
            expect(sent.length, place).toBeGreaterThan(0)
            for (const line of sent) expect(line, place).toMatch(/\.append\('file', (?:await (?:smallerFile|fileToSend)\(.+\)|sent)\)$/)
            if (sent.some(line => line.endsWith("'file', sent)"))) expect(src, place).toMatch(/const sent = await \(?(?:smallerFile|fileToSend|isEmergency \? smallerFile\(file\) : fileToSend)\(/)
            // One still too large to go is said in words: here, or by the page that calls lib/profile-photo.ts.
            const says = place.endsWith("profile-photo.ts") ? readFileSync("components/profile/ProfilePhoto.tsx", "utf8") : src
            expect(says, place).toMatch(/(?:fileToSend|sendProblem)\(/)
        }
    })
})

describe("what's started as it's picked", () => {
    it("is only what the form took, where it may refuse some (Codex on PR 620)", () => {
        const picker = readFileSync("components/ui/Files.tsx", "utf8")
        expect(picker).toContain("const took = onFiles(files)")
        for (const [form, took] of [["components/records/RecordForm.tsx", "return ok"], ["components/records/RenewalDocument.tsx", "return ok"], ["app/(dashboard)/dashboard/obligations/[id]/client.tsx", "return fits"], ["app/(dashboard)/dashboard/tasks/[id]/client.tsx", "return validFiles"]]) expect(readFileSync(form, "utf8"), form).toContain(took)
    })
})

describe("a photo just taken", () => {
    it("is named by when it was, in the page's language, with a name any device takes", () => {
        const now = new Date(2026, 11, 24, 9, 5, 7)
        const taken = new File([new Uint8Array(3)], "image.jpg", { type: "image/jpeg" })
        expect(cameraPhoto(taken, en.file_taken_name, now).name).toBe("Photo 2026-12-24 09.05.07.jpg")
        expect(cameraPhoto(taken, ar.file_taken_name, now).name).toBe("صورة 2026-12-24 09.05.07.jpg")
        expect(cameraPhoto(new File([], "17665", { type: "image/jpeg" }), en.file_taken_name, now).name).toBe("Photo 2026-12-24 09.05.07.jpg")
    })

    it("the check-in app on Android may ask for the camera, and iOS says what it's for", () => {
        expect(readFileSync("mobile/android/app/src/main/AndroidManifest.xml", "utf8")).toMatch(/<queries>\s*<intent>\s*<action android:name="android\.media\.action\.IMAGE_CAPTURE" \/>/)
        expect(readFileSync("mobile/ios/App/App/Info.plist", "utf8")).toContain("when you take a photo to attach")
    })
})

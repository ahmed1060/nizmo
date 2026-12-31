import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { NIZMO_MANIFEST } from "@/lib/app-manifest"

/** A PNG's size, and whether it can be see-through, from its header. */
function png(file: string) {
    const bytes = readFileSync(join(process.cwd(), file))
    expect(bytes.toString("latin1", 1, 4)).toBe("PNG")
    return { size: `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, alpha: [4, 6].includes(bytes[25]) }
}

describe("Nizmo on a phone's home screen", () => {
    const { icons = [], ...rest } = NIZMO_MANIFEST

    it("has its name under the icon and opens full screen, at the page that sends each person on", () => {
        expect(rest).toMatchObject({ name: "Nizmo", short_name: "Nizmo", start_url: "/", scope: "/", display: "standalone" })
        expect(readFileSync(join(process.cwd(), "app/layout.tsx"), "utf8")).toContain("appleWebApp: { title: 'Nizmo' }")
    })

    it("names only icons that are there, at the size it says", () => {
        for (const icon of icons) expect(png(`public${icon.src}`).size).toBe(icon.sizes)
    })

    it("gives Android both sizes it asks for, as they are and to cut to its own shape", () => {
        for (const purpose of ["any", "maskable"]) {
            expect(icons.filter((i) => i.purpose === purpose).map((i) => i.sizes)).toEqual(["192x192", "512x512"])
        }
    })

    it("leaves nothing see-through where a phone would fill it in itself", () => {
        expect(png("app/apple-icon.png")).toEqual({ size: "180x180", alpha: false })
        for (const icon of icons.filter((i) => i.purpose === "maskable")) expect(png(`public${icon.src}`).alpha).toBe(false)
    })
})

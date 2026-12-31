import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { fileHref, logoPathOf, portalLogoHref, storedPath, storedUrl } from "./stored-files"

/** Where a page opens an uploaded file (LATER_CHANGES_PLAN.md §7.77): Nizmo's own address, never the storage's. */

const STORED = "https://abc.supabase.co/storage/v1/object/public/app-assets/"

describe("where a page opens a file", () => {
    it("a stored file's is Nizmo's own", () => {
        expect(fileHref(`${STORED}c1/misc/1-a.pdf`)).toBe("/api/files/c1/misc/1-a.pdf")
        // What a path spells stays as it was.
        expect(fileHref(`${STORED}c1/misc/1-a%20b.pdf`)).toBe("/api/files/c1/misc/1-a%20b.pdf")
    })

    it("any other address is left as it is, and none is none", () => {
        for (const url of ["/api/portal/documents/r1/0", "https://files.test/gate.jpg", `http://abc.supabase.co/storage/v1/object/public/app-assets/c1/misc/a.pdf`]) expect(fileHref(url)).toBe(url)
        for (const none of [null, undefined, ""]) expect(fileHref(none)).toBeUndefined()
    })

    it("the client's area shows a logo from its own address, and nothing but a stored logo", () => {
        expect(portalLogoHref(`${STORED}c1/logos/1-a.png`)).toBe("/api/portal/logo/1-a.png")
        for (const url of [null, undefined, "", `${STORED}c1/records/1-a.pdf`, `${STORED}c1/logos/x/1-a.png`, "https://files.test/logo.png"]) {
            expect(portalLogoHref(url)).toBeNull()
            expect(logoPathOf(url)).toBeNull()
        }
        expect(logoPathOf(`${STORED}c1/logos/1-a.png`)).toBe("c1/logos/1-a.png")
    })
})

describe("the file an address asks for", () => {
    it("an owner, a folder and a name, and its stored address", () => {
        expect(storedPath(["c1", "misc", "1-a.pdf"])).toEqual({ owner: "c1", folder: "misc", name: "1-a.pdf", path: "c1/misc/1-a.pdf" })
        expect(storedUrl("c1/misc/1-a.pdf", "https://abc.supabase.co")).toBe(`${STORED}c1/misc/1-a.pdf`)
        expect(storedUrl("c1/misc/1-a.pdf", "https://abc.supabase.co/")).toBe(`${STORED}c1/misc/1-a.pdf`)
        for (const unknown of [undefined, "", "not an address"]) expect(storedUrl("c1/misc/1-a.pdf", unknown)).toBeNull()
    })

    it("nothing else: too few or many parts, or a part that climbs or hides another", () => {
        for (const parts of [undefined, [], ["c1"], ["c1", "misc"], ["c1", "misc", "x", "a.pdf"], ["c1", "misc", ".."], ["..", "misc", "a.pdf"], ["c1", "misc", "a/b.pdf"], ["c1", "misc", "a%2Fb.pdf"], ["c1", "misc", ""], ["c1", "misc", ".hidden"]]) {
            expect(storedPath(parts), JSON.stringify(parts)).toBeNull()
        }
    })
})

describe("no screen opens the storage's own address", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? files(join(dir, d.name)) : d.name.endsWith(".tsx") ? [join(dir, d.name)] : [])
    // A link, an image or a tab given a saved file's address as it's stored. FileChip and
    // the avatars take it as it is, and open it through fileHref themselves.
    const RAW = /<(?:a|img|iframe|Image|ButtonLink|ButtonExternal)\b[^>]*\b(?:href|src)=\{[^}]*(?:receiptUrl|photoUrl|logoUrl|avatar|receipt\.url|att\.url|f\.url)\b[^}]*\}/g

    it("each is given fileHref's", () => {
        const all = [...files("app"), ...files("components")]
        expect(all.length).toBeGreaterThan(200)
        const raw = all.flatMap(f => (readFileSync(f, "utf8").match(RAW) ?? []).filter(tag => !tag.includes("fileHref(")).map(tag => `${f}: ${tag}`))
        expect(raw).toEqual([])
    })

    it("nor one opened in a tab, nor any through next/image, which asks with no session", () => {
        for (const f of [...files("app"), ...files("components")]) {
            const src = readFileSync(f, "utf8")
            expect(src, f).not.toMatch(/window\.open\((?:receipt|[\w.]*[uU]rl)\b/)
            expect(src, f).not.toMatch(/from ['"]next\/image['"]/)
        }
    })

    it("the shared parts do it for every place that uses them", () => {
        expect(readFileSync("components/ui/FileWindow.tsx", "utf8").match(/= fileHref\((?:href|url)\)/g)?.length).toBe(2)
        expect(readFileSync("components/ui/Files.tsx", "utf8")).toContain("<FileLink href={href}")
        expect(readFileSync("components/ui/Avatar.tsx", "utf8").match(/src=\{fileHref\(/g)?.length).toBe(3)
        expect(readFileSync("components/ui/Document.tsx", "utf8")).toContain("src={fileHref(company.logoUrl)}")
    })
})

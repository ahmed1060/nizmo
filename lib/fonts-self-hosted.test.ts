import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

/**
 * The typefaces are self-hosted (Lighthouse: "eliminate render-blocking
 * resources", about 0.8 s on a phone, on every page). First, globals.css
 * @imported them from fonts.googleapis.com: a stylesheet that held back the
 * first paint until it had loaded, and only then asked for the fonts. Then
 * next/font/google downloaded them on every build, and a build failed when
 * Google didn't answer. Now their files are in the repository.
 */
describe("fonts", () => {
    const css = readFileSync("app/globals.css", "utf8")
    const layout = readFileSync("app/layout.tsx", "utf8")
    // Defined once, in a font definitions file, for the root layout and for the
    // screen when the app itself broke, which draws its own page (PR 219).
    const fonts = readFileSync("app/fonts.ts", "utf8")
    const faces = readFileSync("app/typefaces/typefaces.css", "utf8")
    const rules = [...faces.matchAll(/@font-face \{([^}]*)\}/g)].map(m => m[1])
    /** The files a typeface's rules name, in their order. */
    const files = (family: string) => rules
        .filter(rule => rule.includes(`font-family: '${family}';`))
        .map(rule => /url\('\.\/([^']+)'\)/.exec(rule)?.[1])

    it("are not fetched from Google at page load", () => {
        for (const source of [css, layout, fonts, faces]) {
            expect(source).not.toContain("fonts.googleapis.com")
            expect(source).not.toMatch(/url\(['"]?https?:/)
        }
    })

    it("are not fetched from Google by a build either", () => {
        const sources = (dir: string): string[] => readdirSync(dir).flatMap(entry => {
            const path = join(dir, entry)
            if (statSync(path).isDirectory()) return sources(path)
            return /\.(tsx?|mjs)$/.test(entry) ? [path] : []
        })
        const importing = [...sources("app"), ...sources("components"), ...sources("lib")]
            .filter(path => /from ['"]next\/font\/google['"]/.test(readFileSync(path, "utf8")))
        expect(importing).toEqual([])
    })

    it("are in the repository, each with its licence", () => {
        const named = [
            ...[...fonts.matchAll(/src: '\.\/typefaces\/([^']+)'/g)].map(m => m[1]),
            ...[...faces.matchAll(/url\('\.\/([^']+)'\)/g)].map(m => m[1]),
        ]
        const kept = ["inter", "noto-sans-arabic", "outfit"].flatMap(dir => {
            expect(readFileSync(`app/typefaces/${dir}/OFL.txt`, "utf8")).toContain("SIL Open Font License, Version 1.1")
            return readdirSync(`app/typefaces/${dir}`).filter(file => file !== "OFL.txt").map(file => `${dir}/${file}`)
        })
        // Every file there is used once, and each is a font.
        expect(named.sort()).toEqual(kept.sort())
        for (const file of named) {
            expect(readFileSync(`app/typefaces/${file}`).subarray(0, 4).toString("latin1")).toBe("wOF2")
        }
    })

    it("come from next/font, as CSS variables on <html>", () => {
        expect(fonts).toContain("import localFont from 'next/font/local'")
        expect(fonts).toContain("import './typefaces/typefaces.css'")
        expect(fonts).toMatch(/variable: '--font-outfit'/)
        expect(fonts).toMatch(/variable: '--font-inter'/)
        expect(fonts).toContain("export const fontVariables = `${outfit.variable} ${inter.variable}`")
        expect(layout).toContain("import { fontVariables } from './fonts'")
        expect(layout).toContain("className={fontVariables}")
        expect(layout).not.toContain("next/font")
        expect(readFileSync("app/global-error.tsx", "utf8")).toContain("className={fontVariables}")
    })

    it("have their other scripts before the stand-in Arial, which would take their letters", () => {
        expect(fonts).toContain("fallback: ['Outfit Extended', 'Outfit Fallback']")
        expect(fonts).toContain("fallback: ['Inter Extended', 'Inter Fallback']")
        // Next's own stand-in would come first.
        expect(fonts.match(/adjustFontFallback: false/g)).toHaveLength(2)
        expect(files("Outfit Extended")).toEqual(["outfit/latin-ext.woff2"])
        // Google's order: where two ranges overlap, the later rule wins.
        expect(files("Inter Extended")).toEqual(["cyrillic-ext", "cyrillic", "greek-ext", "greek", "vietnamese", "latin-ext"].map(script => `inter/${script}.woff2`))
        expect(files("Noto Sans Arabic")).toEqual(["arabic", "math", "symbols", "latin-ext", "latin"].map(script => `noto-sans-arabic/${script}.woff2`))
        for (const family of ["Outfit", "Inter", "Noto Sans Arabic"]) {
            expect(rules.filter(rule => rule.includes(`font-family: '${family} Fallback';`) && rule.includes("src: local('Arial');"))).toHaveLength(1)
        }
    })

    it("each file is asked for only when a page has a character of its script", () => {
        const fetched = rules.filter(rule => rule.includes("url("))
        expect(fetched).toHaveLength(12)
        for (const rule of fetched) {
            expect(rule).toMatch(/unicode-range: U\+/)
            expect(rule).toContain("font-display: swap;")
        }
        expect(fonts.match(/prop: 'unicode-range'/g)).toHaveLength(2)
    })

    it("the Arabic one isn't preloaded, as only the building blocks use it so far", () => {
        // Preloaded, every English page would fetch it for nothing. next/font
        // preloads what it defines, so it isn't defined there.
        expect(fonts).not.toContain("noto-sans-arabic/")
        expect(css).toContain("--font-noto-arabic: 'Noto Sans Arabic', 'Noto Sans Arabic Fallback';")
        expect(css).toContain("--font-ui: var(--font-inter), var(--font-noto-arabic), system-ui, sans-serif;")
    })

    it("are used through those variables", () => {
        expect(css).toContain("font-family: var(--font-outfit), var(--font-inter), sans-serif;")
        expect(readFileSync("components/DashboardShell.tsx", "utf8")).not.toContain("'Inter', sans-serif")
    })
})

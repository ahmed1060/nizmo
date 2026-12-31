import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import sharp from "sharp"
import { APP_ICON_LETTERS, APP_ICON_SHAPES, appIconHref, appIconOf, readAppIcon, type AppIcon, type AppIconShape } from "./app-icon"
import { brandTokens } from "./brand-colour"

/**
 * What the site is installed as from its browser (THIRD_CHANGES_PLAN.md §1.4):
 * the company's name and icon for its people and its clients, Nizmo's for the
 * Super Admin, and nothing to install before sign-in.
 */

vi.stubEnv("NEXTAUTH_SECRET", "a-secret-for-these-tests")

type Company = { name: string; nameAr: string | null; logoUrl: string | null; brandColour: string | null }
const state = { user: null as Record<string, unknown> | null, company: null as Company | null, file: null as Buffer | null, failures: [] as unknown[] }
vi.mock("next-auth", () => ({ getServerSession: async () => state.user && { user: state.user } }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: { company: { findUnique: async () => state.company } } }))
vi.mock("@/lib/services/system-settings.service", () => ({ pageSystemSettings: async () => ({ brandColour: "#2563eb" }) }))
vi.mock("@sentry/nextjs", () => ({ captureException: (error: unknown) => { state.failures.push(error) } }))
vi.mock("@/lib/storage", () => ({
    supabase: { storage: { from: () => ({ download: async () => state.file ? { data: new Blob([new Uint8Array(state.file)]), error: null } : { data: null, error: new Error("none") } }) } },
}))

const LOGO = "https://files.test/storage/v1/object/public/app-assets/co-1/logos/1-a.png"
const BRAND = "#0d9488"
const SHAPES = Object.keys(APP_ICON_SHAPES) as AppIconShape[]

beforeEach(() => {
    Object.assign(state, { user: null, file: null, failures: [], company: { name: "Nile Works", nameAr: "أعمال النيل", logoUrl: LOGO, brandColour: BRAND } })
})

const manifest = async (locale = "en") => {
    const { GET } = await import("@/app/manifest.webmanifest/route")
    const res = await GET(new Request("https://nizmo.test/manifest.webmanifest", { headers: { cookie: `NEXT_LOCALE=${locale}` } }))
    return { res, body: res.status === 200 ? await res.json() : null }
}
const iconAt = async (address: string) => {
    const [shape, drawing] = address.split("/").slice(-2)
    const { GET } = await import("@/app/api/app-icon/[shape]/[drawing]/route")
    return GET(new Request(`https://nizmo.test${address}`), { params: Promise.resolve({ shape, drawing }) })
}
const drawnFrom = (address: string) => readAppIcon(address.split("/").pop()!)

describe("the manifest", () => {
    it("carries the company's name, in the page's language, and its logo, for its people and its clients", async () => {
        for (const role of ["ADMIN", "EMPLOYEE", "CLIENT_ACCOUNT"]) {
            state.user = { id: "u1", role, companyId: "co-1" }
            const { res, body } = await manifest()
            expect(res.headers.get("Content-Type")).toBe("application/manifest+json")
            // Each person's own: kept by nothing in between.
            expect(res.headers.get("Cache-Control")).toBe("private, no-store")
            expect(body).toMatchObject({ name: "Nile Works", short_name: "Nile Works" })
            for (const icon of body.icons) expect(drawnFrom(icon.src)).toEqual({ logo: "co-1/logos/1-a.png" })
            expect((await manifest("ar")).body.name).toBe("أعمال النيل")
        }
    })

    it("has the first letter on the company's colour without a logo, or on the default without a colour", async () => {
        state.user = { id: "u1", role: "ADMIN", companyId: "co-1" }
        state.company!.logoUrl = null
        expect(drawnFrom((await manifest("ar")).body.icons[0].src)).toEqual({ letter: "أ", brand: BRAND })
        state.company!.brandColour = null
        expect(drawnFrom((await manifest()).body.icons[0].src)).toEqual({ letter: "N", brand: "#2563eb" })
    })

    it("is Nizmo's for the Super Admin, and nothing with nobody signed in", async () => {
        // Previewing a role, the session has that role and its company, and what's installed would keep them (review on PR 650).
        for (const user of [{ id: "s1", role: "SUPER_ADMIN", companyId: null }, { id: "s1", role: "ADMIN", companyId: "co-1", preview: { roleId: "r1", companyId: "co-1" } }]) {
            state.user = user
            const { body } = await manifest()
            expect(body.name).toBe("Nizmo")
            expect(body.icons[0].src).toBe("/icons/nizmo-192.png")
        }
        // One whose session the server ended has nobody in it.
        for (const user of [null, { role: "ADMIN", companyId: "co-1" }]) {
            state.user = user
            expect((await manifest()).res.status).toBe(404)
        }
    })

    it("stays the same installed site whoever's it is, so nothing installed already is left behind", async () => {
        const same = ({ id, start_url, scope, display }: Record<string, unknown>) => ({ id, start_url, scope, display })
        state.user = { id: "u1", role: "ADMIN", companyId: "co-1" }
        const company = (await manifest()).body
        state.user = { id: "s1", role: "SUPER_ADMIN" }
        const nizmo = (await manifest()).body
        expect(same(company)).toEqual(same(nizmo))
        expect(same(company)).toEqual({ id: "/", start_url: "/", scope: "/", display: "standalone" })
        const asked = (icons: { sizes: string; purpose: string; type: string }[]) => icons.map(({ sizes, purpose, type }) => ({ sizes, purpose, type }))
        expect(asked(company.icons)).toEqual(asked(nizmo.icons))
    })

    it("is linked by the pages of someone signed in alone, and asked for with their session", () => {
        expect(readFileSync("components/ManifestLink.tsx", "utf8")).toContain('<link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />')
        for (const layout of ["app/(dashboard)/layout.tsx", "app/(portal)/layout.tsx"]) expect(readFileSync(layout, "utf8"), layout).toContain("<ManifestLink />")
        for (const page of ["app/layout.tsx", "app/(auth)/layout.tsx", "app/(legal)/layout.tsx"]) expect(readFileSync(page, "utf8"), page).not.toMatch(/<ManifestLink|manifest:/)
    })
})

describe("what an icon is drawn from", () => {
    it("is its logo, or a letter there's an outline of, without its accent, or nothing", () => {
        const letterOf = (name: string) => appIconOf({ name, logoPath: null, brand: BRAND })
        expect(appIconOf({ name: "Nile", logoPath: "co-1/logos/a.png", brand: BRAND })).toEqual({ logo: "co-1/logos/a.png" })
        expect(letterOf("delta")).toEqual({ letter: "D", brand: BRAND })
        expect(letterOf("Éclair")).toEqual({ letter: "E", brand: BRAND })
        expect(letterOf("漢字")).toBeNull()
        for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ابتثجحخدذرزسشصضطظعغفقكلمنهويأإآ٠٩") expect(APP_ICON_LETTERS[letter], letter).toHaveLength(3)
    })

    it("can't be made up or changed", async () => {
        const address = appIconHref("any-192", { logo: "co-1/logos/a.png" })
        expect(drawnFrom(address)).toEqual({ logo: "co-1/logos/a.png" })
        const signature = address.split(".").pop()
        const other = Buffer.from(JSON.stringify({ logo: "co-2/records/salary.png" })).toString("base64url")
        for (const wrong of [`${other}.${signature}`, other, `${other}.`, "", `${address.split("/").pop()}.x`]) expect(readAppIcon(wrong), wrong).toBeNull()
        expect((await iconAt(`/api/app-icon/any-192/${other}.${signature}`)).status).toBe(404)
        expect((await iconAt(address.replace("any-192", "any-9000"))).status).toBe(404)
        expect((await iconAt(address.replace("any-192", "toString"))).status).toBe(404)
    })
})

describe("the icon", () => {
    const picture = (width: number, height: number, format: "png" | "jpeg" | "webp") =>
        sharp({ create: { width, height, channels: 3, background: "#ff0000" } }).toFormat(format).toBuffer()
    const draw = async (icon: AppIcon, shape: AppIconShape) => {
        const res = await iconAt(appIconHref(shape, icon))
        expect(res.status, shape).toBe(200)
        expect(res.headers.get("Content-Type")).toBe("image/png")
        const png = Buffer.from(await res.arrayBuffer())
        const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
        const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)]
        return { meta: await sharp(png).metadata(), size: info.width, at }
    }
    const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
    const isRed = ([r, g, b]: number[]) => r > 200 && g < 60 && b < 60

    it("is a square at each size asked for, see-through only round its own corners", async () => {
        for (const icon of [{ letter: "N", brand: BRAND }, { logo: "co-1/logos/1-a.png" }] as AppIcon[]) {
            state.file = await picture(300, 80, "png")
            for (const shape of SHAPES) {
                const { meta, at } = await draw(icon, shape)
                const { size, purpose } = APP_ICON_SHAPES[shape]
                expect([meta.width, meta.height], shape).toEqual([size, size])
                expect(at(0, 0)[3], shape).toBe(purpose === "any" ? 0 : 255)
                if (purpose !== "any") expect(meta.hasAlpha, shape).toBe(false)
            }
        }
    })

    it("has a logo of each kind a company may upload, whole and in the middle of its plate", async () => {
        for (const [width, height, format] of [[300, 80, "png"], [80, 300, "webp"], [40, 40, "jpeg"]] as const) {
            state.file = await picture(width, height, format)
            for (const shape of SHAPES) {
                const { at, size } = await draw({ logo: "co-1/logos/1-a.png" }, shape)
                const label = `${format} ${shape}`
                expect(isRed(at(size / 2, size / 2)), label).toBe(true)
                expect(at(size / 2, 2).slice(0, 3), label).toEqual(rgb("#f4f6fa"))
                const reds: [number, number][] = []
                for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (isRed(at(x, y))) reds.push([x, y])
                const [xs, ys] = [reds.map(p => p[0]), reds.map(p => p[1])]
                const range = (ns: number[]) => ns.reduce((max, n) => Math.max(max, n), 0) - ns.reduce((min, n) => Math.min(min, n), size) + 1
                expect(range(xs) / range(ys) / (width / height), label).toBeGreaterThan(0.9)
                expect(range(xs) / range(ys) / (width / height), label).toBeLessThan(1.1)
                // The middle circle, 80% across, is what every launcher's own shape keeps.
                if (APP_ICON_SHAPES[shape].purpose === "maskable") expect(reds.every(([x, y]) => Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) <= size * 0.4), label).toBe(true)
            }
        }
    })

    it("has the letter on the company's colour", async () => {
        const { at, size } = await draw({ letter: "ا", brand: BRAND }, "apple-180")
        const colours = brandTokens(BRAND).light
        expect(at(2, 2).slice(0, 3)).toEqual(rgb(colours["--brand"]))
        expect(at(size / 2, size / 2).slice(0, 3)).toEqual(rgb(colours["--on-brand"]))
    })

    it("is Nizmo's where the logo is gone, isn't a picture, or can't be drawn", async () => {
        // A picture's first bytes, with nothing after them.
        const broken = (await picture(40, 40, "png")).subarray(0, 40)
        for (const file of [null, Buffer.from("<svg onload='x'/>"), broken]) {
            state.file = file
            const res = await iconAt(appIconHref("apple-180", { logo: "co-1/logos/1-a.png" }))
            expect(res.status).toBe(307)
            expect(res.headers.get("Location")).toBe("/apple-icon.png")
            expect(res.headers.get("Cache-Control")).toBe("private, no-store")
        }
        // Said to Sentry only when it's a failure.
        expect(state.failures).toHaveLength(1)
    })
})

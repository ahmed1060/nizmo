import { beforeEach, describe, expect, it, vi } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import type { Metadata } from "next"
import { brandTokens } from "./brand-colour"
import { keepTitle } from "./tab-title"
import { readAppIcon } from "./app-icon"
import { NIZMO_ICONS, companyIcons, logoOnPlate } from "./tab-icon"

/**
 * The browser's tab after sign-in (THIRD_CHANGES_PLAN.md §1.3): the page, the
 * company's name and its icon, for its people and its clients; Nizmo's for the
 * Super Admin and for whoever isn't signed in.
 */

vi.stubEnv("NEXTAUTH_SECRET", "a-secret-for-these-tests")

const state = {
    user: null as Record<string, unknown> | null,
    locale: "en",
    company: null as { name: string; nameAr: string | null; logoUrl: string | null; brandColour: string | null } | null,
    preview: null as Record<string, unknown> | null,
    file: null as Buffer | null,
}
vi.mock("next-auth", () => ({ getServerSession: async () => state.user && { user: state.user } }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("next/headers", () => ({
    cookies: async () => ({ get: (name: string) => name === "NEXT_LOCALE" ? { value: state.locale } : undefined }),
    headers: async () => new Headers(),
}))
vi.mock("@/lib/prisma", () => ({ prisma: { company: { findUnique: async () => state.company } } }))
vi.mock("@/lib/services/system-settings.service", () => ({ pageSystemSettings: async () => ({ brandColour: "#2563eb" }) }))
vi.mock("@/lib/services/client-portal-preview.service", () => ({ readClientPortalPreview: async () => state.preview }))
// Only what the layouts send for the tab is asked here, not what they draw.
vi.mock("@/components/DashboardShell", () => ({ default: () => null }))
vi.mock("@/components/LiveUpdates", () => ({ LiveUpdates: () => null }))
vi.mock("@/components/portal/PortalTopBar", () => ({ PortalTopBar: () => null }))
vi.mock("@/components/sign-in/EmployeeMobileStep", () => ({ EmployeeMobileStep: () => null }))
vi.mock("@/lib/storage", () => ({
    supabase: { storage: { from: () => ({ download: async () => state.file ? { data: new Blob([new Uint8Array(state.file)], { type: "image/png" }), error: null } : { data: null, error: new Error("none") } }) } },
}))

const LOGO = "https://files.test/storage/v1/object/public/app-assets/co-1/logos/1-a.png"
const ADMIN = { id: "u1", role: "ADMIN", companyId: "co-1", companyName: "Nile Works", companyNameAr: "أعمال النيل", logoUrl: LOGO }
const CLIENT = { id: "a1", role: "CLIENT_ACCOUNT", companyId: "co-1", clientId: "cl-1", name: "Maha Adel", clientName: "Nile Trading" }
const PNG = readFileSync("public/icons/nizmo-192.png")

const icons = (tab: Metadata) => tab.icons as ReturnType<typeof companyIcons>
const urls = (tab: Metadata) => (icons(tab).icon as { url: string }[]).map(i => i.url)
/** What the icon on an iPhone's home screen is drawn from. */
const onHomeScreen = (tab: Metadata) => readAppIcon((icons(tab).apple as { url: string }[])[0].url.split("/").pop()!)
const drawn = (tab: Metadata) => decodeURIComponent(urls(tab)[0].replace("data:image/svg+xml,", ""))

beforeEach(() => {
    Object.assign(state, {
        user: null, locale: "en", preview: null, file: null,
        company: { name: "Nile Works", nameAr: "أعمال النيل", logoUrl: LOGO, brandColour: "#0d9488" },
    })
})

describe("the tab the dashboard sends", () => {
    const tab = async () => (await import("@/app/(dashboard)/layout")).generateMetadata()

    it("is the company's name, in the page's language, with its logo", async () => {
        state.user = ADMIN
        expect(await tab()).toMatchObject({ title: "Nile Works" })
        expect(urls(await tab())).toEqual(["/api/files/co-1/logos/1-a.png", "/api/files/co-1/logos/1-a.png?tab-icon"])
        state.locale = "ar"
        expect(await tab()).toMatchObject({ title: "أعمال النيل" })
    })

    it("is the first letter on the company's colour without a logo, or on the default without a colour", async () => {
        state.user = { ...ADMIN, logoUrl: null }
        state.locale = "ar"
        expect(drawn(await tab())).toContain(">أ</text>")
        expect(drawn(await tab())).toContain(`fill="${brandTokens("#0d9488").light["--brand"]}"`)
        state.company!.brandColour = null
        expect(drawn(await tab())).toContain(`fill="${brandTokens("#2563eb").light["--brand"]}"`)
    })

    it("gives an iPhone's home screen the same name, and an icon of the same logo or letter", async () => {
        state.user = ADMIN
        expect(await tab()).toMatchObject({ appleWebApp: { title: "Nile Works" } })
        expect(onHomeScreen(await tab())).toEqual({ logo: "co-1/logos/1-a.png" })
        state.user = { ...ADMIN, logoUrl: null }
        state.locale = "ar"
        expect(await tab()).toMatchObject({ appleWebApp: { title: "أعمال النيل" } })
        expect(onHomeScreen(await tab())).toEqual({ letter: "أ", brand: "#0d9488" })
    })

    it("stays Nizmo's for the Super Admin, and with nobody signed in", async () => {
        // Previewing a role, the session has that role and its company (ROLES_PLAN.md §6.6).
        for (const user of [null, { id: "s1", role: "SUPER_ADMIN", companyId: null }, { ...ADMIN, id: "s1", preview: { roleId: "r1", companyId: "co-1" } }]) {
            state.user = user
            expect(await tab()).toEqual({})
        }
    })

    it("names each page with the company the side bar shows, and Nizmo for the Super Admin", () => {
        expect(readFileSync("components/DashboardShell.tsx", "utf8")).toContain("<PageTitle company={keepsNizmoName(user) ? null : displayName} />")
    })
})

describe("the tab of the page that asks for a mobile number", () => {
    it("is the company's already", async () => {
        state.user = ADMIN
        const page = await import("@/app/(auth)/add-mobile-number/page")
        const tab = await page.generateMetadata()
        expect(tab.title).toBe("Nile Works")
        expect(urls(tab)).toHaveLength(2)
    })
})

describe("the tab of the client's area", () => {
    const tab = async () => (await import("@/app/(portal)/layout")).generateMetadata()

    it("is the office's, with its logo from the area's own address", async () => {
        state.user = CLIENT
        expect(await tab()).toMatchObject({ title: "Nile Works" })
        expect(urls(await tab())).toEqual(["/api/portal/logo/1-a.png", "/api/portal/logo/1-a.png?tab-icon"])
        expect(onHomeScreen(await tab())).toEqual({ logo: "co-1/logos/1-a.png" })
    })

    it("is the office's in its people's preview of it, and Nizmo's in the Super Admin's", async () => {
        state.preview = { previewId: "p1", companyId: "co-1", clientId: "cl-1", clientName: "Nile Trading", clientNameAr: null, previewUntil: 1 }
        state.user = ADMIN
        expect(await tab()).toMatchObject({ title: "Nile Works" })
        for (const user of [{ id: "s1", role: "SUPER_ADMIN" }, { ...ADMIN, id: "s1", preview: { roleId: "r1", companyId: "co-1" } }]) {
            state.user = user
            expect(await tab()).toEqual({})
        }
    })
})

describe("the icons", () => {
    it("are Nizmo's from the root layout, and never beside a company's", () => {
        expect(readFileSync("app/layout.tsx", "utf8")).toContain("icons: NIZMO_ICONS,")
        // Next.js puts app/favicon.ico first on every page, whatever the page sends.
        expect(existsSync("app/favicon.ico")).toBe(false)
        for (const file of ["public/favicon.ico", "app/icon.svg", "app/apple-icon.png"]) expect(existsSync(file), file).toBe(true)
        const own = companyIcons({ name: "Nile Works", logoHref: "/logo.png", brand: "#0d9488", app: null })
        for (const { url } of NIZMO_ICONS.icon) expect(JSON.stringify(own.icon)).not.toContain(url)
    })

    it("draw a letter that means something in the drawing's own code as a letter", () => {
        const letter = (name: string) => drawn({ icons: companyIcons({ name, logoHref: null, brand: "#0d9488", app: null }) })
        expect(letter("<b>")).toContain(">&lt;</text>")
        expect(letter("& Sons")).toContain(">&amp;</text>")
        expect(letter("delta")).toContain(">D</text>")
    })

    it("put the logo whole on the side bar's light plate", () => {
        const icon = logoOnPlate(PNG)!
        const plate = /--logo-plate: (#[0-9a-f]{6});/.exec(readFileSync("app/globals.css", "utf8"))![1]
        expect(icon).toContain(`fill="${plate}"`)
        expect(icon).toContain(`href="data:image/png;base64,${PNG.toString("base64")}"`)
        // Fitted inside, as an SVG picture is unless told otherwise.
        expect(icon).not.toContain("preserveAspectRatio")
        expect(logoOnPlate(Buffer.from("<svg onload='x'/>"))).toBeNull()
    })
})

describe("a logo's address asked for as the tab's icon", () => {
    const send = async (tabIcon: boolean) => (await import("./services/stored-file")).sendStoredFile("co-1/logos/1-a.png", undefined, { keep: true, tabIcon })

    it("sends the logo on its plate, kept by this browser alone, that can run nothing", async () => {
        state.file = PNG
        const res = await send(true)
        expect(res.headers.get("Content-Type")).toBe("image/svg+xml")
        expect(res.headers.get("Cache-Control")).toBe("private, max-age=86400")
        expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'")
        expect(res.headers.get("Content-Security-Policy")).toContain("sandbox")
        expect(await res.text()).toBe(logoOnPlate(PNG))
    })

    it("sends the logo itself otherwise, and nothing for a file that isn't a picture", async () => {
        state.file = PNG
        expect((await send(false)).headers.get("Content-Type")).toBe("image/png")
        state.file = Buffer.from("not a picture")
        expect((await send(true)).status).toBe(404)
    })

    it("is asked for only of a logo, once who's asking is checked", () => {
        expect(readFileSync("app/api/files/[...path]/route.ts", "utf8")).toContain('tabIcon: path[1] === "logos" && new URL(req.url).searchParams.has(TAB_ICON_QUERY)')
        expect(readFileSync("app/api/portal/logo/[name]/route.ts", "utf8")).toContain("tabIcon: new URL(req.url).searchParams.has(TAB_ICON_QUERY)")
    })
})

describe("keeping the title", () => {
    /** A page's title, and what watches it, as a browser has them. */
    function page() {
        let title = "Nizmo"
        const watching = new Set<() => void>()
        const doc = {
            head: {},
            querySelector: () => ({}),
            // A browser gives a title back with its spaces tidied.
            get title() { return title.replace(/\s+/g, " ").trim() },
            set title(next: string) { title = next; sets++; for (const tell of [...watching]) tell() },
        }
        let sets = 0
        class Watcher {
            constructor(private tell: () => void) {}
            observe() { watching.add(this.tell) }
            disconnect() { watching.delete(this.tell) }
        }
        return { doc: doc as unknown as Document, Watcher: Watcher as unknown as typeof MutationObserver, sets: () => sets }
    }

    it("puts the page's back when Next.js's own arrives after it (found in #356)", () => {
        const { doc, Watcher } = page()
        keepTitle("Tasks — Nile Works", doc, Watcher)
        doc.title = "Nile Works"
        expect(doc.title).toBe("Tasks — Nile Works")
    })

    it("settles on a name with two spaces in it, rather than setting it for ever", () => {
        const { doc, Watcher, sets } = page()
        keepTitle("Tasks — Nile  Works ", doc, Watcher)
        expect(doc.title).toBe("Tasks — Nile Works")
        expect(sets()).toBe(1)
    })

    it("leaves Nizmo's behind on the way out, and a title given meanwhile as it is", () => {
        const { doc, Watcher } = page()
        keepTitle("Tasks — Nile Works", doc, Watcher)()
        expect(doc.title).toBe("Nizmo")
        const stop = keepTitle("Tasks — Nile Works", doc, Watcher)
        stop()
        doc.title = "Terms of service — Nizmo"
        expect(doc.title).toBe("Terms of service — Nizmo")
    })
})

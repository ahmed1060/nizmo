import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { en } from "./translations/en"
import { ar } from "./translations/ar"
import { VERSION_MAJOR, adminNewsOf, newsFor, prsText, releaseOf, shortCode, versionNumber, versionTitle, whatsNewFrom, whatsNewOn } from "./version"
import { updateSystemSettingsSchema } from "./validations/system-settings.schema"
import { WHATS_NEW } from "./whats-new"

/**
 * The version label (LATER_CHANGES_PLAN.md §7.27; DESIGN.md §5.5): what it
 * says in each language, the short code, what the screen takes from the
 * server's answer, and What's new.
 */

const tEn = (key: string) => en[key as keyof typeof en] ?? key
const tAr = (key: string) => ar[key as keyof typeof ar] ?? key

describe("the version's name", () => {
    it("is the version alone for its first release, then counts after the dot", () => {
        expect(versionNumber({ major: 1, minor: 0 }, "en")).toBe("1")
        expect(versionNumber({ major: 1, minor: 56 }, "en")).toBe("1.56")
        expect(versionNumber({ major: 2, minor: 3 }, "en")).toBe("2.3")
    })

    it("reads in Arabic digits, with the Arabic decimal mark", () => {
        expect(versionNumber({ major: 1, minor: 56 }, "ar")).toBe("١٫٥٦")
        expect(versionNumber({ major: 1, minor: 0 }, "ar")).toBe("١")
    })

    it("says Version in English and الإصدار in Arabic, and Preview where it isn't a release", () => {
        expect(versionTitle({ kind: "release", major: 1, minor: 56, code: "6de03be", builtAt: "2026-11-30T12:00:00Z" }, tEn as never, "en")).toBe("Version 1.56")
        expect(versionTitle({ kind: "release", major: 1, minor: 56, code: "6de03be", builtAt: "2026-11-30T12:00:00Z" }, tAr as never, "ar")).toBe("الإصدار ١٫٥٦")
        expect(versionTitle({ kind: "preview", code: "6de03be", builtAt: "2026-11-30T12:00:00Z" }, tEn as never, "en")).toBe("Preview")
    })

    it("starts at Version 1", () => {
        expect(VERSION_MAJOR).toBe(1)
    })
})

describe("the short code", () => {
    it("is the commit's first seven characters, and nothing for one that isn't a commit", () => {
        expect(shortCode("6de03be5b7d23e9e8d5b3ec7af0991495b9e1048")).toBe("6de03be")
        expect(shortCode("")).toBeNull()
        expect(shortCode(undefined)).toBeNull()
        expect(shortCode("not a commit!")).toBeNull()
    })
})

describe("what the screen takes from the server", () => {
    it("a release or a preview, as it was sent", () => {
        const release = { kind: "release", major: 1, minor: 4, code: "6de03be", builtAt: "2026-11-30T12:00:00.000Z" }
        expect(releaseOf({ data: release })).toEqual(release)
        const preview = { kind: "preview", code: null, builtAt: null }
        expect(releaseOf({ data: preview })).toEqual(preview)
    })

    it("nothing for an answer it can't use, so no wrong number is shown", () => {
        expect(releaseOf(null)).toBeNull()
        expect(releaseOf({ data: null })).toBeNull()
        expect(releaseOf({ error: "Server error" })).toBeNull()
        expect(releaseOf({ data: { kind: "release", major: 1, code: "6de03be", builtAt: "2026-11-30T12:00:00.000Z" } })).toBeNull()
        expect(releaseOf({ data: { kind: "release", major: 1, minor: -1, code: "6de03be", builtAt: "2026-11-30T12:00:00.000Z" } })).toBeNull()
        expect(releaseOf({ data: { kind: "release", major: 1, minor: 1.5, code: "6de03be", builtAt: "2026-11-30T12:00:00.000Z" } })).toBeNull()
        expect(releaseOf({ data: { kind: "release", major: 1, minor: 2, code: "6de03be", builtAt: "not a day" } })).toBeNull()
        expect(releaseOf({ data: { kind: "other" } })).toBeNull()
    })
})

describe("What's new", () => {
    it("has its words in both languages, a real day for each, newest first", () => {
        expect(WHATS_NEW.length).toBeGreaterThan(0)
        for (const item of WHATS_NEW) {
            expect(item.on, item.en).toMatch(/^\d{4}-\d{2}-\d{2}$/)
            expect(Number.isNaN(new Date(`${item.on}T00:00:00Z`).getTime()), item.on).toBe(false)
            expect(item.en.trim(), item.on).not.toBe("")
            expect(item.ar.trim(), item.on).not.toBe("")
            // The app never says "we" (DESIGN.md §3.4).
            expect(item.en, item.en).not.toMatch(/\bwe\b/i)
        }
        const days = WHATS_NEW.map(i => i.on)
        expect([...days].sort().reverse()).toEqual(days)
    })

    it("is in Arabic digits in Arabic, and gender-neutral", () => {
        for (const item of WHATS_NEW) {
            expect(item.ar, item.ar).not.toMatch(/[0-9]/)
            expect(item.ar, item.ar).not.toMatch(/اختر|ابحث|حاول/)
        }
    })
})

describe("where it's shown", () => {
    it("at the bottom of the side bar, on About Nizmo (LATER_CHANGES_PLAN.md §7.59), and under the sign-in box", () => {
        const side = readFileSync("components/SideBar.tsx", "utf8")
        expect(side).toContain("<SideBarAbout ruled={pinned.length === 0} />")
        expect(side.indexOf("<SideBarAbout")).toBeGreaterThan(side.indexOf("</nav>"))
        expect(readFileSync("components/SideBarAbout.tsx", "utf8")).toContain("<VersionLabel render={v => <About {...v} ruled={ruled} />} />")
        const signIn = readFileSync("components/sign-in/SignInScreen.tsx", "utf8")
        expect(signIn.indexOf("<VersionLabel")).toBeGreaterThan(signIn.indexOf("ui-signin-card"))
    })

    it("is loaded with fetchRetrying, from a route that needs no session", () => {
        expect(readFileSync("components/VersionLabel.tsx", "utf8")).toMatch(/fetchRetrying\(\s*['"]\/api\/version['"]/)
        const route = readFileSync("app/api/version/route.ts", "utf8")
        // It reads one only to know a Super Admin (§7.44), and answers anyone
        // signed out as before (lib/version-route.test.ts).
        expect(route).not.toContain("withStandardHandler")
        expect(route).toMatch(/getServerSession\(authOptions\)\.catch\(\(\) => null\)/)
    })
})

describe("switching What's new off, in System settings", () => {
    it("is on unless the server says it's off", () => {
        expect(whatsNewOn({ data: null, whatsNew: true })).toBe(true)
        expect(whatsNewOn({ data: null, whatsNew: false })).toBe(false)
        // An older answer, or one it can't read, keeps it as it was.
        expect(whatsNewOn({ data: null })).toBe(true)
        expect(whatsNewOn(null)).toBe(true)
        expect(whatsNewOn({ whatsNew: "no" })).toBe(true)
    })

    it("may be changed by the Super Admin, and the change is kept in the audit log", () => {
        expect(updateSystemSettingsSchema.safeParse({ showWhatsNew: false }).success).toBe(true)
        expect(updateSystemSettingsSchema.safeParse({ showWhatsNew: "off" }).success).toBe(false)
        const route = readFileSync("app/api/system-settings/route.ts", "utf8")
        expect(route).toMatch(/changes\.showWhatsNew = \{ old: before\.showWhatsNew, new: updated\.showWhatsNew \}/)
    })

    it("is given with the release, and the dialog leaves What's new out when it's off", () => {
        expect(readFileSync("app/api/version/route.ts", "utf8")).toMatch(/\{ data, whatsNew \}/)
        const label = readFileSync("components/VersionLabel.tsx", "utf8")
        expect(label).toMatch(/\{whatsNew && \(/)
    })

    // Codex's review on PR 463: the page asked once, so a change waited for
    // a reload. Opening the dialog asks again, and keeps what it had where
    // the answer can't be read.
    it("is asked again each time the dialog opens, keeping what it had where the answer can't be read", () => {
        const release = { kind: "release", major: 1, minor: 4, code: "6de03be", builtAt: "2026-11-30T12:00:00.000Z" }
        expect(whatsNewFrom({ data: release, whatsNew: false })).toBe(false)
        expect(whatsNewFrom({ data: release, whatsNew: true })).toBe(true)
        expect(whatsNewFrom(null)).toBeNull()
        expect(whatsNewFrom({ error: "Server error" })).toBeNull()
        expect(whatsNewFrom({ data: null, whatsNew: false })).toBeNull()
        const label = readFileSync("components/VersionLabel.tsx", "utf8")
        expect(label).toMatch(/fetchRetrying\(\s*['"]\/api\/version['"],\s*\{\s*cache:\s*['"]no-store['"]\s*\}\)/)
        expect(label).toMatch(/onClick=\{openDialog\}/)
        expect(label).toMatch(/const openDialog = \(\) => \{[^}]*askWhatsNew\(\)/)
    })

    it("has its card on System settings", () => {
        const page = readFileSync("app/(dashboard)/dashboard/system-settings/page.tsx", "utf8")
        expect(page).toContain("<WhatsNewCard")
        expect(readFileSync("components/SystemSettingsCards.tsx", "utf8")).toMatch(/name="showWhatsNew"/)
    })
})

describe("What's new in two versions (§7.44)", () => {
    it("tells everyone nothing about companies or how Nizmo keeps them apart", () => {
        for (const item of WHATS_NEW) {
            expect(item.en, item.en).not.toMatch(/compan/i)
            expect(item.ar, item.ar).not.toMatch(/شرك/)
        }
    })

    it("gives the Super Admin entries with their PRs, newest first, in Arabic digits in Arabic", async () => {
        const { WHATS_NEW_ADMIN } = await import("./whats-new-admin")
        expect(WHATS_NEW_ADMIN.length).toBeGreaterThan(0)
        for (const item of WHATS_NEW_ADMIN) {
            expect(item.prs.length, item.en).toBeGreaterThan(0)
            expect(item.on).toMatch(/^\d{4}-\d{2}-\d{2}$/)
            expect(item.en.trim()).not.toBe("")
            expect(item.ar, item.ar).not.toMatch(/[0-9]/)
            expect(item.ar, item.ar).not.toMatch(/اختر|ابحث|حاول/)
            expect(item.en, item.en).not.toMatch(/\bwe\b/i)
        }
        const days = WHATS_NEW_ADMIN.map(i => i.on)
        expect([...days].sort().reverse()).toEqual(days)
    })

    it("reads the Super Admin's entries only where the answer has them, and drops half ones", () => {
        expect(adminNewsOf({ data: null, whatsNew: true })).toBeNull()
        expect(adminNewsOf(null)).toBeNull()
        expect(adminNewsOf({ adminNews: [
            { on: "2026-12-10", en: "A", ar: "أ", prs: [496, 518] },
            { on: "2026-12-10", en: "B" },
            { on: "not a day", en: "C", ar: "ج" },
        ] })).toEqual([{ on: "2026-12-10", en: "A", ar: "أ", superAdmin: true, prs: [496, 518] }])
    })

    it("shows a Super Admin entry's PR numbers (Codex's review on PR 520)", () => {
        expect(prsText([496, 518])).toBe("#496, #518")
        expect(prsText([])).toBeNull()
        expect(prsText(undefined)).toBeNull()
        expect(adminNewsOf({ adminNews: [{ on: "2026-12-10", en: "A", ar: "أ", prs: [1, "x", -2] }] })?.[0].prs).toEqual([1])
        // Drawn under each Super Admin entry, in the list's own row.
        const label = readFileSync("components/VersionLabel.tsx", "utf8")
        const row = label.slice(label.indexOf("newsFor(WHATS_NEW, adminNews, view)"), label.indexOf("</ul>"))
        expect(row).toMatch(/\{item\.superAdmin && prsText\(item\.prs\) && \(/)
        expect(row).toMatch(/\{prsText\(item\.prs\)\}/)
    })

    it("never keeps the Super Admin's entries in the answer kept for the page, which outlives a sign-out (Codex's review on PR 520)", () => {
        const label = readFileSync("components/VersionLabel.tsx", "utf8")
        const kept = label.slice(label.indexOf("function loadRelease"), label.indexOf("function askWhatsNew"))
        expect(kept).not.toMatch(/adminNews/)
        // And opening the dialog starts from none, so only the fresh answer's are shown.
        const open = label.slice(label.indexOf("const openDialog"), label.indexOf("if (!release) return null"))
        expect(open.indexOf("setAdminNews(null)")).toBeGreaterThan(-1)
        expect(open.indexOf("setAdminNews(null)")).toBeLessThan(open.indexOf("askWhatsNew()"))
    })

    it("lists everyone's alone for everyone, and both for the Super Admin, newest first", () => {
        const everyone = [{ on: "2026-12-10", en: "E2", ar: "ه٢" }, { on: "2026-12-01", en: "E1", ar: "ه١" }]
        const admin = [{ on: "2026-12-05", en: "S1", ar: "س١", superAdmin: true }]
        expect(newsFor(everyone, null).map(e => e.en)).toEqual(["E2", "E1"])
        expect(newsFor(everyone, admin).map(e => e.en)).toEqual(["E2", "S1", "E1"])
        expect(newsFor(everyone, admin, "everyone").map(e => e.en)).toEqual(["E2", "E1"])
        expect(newsFor(everyone, admin, "superAdmin").map(e => e.en)).toEqual(["S1"])
    })

    it("keeps the Super Admin's entries out of every browser bundle", () => {
        const label = readFileSync("components/VersionLabel.tsx", "utf8")
        expect(label).not.toMatch(/whats-new-admin/)
        const route = readFileSync("app/api/version/route.ts", "utf8")
        expect(route).toMatch(/role === "SUPER_ADMIN"/)
        expect(route).toMatch(/adminNews: WHATS_NEW_ADMIN/)
    })
})

import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { stripComments } from "./strip-comments"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * Exit preview that always ends (LATER_CHANGES_PLAN.md §7.23; DESIGN.md
 * §5.5, A note above the page): the change is sent to the session's route
 * itself, not through next-auth's update(), which does nothing once a
 * failed background check has emptied the page's copy of the session; the
 * whole page loads again once the preview has ended; and a toast says when
 * it couldn't. Starting a preview the same way. What the server does is
 * lib/auth-callbacks.test.ts's. Neither asks again on the way: the browser's
 * own question about unsaved edits doesn't show (§7.23 point 6, review on
 * #451).
 */

const read = (file: string) => stripComments(readFileSync(file, "utf8"))

vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => (en as Record<string, string>)[key] ?? key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))

/** A fetch that answers the form's token and the session's route as told. */
function server(session: { status?: number; body?: unknown; throws?: boolean }, csrf: { status?: number; body?: unknown; throws?: boolean } = {}) {
    const calls: { url: string; init?: RequestInit }[] = []
    const answer = (a: { status?: number; body?: unknown; throws?: boolean }, fallback: unknown) => {
        if (a.throws) throw new TypeError("Failed to fetch")
        return new Response(JSON.stringify(a.body ?? fallback), { status: a.status ?? 200, headers: { "Content-Type": "application/json" } })
    }
    const send = (async (url: string, init?: RequestInit) => {
        calls.push({ url, init })
        return url === "/api/auth/csrf" ? answer(csrf, { csrfToken: "t0ken" }) : answer(session, {})
    }) as typeof fetch
    return { send, calls }
}

describe("sending a change to the session", () => {
    it("asks for the form's token, then posts the change with it to the session's route, as next-auth's update() does", async () => {
        const { postSessionUpdate } = await import("./session-update")
        const { send, calls } = server({ body: { user: { role: "SUPER_ADMIN", preview: null } } })
        expect(await postSessionUpdate({ previewRoleId: null }, send)).toEqual({ user: { role: "SUPER_ADMIN", preview: null } })
        expect(calls.map(c => c.url)).toEqual(["/api/auth/csrf", "/api/auth/session"])
        expect(calls[1].init).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json" } })
        expect(JSON.parse(String(calls[1].init?.body))).toEqual({ csrfToken: "t0ken", data: { previewRoleId: null } })
    })

    it("gives nothing back when the server can't be reached, says no, or sends no session", async () => {
        const { postSessionUpdate } = await import("./session-update")
        const signedIn = { body: { user: { preview: null } } }
        expect(await postSessionUpdate({ previewRoleId: null }, server({ throws: true }).send)).toBeNull()
        expect(await postSessionUpdate({ previewRoleId: null }, server(signedIn, { throws: true }).send)).toBeNull()
        // No form's token: nothing is sent.
        const noToken = server(signedIn, { status: 500, body: {} })
        expect(await postSessionUpdate({ previewRoleId: null }, noToken.send)).toBeNull()
        expect(noToken.calls.map(c => c.url)).toEqual(["/api/auth/csrf"])
        // Refused, whatever it sends with it.
        expect(await postSessionUpdate({ previewRoleId: null }, server({ status: 403, body: { user: { preview: null } } }).send)).toBeNull()
        expect(await postSessionUpdate({ previewRoleId: null }, server({ status: 500, body: { message: "no" } }).send)).toBeNull()
        // Signed out meanwhile.
        expect(await postSessionUpdate({ previewRoleId: null }, server({ body: {} }).send)).toBeNull()
        expect(await postSessionUpdate({ previewRoleId: null }, server({ body: { expires: "2026-12-01" } }).send)).toBeNull()
    })

    it("says whether a preview is on in what came back", async () => {
        const { previewOn } = await import("./session-update")
        expect(previewOn({ user: { preview: { roleId: "r1" } } })).toBe(true)
        expect(previewOn({ user: { preview: null } })).toBe(false)
        expect(previewOn({ user: {} })).toBe(false)
        expect(previewOn(null)).toBe(false)
    })

    it("is safe for the browser: it reaches nothing on the server", () => {
        const source = readFileSync("lib/session-update.ts", "utf8")
        expect(source).not.toMatch(/^import /m)
    })
})

describe("loading another page once a preview has started or ended", () => {
    it("stops every other question about unsaved edits, only once it loads the page in place of this one", async () => {
        vi.resetModules()
        const { replacePage, stopQuestions } = await import("./replace-page")
        const before = { stopImmediatePropagation: vi.fn() }
        stopQuestions(before)
        // Until then, and when the preview didn't start or end, every question stays.
        expect(before.stopImmediatePropagation).not.toHaveBeenCalled()
        const went: string[] = []
        replacePage("/dashboard", to => went.push(to))
        expect(went).toEqual(["/dashboard"])
        const after = { stopImmediatePropagation: vi.fn(), preventDefault: vi.fn() }
        stopQuestions(after)
        expect(after.stopImmediatePropagation).toHaveBeenCalledOnce()
        // It asks nothing itself.
        expect(after.preventDefault).not.toHaveBeenCalled()
    })

    it("listens as soon as it's loaded, before every page's own question, in the capturing order too", () => {
        const source = read("lib/replace-page.ts")
        expect(source).toMatch(/^if \(typeof window !== 'undefined'\) window\.addEventListener\('beforeunload', stopQuestions, \{ capture: true \}\)$/m)
        // Not only once called: a listener added then runs after the page's own, which asks.
        const replace = source.slice(source.indexOf("export function replacePage"))
        expect(replace).not.toContain("addEventListener")
        expect(replace.indexOf("replacing = true")).toBeLessThan(replace.indexOf("go(href)"))
    })

    it("is loaded with the dashboard's shell, before any page's own question", () => {
        expect(read("components/DashboardShell.tsx")).toMatch(/^import PreviewNote from '@\/components\/PreviewNote'$/m)
    })

    it("is safe for the browser: it reaches nothing on the server", () => {
        expect(readFileSync("lib/replace-page.ts", "utf8")).not.toMatch(/^import /m)
    })

    it("is the only way the preview's two buttons load the page", () => {
        for (const file of ["components/PreviewNote.tsx", "components/CompanyRolesCard.tsx"]) {
            const source = read(file)
            expect(source, file).toContain("import { replacePage } from '@/lib/replace-page'")
            expect(source, file).not.toContain("window.location")
        }
    })
})

describe("Exit preview", () => {
    const note = read("components/PreviewNote.tsx")

    it("sends the change itself, never through next-auth's update()", () => {
        expect(note).toContain("const session = await postSessionUpdate({ previewRoleId: null })")
        expect(note).not.toContain("useSession")
        expect(note).not.toMatch(/\bupdate\(/)
    })

    it("loads the whole page again, at the company's settings, only once the preview has ended", () => {
        expect(note).toMatch(/if \(session && !previewOn\(session\)\) \{\s+replacePage\(`\/dashboard\/companies\/\$\{preview\.companyId\}\/settings`\)\s+return\s+\}/)
        expect(note).not.toContain("router.")
    })

    it("is shown working until then, and says so when it couldn't, ready to be pressed again", () => {
        expect(note).toMatch(/const exit = async \(\) => \{\s+setLeaving\(true\)/)
        expect(note).toMatch(/return\s+\}\s+setLeaving\(false\)\s+showToast\(t\('preview_exit_failed'\), 'error'\)\s+\}/)
        expect(note).toContain("<Button onClick={exit} busy={leaving}>{t('preview_exit')}</Button>")
    })
})

describe("Starting a preview", () => {
    const card = read("components/CompanyRolesCard.tsx")

    it("sends the change itself too, says when it didn't start, and loads the whole page again onto the dashboard", () => {
        expect(card).toMatch(/const preview = async \(role: Role\) => \{\s+const session = await postSessionUpdate\(\{ previewRoleId: role\.id \}\)\s+if \(!previewOn\(session\)\) return showToast\(t\('error_generic'\), 'error'\)\s+replacePage\('\/dashboard'\)\s+\}/)
        expect(card).not.toContain("useSession")
        expect(card).not.toMatch(/\bupdate\(/)
    })
})

describe("the note", () => {
    it("says which role, at which company, with Exit preview", async () => {
        const PreviewNote = (await import("@/components/PreviewNote")).default
        const html = renderToStaticMarkup(h(PreviewNote, { preview: { roleName: "HR Officer", companyId: "c1", companyName: "One" } }))
        expect(html).toContain("Previewing HR Officer at One.")
        expect(html).toContain("Exit preview")
        expect(renderToStaticMarkup(h(PreviewNote, { preview: null }))).toBe("")
    })
})

describe("the words", () => {
    it("say it couldn't end the preview, in both languages, the Arabic gender-neutral", () => {
        expect(en.preview_exit_failed).toBe("Couldn't end the preview. Try again.")
        expect(ar.preview_exit_failed).toBe("تعذّر إنهاء المعاينة. يُرجى المحاولة مرة أخرى.")
    })
})

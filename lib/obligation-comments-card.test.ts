import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { ar } from "./translations/ar"
import { en } from "./translations/en"
import { commentSnippet, commentTextOf, OBLIGATION_COMMENT_MAX } from "./obligation-comment"

/**
 * An obligation's comments on its page (LATER_CHANGES_PLAN.md §7.33, 33d-1;
 * DESIGN.md, An obligation's comments and history): one card at its end, the
 * field to add one and Post, the comments newest first with their writer's
 * name in the page's language, Delete on one's own only, and a line when
 * there are none.
 */

const lang = { locale: "en" as "en" | "ar" }
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: lang.locale, t: (key: string) => key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))

const said = (id: string, authorId: string | null, text: string, at: string, names: [string, string | null] = ["Mona Adel", "منى عادل"], authorSuperAdminId: string | null = null) =>
    ({ id, authorId, authorSuperAdminId, authorName: names[0], authorNameAr: names[1], text, createdAt: at })

async function card(comments: ReturnType<typeof said>[], userId = "u2", locale: "en" | "ar" = "en") {
    lang.locale = locale
    const { default: ObligationComments } = await import("@/components/obligations/ObligationComments")
    return renderToStaticMarkup(h(ObligationComments, { obligationId: "o1", comments, userId }))
}

describe("an obligation's comments card", () => {
    it("has its title, the field to add one, and Post waiting for words", async () => {
        const html = await card([])
        expect(html).toContain("obligation_comments_title")
        expect(html).toContain("obligation_comment_add")
        expect(html.toLowerCase()).toContain(`maxlength="${OBLIGATION_COMMENT_MAX}"`)
        expect(html).toMatch(/aria-disabled="true"[^>]*>[\s\S]*?obligation_comment_post/)
    })

    it("says there are none yet", async () => {
        expect(await card([])).toContain("obligation_comments_none")
        expect(await card([said("c1", "u2", "First", "2026-12-01T10:00:00Z")])).not.toContain("obligation_comments_none")
    })

    it("lists them newest first, each in its own direction", async () => {
        const html = await card([said("c1", "u2", "First words", "2026-12-01T10:00:00Z"), said("c2", "u3", "Second words", "2026-12-02T10:00:00Z")])
        expect(html.indexOf("Second words")).toBeLessThan(html.indexOf("First words"))
        expect(html).toMatch(/class="ui-note-text" dir="auto">First words/)
    })

    it("names its writer in the page's language", async () => {
        expect(await card([said("c1", "u3", "Hi", "2026-12-01T10:00:00Z")], "u2", "ar")).toContain("منى عادل")
        expect(await card([said("c1", "u3", "Hi", "2026-12-01T10:00:00Z")], "u2", "en")).toContain("Mona Adel")
        expect(await card([said("c1", null, "Hi", "2026-12-01T10:00:00Z", ["Ezra Gone", null])], "u2", "ar")).toContain("Ezra Gone")
    })

    it("offers Delete on one's own only", async () => {
        const html = await card([said("mine", "u2", "Mine", "2026-12-01T10:00:00Z"), said("theirs", "u3", "Theirs", "2026-12-02T10:00:00Z")])
        expect(html.match(/>delete</g)).toHaveLength(1)
        const mineAt = html.indexOf("Mine")
        expect(html.lastIndexOf(">delete<", mineAt)).toBeGreaterThan(html.indexOf("Theirs"))
    })

    it("offers Delete to the Super Admin who wrote one (review on PR 474)", async () => {
        const html = await card([said("root", null, "Checked", "2026-12-01T10:00:00Z", ["Sami Root", null], "s1")], "s1")
        expect(html.match(/>delete</g)).toHaveLength(1)
        expect((await card([said("root", null, "Checked", "2026-12-01T10:00:00Z", ["Sami Root", null], "s1")], "s2")).match(/>delete</g)).toBeNull()
    })

    it("clears the field after Post only if it still holds what was sent (review on PR 474)", () => {
        const source = readFileSync("components/obligations/ObligationComments.tsx", "utf8")
        expect(source).toContain("setText(current => current === sent ? '' : current)")
        expect(source).not.toContain("setText('')")
    })
})

describe("the obligation's page", () => {
    it("reads its comments with it, and shows the card only to whoever may read them", () => {
        const server = readFileSync("app/(dashboard)/dashboard/obligations/[id]/page.tsx", "utf8")
        expect(server).toContain("ObligationCommentService.list(obligation.id, session).catch(() => null)")
        const client = readFileSync("app/(dashboard)/dashboard/obligations/[id]/client.tsx", "utf8")
        expect(client).toContain("{comments && <ObligationComments")
    })
})

describe("a comment's words", () => {
    it("are trimmed, needed, and up to 1000 characters", () => {
        expect(commentTextOf("  hi  ")).toBe("hi")
        expect(commentTextOf("   ")).toBeNull()
        expect(commentTextOf(42)).toBeNull()
        expect(commentTextOf("x".repeat(1000))).toHaveLength(1000)
        expect(commentTextOf("x".repeat(1001))).toBeNull()
    })

    it("are cut at 80 characters for the notice, whole letters only", () => {
        expect(commentSnippet("short")).toBe("short")
        expect(Array.from(commentSnippet("ب".repeat(200)))).toHaveLength(80)
        expect(commentSnippet("a".repeat(200)).endsWith("…")).toBe(true)
    })
})

describe("its words", () => {
    const keys = ["obligation_comments_title", "obligation_comment_add", "obligation_comment_post", "obligation_comment_posted", "obligation_comments_none", "obligation_comment_delete_title", "notice_obligation_comment"] as const
    it("are in both languages, in sentence case", () => {
        for (const key of keys) {
            expect(en[key], key).toBeTruthy()
            expect(ar[key], key).toBeTruthy()
        }
        for (const key of ["obligation_comments_title", "obligation_comment_add", "obligation_comment_delete_title"] as const) {
            expect(en[key].slice(1), key).toBe(en[key].slice(1).toLowerCase())
        }
    })
    it("end their sentences", () => {
        expect(en.obligation_comment_posted).toMatch(/\.$/)
        expect(en.obligation_comments_none).toMatch(/\.$/)
        expect(ar.obligation_comment_posted).toMatch(/\.$/)
    })
})

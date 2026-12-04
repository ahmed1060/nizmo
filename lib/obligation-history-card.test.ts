import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"

/**
 * An obligation's history in its Comments and history card
 * (LATER_CHANGES_PLAN.md §7.33, 33d-2): in the same list as its comments,
 * newest first, each line under whoever did it, in words, with no Delete;
 * the page reads it for whoever may read its comments.
 */

const lang = { locale: "en" as "en" | "ar" }
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: lang.locale, t: (key: string) => key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))

const comment = (id: string, authorId: string, text: string, at: string) =>
    ({ id, authorId, authorSuperAdminId: null, authorName: "Mona Adel", authorNameAr: "منى عادل", text, createdAt: at })
const history = {
    entries: [
        { id: "created", at: "2026-12-01T09:00:00Z", who: { en: "Amal One", ar: "أمل واحد" }, sentences: [{ kind: "created" as const }] },
        { id: "l1", at: "2026-12-01T11:00:00Z", who: { en: "Ehab One", ar: null }, sentences: [{ kind: "handedIn" as const }] },
        { id: "l2", at: "2026-12-01T12:00:00Z", who: null, sentences: [{ kind: "peopleAdded" as const, ids: ["u9"] }] },
    ],
    people: { u9: { en: "Eyad One", ar: "إياد واحد" } },
}

async function card(comments: ReturnType<typeof comment>[], withHistory: typeof history | null = history, userId = "e1", locale: "en" | "ar" = "en") {
    lang.locale = locale
    const { default: ObligationComments } = await import("@/components/obligations/ObligationComments")
    return renderToStaticMarkup(h(ObligationComments, { obligationId: "o1", comments, history: withHistory, userId }))
}

describe("an obligation's history in its card", () => {
    it("lists it with the comments, newest first, its creation last", async () => {
        const html = await card([comment("c1", "e1", "Between them", "2026-12-01T10:00:00Z")])
        const at = (s: string) => html.indexOf(s)
        expect(at("obligation_history_people_added")).toBeLessThan(at("obligation_history_handed_in"))
        expect(at("obligation_history_handed_in")).toBeLessThan(at("Between them"))
        expect(at("Between them")).toBeLessThan(at("obligation_history_created"))
    })

    it("puts each line under whoever did it, in the page's language, with no Delete", async () => {
        const html = await card([], history, "e1", "ar")
        expect(html).toContain("أمل واحد")
        expect(html).toContain("Ehab One")
        expect(html).not.toMatch(/>delete</)
    })

    it("names the people a line names, quieter than a comment", async () => {
        const html = await card([])
        expect(html).toContain("obligation_history_people_added")
        expect(html).toMatch(/class="ui-note-text ui-hint">obligation_history_handed_in</)
    })

    it("still says there are no comments yet, and draws without history", async () => {
        expect(await card([])).toContain("obligation_comments_none")
        const html = await card([comment("c1", "e1", "Only", "2026-12-01T10:00:00Z")], null)
        expect(html).toContain("Only")
        expect(html).not.toContain("obligation_history_")
    })

    it("is read by the page for whoever reads its comments", () => {
        const server = readFileSync("app/(dashboard)/dashboard/obligations/[id]/page.tsx", "utf8")
        expect(server).toContain("history={await ObligationHistoryService.list(obligation.id, session).catch(() => null)}")
        const client = readFileSync("app/(dashboard)/dashboard/obligations/[id]/client.tsx", "utf8")
        expect(client).toContain("history={history}")
        const css = readFileSync("components/ui/ui.css", "utf8")
        expect(css).toMatch(/\.ui-note-text\.ui-hint \{\s*color: var\(--muted\);/)
    })
})

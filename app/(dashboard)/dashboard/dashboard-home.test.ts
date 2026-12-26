import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"

/**
 * The dashboard home on the building blocks (UI_PLAN.md §4.1). It's a server
 * page, so these read its source: what each person sees is decided by the
 * same checks as before, and the look is the building blocks'.
 */

const page = readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8")

describe("the dashboard home", () => {
    it("names itself with the page header, in all three of its views", () => {
        expect(page.match(/<PageHeader\b/g)).toHaveLength(3)
        expect(page).not.toContain("HeaderSetter")
    })

    it("uses no Tailwind classes, emoji or inline styles", () => {
        expect(page).not.toMatch(/className="[^"]*\b(flex|text-2xl|font-bold|text-slate-\d+|py-\d+)\b/)
        expect(page).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
        expect(page).not.toContain("style={{")
    })

    it("counts tasks by every status there is, each a link to those tasks", () => {
        const schema = readFileSync("prisma/schema.prisma", "utf8")
        const statuses = schema.match(/enum TaskStatus \{([^}]*)\}/)![1].split(/\s+/).filter(Boolean)
        const listed = page.match(/const TASK_STATUSES = \[([^\]]*)\]/)![1].match(/'([A-Z_]+)'/g)!.map(s => s.slice(1, -1))
        expect([...listed].sort()).toEqual([...statuses].sort())
        // For a Team Leader, to the team's view of them (lib/work-lists.ts).
        expect(page).toContain("href: tasksListHref({ status, teamOnly: tasksTeamOnly, mine: mine ? viewer : null })")
        // As donuts, with the words and counts in their legends.
        expect(page.match(/<DonutChart\b/g)).toHaveLength(1)
        // And the day off credit as a donut too (components/DayOffCreditDonut.tsx).
        expect(page).toContain("<DayOffCreditDonut ")
    })

    it("keeps the donut as it was, in the smaller size the owner asked for (24 December)", () => {
        expect(page).toMatch(/<DonutChart\b[^]*?compact\n\s*\/>/)
        const css = readFileSync("components/ui/ui.css", "utf8")
        const compact = css.slice(css.indexOf("\n.ui-donut-compact {"), css.indexOf("/* ── Empty state (§5.5) ── */"))
        // Its size and the room around it, never its colours, gaps, total or legend.
        const set = [...compact.matchAll(/^\s+([a-z-]+):/gm)].map(m => m[1])
        expect(new Set(set)).toEqual(new Set(["gap", "padding", "width", "height", "min-height"]))
    })

    it("offers adding someone only to someone who may, and each queue only to whoever decides it (lib/decisions.test.ts)", () => {
        expect(page).toContain("const mayAdd = can(viewer, 'employees.create')")
        expect(page).toMatch(/\{mayAdd && <ButtonLink href="\/dashboard\/employees\/new"/)
    })

    it("shows each record alert as a link in the company's existing Records scope", () => {
        expect(page).toContain("has('RECORDS') && can(viewer, 'records.view', { companyId: recordCompanyId })")
        expect(page).toContain("companyId ?? scopeId : viewer.companyId")
        expect(page).toContain("expiryCounts.soon > 0 || expiryCounts.expired > 0")
        expect(page).toContain("href: expiryLink('soon')")
        expect(page).toContain("href: expiryLink('expired')")
        // One line with both numbers (the owner, 24 December), not a card of two tiles.
        expect(page).toContain("<LineCard title={t('home_client_records')}")
        expect(page.match(/\{recordExpiryCard\}/g)).toHaveLength(1)
    })

    it("marks overdue tasks with the word, not only the colour", () => {
        expect(page).toContain('tone="overdue"')
        expect(page).toContain("<DueDate overdue>")
    })

    it("greets in the page's language, with its own comma", () => {
        // «مرحباً، سارة», not «مرحباً, سارة» put together from two strings.
        expect(page).toContain("t('hello_name').replace('{name}'")
        expect(page).not.toContain("`${t('hello')}, ")
    })

    it("writes numbers, dates and counts in the page's language", () => {
        expect(page).toContain("const numLocale = locale === 'ar' ? 'ar-EG' : 'en-GB'")
        expect(page).toContain("countOf(t, locale, n, 'days')")
        expect(page).not.toMatch(/toLocaleDateString\(locale === 'ar' \? 'ar-EG' : 'en-US'/)
    })
})

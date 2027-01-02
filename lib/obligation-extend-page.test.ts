import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createElement as h, Fragment, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * Extending an obligation's deadline on its page (LATER_CHANGES_PLAN.md
 * §7.34, 34a-1; DESIGN.md, Extending an obligation's deadline): Extend
 * deadline beside the card's menu, once the date that counts has passed,
 * while it's Pending or In progress, for whoever holds Extend obligations'
 * deadlines over it; the deadline reads "extended to" once extended, and
 * overdue goes by the extension; the dialog's days, reason, new date, and the
 * warning when the next repeat comes first. Home's My obligations shows the
 * date that counts.
 */

const viewer = { extend: true, reach: "COMPANY" as "COMPANY" | "TEAM" }
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: () => "Obligations" }) }))
vi.mock("@/lib/useCan", () => ({
    useCan: () => ({
        can: (p: string) => p === "obligations.extend" ? viewer.extend : ["obligations.view", "obligations.move", "obligations.edit"].includes(p),
        companyWide: (p: string) => p === "obligations.extend" ? viewer.reach === "COMPANY" : true,
        scope: (p: string) => p === "obligations.extend" ? viewer.reach : "COMPANY",
    }),
}))
// Dates draw once in the browser; here, the instant each is drawn for.
vi.mock("@/components/SafeDate", () => ({ default: ({ date }: { date: string | Date }) => h("time", null, new Date(date).toISOString()) }))
// The dialog draws into a portal, which renders nothing on the server: its contents, here, in place.
vi.mock("@/components/ui", async importOriginal => {
    const ui = await importOriginal<typeof import("@/components/ui")>()
    const Dialog = ({ open, title, children, actions }: { open: boolean; title: ReactNode; children: ReactNode; actions?: ReactNode }) =>
        open ? h("section", { "data-dialog": "" }, h("h2", null, title), children, actions) : null
    return { ...ui, Dialog }
})

// 30 Oct, 12:00 UTC (14:00 in Cairo).
const NOW = Date.parse("2026-10-30T12:00:00Z")
const mona = { id: "u2", firstName: "Mona", lastName: "Adel", status: "ACTIVE", teamLeaderId: "lead" }
const obligation = (fields: object = {}) => ({
    id: "o1", title: "Renew the fire licence", description: "Take the papers to the civil defence office.",
    status: "IN_PROGRESS", difficulty: 3, recurrence: "ONE_TIME", companyId: "c1",
    deadline: "2026-10-28T07:00:00Z", extendedTo: null as string | null, createdAt: "2026-10-20T09:00:00Z",
    assignees: [mona], attachments: null, lastStatusUpdateBy: null, company: { timezone: "Africa/Cairo" },
    ...fields,
})

async function page(o: ReturnType<typeof obligation>, { extend = true, reach = "COMPANY" as "COMPANY" | "TEAM", userId = "admin" } = {}) {
    viewer.extend = extend
    viewer.reach = reach
    const { default: ObligationDetailClient } = await import("@/app/(dashboard)/dashboard/obligations/[id]/client")
    return renderToStaticMarkup(h(ObligationDetailClient, {
        obligation: o, now: NOW, userRole: "ADMIN", userId, userName: "Hana Saad",
        creator: { firstName: "Hana", lastName: "Saad" }, creatorUnknown: false, rating: null,
    } as never))
}

async function dialog(o: ReturnType<typeof obligation>) {
    const { default: ExtendDeadlineDialog } = await import("@/components/ExtendDeadlineDialog")
    return renderToStaticMarkup(h(Fragment, null, h(ExtendDeadlineDialog, { item: o, endpoint: () => "/api/obligations/o1/extend", timeZone: "Africa/Cairo", now: NOW, open: true, onClose: () => {} })))
}

describe("Extend deadline on an obligation's page", () => {
    it("is offered once the date that counts has passed, while it's Pending or In progress", async () => {
        expect(await page(obligation())).toContain("obligation_extend_button")
        expect(await page(obligation({ status: "PENDING" }))).toContain("obligation_extend_button")
        expect(await page(obligation({ deadline: "2026-11-02T07:00:00Z" }))).not.toContain("obligation_extend_button")
        expect(await page(obligation({ extendedTo: "2026-11-01T07:00:00Z" }))).not.toContain("obligation_extend_button")
        expect(await page(obligation({ extendedTo: "2026-10-29T07:00:00Z" }))).toContain("obligation_extend_button")
        for (const status of ["PENDING_CONFIRMATION", "APPROVED", "REJECTED", "COMPLETED"])
            expect(await page(obligation({ status })), status).not.toContain("obligation_extend_button")
    })

    it("sits with the card's menu at the end of its head, not spread across it", async () => {
        // The button, then the menu's, both in the one group.
        expect(await page(obligation())).toMatch(/<div class="ui-card-actions"><button[^>]*>(?:(?!<\/div>).)*?obligation_extend_button<\/button><button[^>]*ui-menu-/)
    })

    it("is for whoever holds the permission over it: a team's reaches the team's only", async () => {
        expect(await page(obligation(), { extend: false })).not.toContain("obligation_extend_button")
        expect(await page(obligation(), { reach: "TEAM", userId: "lead" })).toContain("obligation_extend_button")
        expect(await page(obligation(), { reach: "TEAM", userId: "other-lead" })).not.toContain("obligation_extend_button")
    })

    it("reads the deadline as set, then \"extended to\" its extension, and goes by the extension for overdue", async () => {
        const html = await page(obligation({ extendedTo: "2026-11-01T07:00:00Z" }))
        expect(html).toContain("2026-10-28T07:00:00.000Z")
        expect(html).toContain("obligation_deadline_extended_to")
        expect(html).toContain("2026-11-01T07:00:00.000Z")
        expect(html).not.toContain("data-overdue")
        // Only the date that counts is held on one line, so a phone wraps between the two.
        expect(html).toContain('<span class="ui-due"><time>2026-11-01T07:00:00.000Z</time></span>')
        expect(html).not.toMatch(/<span class="ui-due">[^]*?2026-10-28T07:00:00.000Z[^]*?<\/span>/)
        expect(await page(obligation())).toContain("data-overdue")
        expect(await page(obligation())).not.toContain("obligation_deadline_extended_to")
    })
})

describe("how often it repeats, on an obligation's page", () => {
    it("says its renewal was stopped once it was (§7.86)", async () => {
        expect(await page(obligation({ recurrence: "MONTHLY" }))).not.toContain("recurrence_stopped")
        expect(await page(obligation({ recurrence: "MONTHLY", repeatStoppedAt: "2026-10-29T07:00:00Z" }))).toContain("recurrence_stopped")
        for (const words of [en, ar]) expect(words.recurrence_stopped).toContain("{often}")
    })
})

describe("the Extend the deadline dialog", () => {
    // The browser's clock, as the page draws it: the dialog reads it as it opens (review on PR 477).
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW) })
    afterEach(() => { vi.useRealTimers() })

    it("counts from today as it opens, not from the page's clock, stopped once its deadline passed", async () => {
        // The page was drawn on 30 Oct and left open; it opens the dialog on 31 Oct at 23:00 Cairo.
        vi.setSystemTime(Date.parse("2026-10-31T21:00:00Z"))
        const html = await dialog(obligation())
        // 31 Oct plus 3 days: 3 Nov at 10:00 Cairo, 08:00 UTC; from the page's clock it would read 2 Nov.
        expect(html).toContain("2026-11-03T08:00:00.000Z")
        expect(html).not.toContain("2026-11-02T08:00:00.000Z")
        const page = readFileSync("app/(dashboard)/dashboard/obligations/[id]/client.tsx", "utf8")
        expect(page).toContain("{mayExtendThis && extending && (")
    })

    it("asks for days, 3 to start, from 1 to 30, and an optional reason", async () => {
        const html = await dialog(obligation())
        expect(html).toContain("obligation_extend_title")
        const days = html.match(/<input[^>]*name="days"[^>]*>/)![0]
        for (const attr of ['type="number"', 'min="1"', 'max="30"', 'step="1"', 'value="3"']) expect(days).toContain(attr)
        expect(html).toContain("obligation_extend_days_hint")
        expect(html.match(/<textarea[^>]*name="reason"[^>]*>/)![0]).toContain('maxLength="500"')
        expect(html).toContain("obligation_extend_confirm")
    })

    it("shows the new date: today on the company's clock, at the deadline's time, plus the days", async () => {
        // 28 Oct at 10:00 Cairo, on summer time; today there is 30 Oct: 2 Nov
        // at 10:00 Cairo, after the clocks went back on 29 Oct, so 08:00 UTC.
        expect(await dialog(obligation())).toContain("2026-11-02T08:00:00.000Z")
    })

    it("says so when the next repeat is due before the new date", async () => {
        const weekly = await dialog(obligation({ recurrence: "WEEKLY", deadline: "2026-10-28T07:00:00Z" }))
        expect(weekly).not.toContain("obligation_extend_next_first")
        const daily = await dialog(obligation({ recurrence: "DAILY" }))
        expect(daily).toContain("obligation_extend_next_first")
        // Worked out from the deadline as set: 29 Oct.
        expect(daily).toContain("2026-10-29T07:00:00.000Z")
        // Extended once already, still from the deadline as set: weekly from 20 Oct is 27 Oct,
        // before the new date; from its extension, 29 Oct, it would be 5 Nov, after it.
        const again = await dialog(obligation({ recurrence: "WEEKLY", deadline: "2026-10-20T07:00:00Z", extendedTo: "2026-10-29T07:00:00Z" }))
        expect(again).toContain("obligation_extend_next_first")
        expect(again).toContain("2026-10-27T07:00:00.000Z")
    })

    it("goes by the date picked for the next one, and says nothing once its renewal is stopped (§7.86)", async () => {
        const picked = await dialog(obligation({ recurrence: "MONTHLY", nextDeadline: "2026-10-31T07:00:00Z" }))
        expect(picked).toContain("obligation_extend_next_first")
        expect(picked).toContain("2026-10-31T07:00:00.000Z")
        expect(await dialog(obligation({ recurrence: "DAILY", nextDeadline: "2026-11-20T07:00:00Z" }))).not.toContain("obligation_extend_next_first")
        expect(await dialog(obligation({ recurrence: "DAILY", repeatStoppedAt: "2026-10-29T07:00:00Z" }))).not.toContain("obligation_extend_next_first")
    })
})

describe("Home's My work this week", () => {
    it("shows the date that counts", () => {
        expect(readFileSync("lib/services/my-week.service.ts", "utf8")).toContain("due: countingDeadline(r)")
        expect(readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8")).toContain("dayThere(item.due,")
    })
})

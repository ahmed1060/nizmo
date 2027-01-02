import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { en } from "./translations/en"

/**
 * The Obligations list on the building blocks (UI_PLAN.md §5 step 5), as
 * the Tasks list is (lib/tasks-list.test.ts): its page header, a filter bar,
 * and the obligations as a table on computers and cards on phones
 * (DESIGN.md §5.4), each with how often it recurs, who it's for, its
 * deadline, its points, its status and what to do next.
 */

const address = { query: "" }
const viewer = { sees: true, manages: true, seesPeople: true, reach: "COMPANY" as "TEAM" | "COMPANY" | null }
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, refresh: () => {} }),
    useSearchParams: () => new URLSearchParams(address.query),
    // Where the list is, for what's shown arriving (components/useArrivals.ts).
    usePathname: () => "/dashboard/obligations",
}))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => key }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: () => "Obligations" }) }))
vi.mock("@/lib/useCan", () => ({
    useCan: () => ({
        can: (p: string) => p === "employees.view" ? viewer.seesPeople : p === "obligations.view" ? viewer.sees : /* each part of obligations.manage (PR 367) */ ["obligations.create", "obligations.edit", "obligations.approve", "obligations.delete"].includes(p) ? viewer.manages : false,
        // How far See obligations reaches: a Team Leader's is their team (§7.16).
        scope: (p: string) => p === "obligations.view" ? (viewer.sees ? viewer.reach : null) : null,
    }),
}))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }))
vi.mock("@/components/DateRangePicker", () => ({ default: () => null }))
// Dates draw once in the browser; here, the instant each is drawn for.
vi.mock("@/components/SafeDate", () => ({ default: ({ date }: { date: string | Date }) => h("time", null, new Date(date).toISOString()) }))

const NOW = Date.parse("2026-10-30T12:00:00Z")
const me = { id: "me", firstName: "Tarek", lastName: "Ali" }
const mona = { id: "u2", firstName: "Mona", lastName: "Adel" }
const obligation = (fields: object = {}) => ({
    id: "o1", title: "Renew the trade licence", status: "PENDING", difficulty: 2, recurrence: "YEARLY",
    deadline: "2026-11-15T09:00:00Z", createdAt: "2026-10-01T09:00:00Z", updatedAt: "2026-10-01T09:00:00Z",
    lastStatusUpdateBy: null, assignees: [mona],
    ...fields,
})

async function obligationsList(rows: ReturnType<typeof obligation>[], { query = "", sees = true, manages = true, seesPeople = true, reach = "COMPANY" as "TEAM" | "COMPANY" | null, view = "my", inOtherView = 0 } = {}) {
    address.query = query
    viewer.sees = sees
    viewer.manages = manages
    viewer.seesPeople = seesPeople
    viewer.reach = reach
    const { default: ObligationsClient } = await import("@/app/(dashboard)/dashboard/obligations/ObligationsClient")
    return renderToStaticMarkup(h(ObligationsClient, { obligations: rows, total: rows.length, inOtherView, page: 1, totalPages: 1, currentUserId: me.id, view, now: NOW }))
}
const cards = (html: string) => html.slice(html.indexOf('<ul class="ui-cards"'))

describe("the Obligations list", () => {
    it("has the page header, with Add obligation as its one primary button for whoever manages them", async () => {
        const html = await obligationsList([obligation()])
        const header = html.slice(html.indexOf('class="ui-page-header"'), html.indexOf("</header>"))
        expect(header).toContain("obligations_subtitle")
        expect(header).toContain('href="/dashboard/obligations/new"')
        expect(header).toContain("add_obligation")
        expect(html.match(/ui-btn-primary/g)?.length).toBe(1)
        expect(await obligationsList([obligation()], { manages: false })).not.toContain("add_obligation")
    })

    it("opens the renewals register for whoever adds or edits obligations (LATER_CHANGES_PLAN.md §7.86)", async () => {
        expect(await obligationsList([obligation()])).toContain('href="/dashboard/obligations/renewals"')
        expect(await obligationsList([obligation()], { manages: false })).not.toContain("/obligations/renewals")
    })

    it("lists each obligation as a table row and a phone card, its title linking to it, with how often it recurs", async () => {
        const html = await obligationsList([obligation()])
        expect(html).toContain('<table class="ui-table">')
        expect(html).toContain('class="ui-list-card"')
        expect(html).toContain('href="/dashboard/obligations/o1"')
        expect(html).toContain("recurrence_yearly")
        expect(html).toContain("Mona Adel")
        // No points: they come from the rating (LATER_CHANGES_PLAN.md §7.6).
        expect(html).not.toContain("count_pts_other")
        expect(html).toContain("status_pending")
        expect(html).not.toContain("title-button")
    })

    it("marks one past its deadline and still being worked on as overdue, in words", async () => {
        const late = await obligationsList([obligation({ deadline: "2026-10-29T09:00:00Z", status: "IN_PROGRESS" })])
        expect(late).toContain('data-tone="overdue"')
        expect(late).toContain("ui_overdue")
        // Handed in or decided, it isn't: as its own page says, and the Overdue filter (§7.73).
        for (const status of ["PENDING_CONFIRMATION", "APPROVED"])
            expect(await obligationsList([obligation({ deadline: "2026-10-29T09:00:00Z", status })]), status).not.toContain('data-tone="overdue"')
    })

    it("has what's due in the next seven days among them, and with what's overdue only while a link on Home asks for it (§7.74)", async () => {
        const week = await obligationsList([obligation()], { query: "status=DUE_WEEK" })
        expect(week).toContain('<option value="DUE_WEEK" selected="">list_due_week')
        expect(week).not.toContain("list_due_week_or_late")
        expect(await obligationsList([obligation()], { query: "status=DUE_WEEK_OR_LATE" })).toContain('<option value="DUE_WEEK_OR_LATE" selected="">')
    })

    it("says so to someone who sees only their own, whose bar has no status otherwise, and lets them clear it (§7.74)", async () => {
        const own = await obligationsList([obligation({ assignees: [me] })], { sees: false, query: "status=DUE_WEEK" })
        expect(own).toContain('<option value="DUE_WEEK" selected="">')
        expect(own).toContain("ui_reset_filters")
        expect(own).toContain('class="ui-filterbar-count"')
        expect(own).not.toContain("all_employees")
        expect(await obligationsList([], { sees: false, query: "status=DUE_WEEK" })).toContain("obligations_empty_filters")
    })

    it("has Overdue among the statuses, picked from the address (LATER_CHANGES_PLAN.md §7.73)", async () => {
        const html = await obligationsList([obligation()], { query: "status=OVERDUE" })
        expect(html).toMatch(/<option value="OVERDUE"[^>]*>ui_overdue<\/option>/)
        expect(html).toContain('<option value="OVERDUE" selected="">')
        expect((await obligationsList([], { query: "status=OVERDUE" }))).toContain("obligations_empty_filters")
    })

    it("judges and shows the date that counts: its extension once extended (§7.34, 34a-1)", async () => {
        const extended = await obligationsList([obligation({ deadline: "2026-10-29T09:00:00Z", extendedTo: "2026-11-03T09:00:00Z", status: "IN_PROGRESS" })])
        expect(extended).not.toContain('data-tone="overdue"')
        expect(extended).toContain("2026-11-03")
        expect(extended).not.toContain("2026-10-29")
        const lapsed = await obligationsList([obligation({ deadline: "2026-10-20T09:00:00Z", extendedTo: "2026-10-29T09:00:00Z", status: "IN_PROGRESS" })])
        expect(lapsed).toContain('data-tone="overdue"')
    })

    it("offers starting one to whoever it's for, and viewing it to anyone else, on the phone's card too", async () => {
        const start = await obligationsList([obligation({ assignees: [me] })], { sees: false })
        expect(start).toContain("start_obligation")
        expect(cards(start)).toContain("start_obligation")
        expect(cards(await obligationsList([obligation({ assignees: [me], status: "IN_PROGRESS" })], { sees: false }))).toContain("continue_obligation")
        expect(cards(await obligationsList([obligation()]))).toContain("view_obligation")
    })

    it("says who decided one", async () => {
        expect(await obligationsList([obligation({ status: "APPROVED", lastStatusUpdateBy: "Hana Said" })])).toContain("list_status_by")
    })

    it("gives someone who sees only their own the search alone, and everyone else the filters", async () => {
        const own = await obligationsList([obligation({ assignees: [me] })], { sees: false })
        expect(own).toContain('class="ui-panel ui-filterbar"')
        expect(own).not.toContain("ui-filterbar-toggle")
        const all = await obligationsList([obligation()])
        expect(all).toContain("ui-filterbar-toggle")
        expect(all).toContain("all_employees")
        expect(all).toContain("all_statuses")
        expect(all).toContain("list_sort_smart")
    })

    it("offers no person filter to someone who sees every obligation but may not see employees (PR 368)", async () => {
        const html = await obligationsList([obligation()], { seesPeople: false })
        expect(html).toContain("all_statuses")
        expect(html).not.toContain("all_employees")
    })

    it("offers Reset when filters empty it", async () => {
        const filtered = await obligationsList([], { query: "status=REJECTED" })
        expect(filtered).toContain("obligations_empty_filters")
        expect(filtered).toContain("ui_reset_filters")
        expect(await obligationsList([])).toContain("obligations_empty")
    })
})

describe("the archive (UI_PLAN.md §4.9)", () => {
    const button = (html: string) => /<button[^>]*ui-archive-button[^>]*aria-pressed="(true|false)"[^>]*>|<button[^>]*aria-pressed="(true|false)"[^>]*ui-archive-button[^>]*>/.exec(html)
    const pressed = (html: string) => { const found = button(html); return found && (found[1] ?? found[2]) }
    const options = (html: string) => [...html.matchAll(/<option value="([^"]*)"/g)].map(m => m[1])

    it("has its button after the one that adds, for whoever adds or not, pressed while it shows", async () => {
        const list = await obligationsList([obligation()])
        expect(list.indexOf("ui-archive-button")).toBeGreaterThan(list.indexOf('href="/dashboard/obligations/new"'))
        expect(pressed(list)).toBe("false")
        expect(pressed(await obligationsList([obligation()], { query: "archive=1" }))).toBe("true")
        expect(pressed(await obligationsList([obligation()], { manages: false }))).toBe("false")
        // The words under the title keep both lines' room, so nothing moves.
        for (const query of ["", "archive=1"]) {
            const html = await obligationsList([obligation()], { query })
            for (const words of ["obligations_subtitle", "obligations_archive_subtitle", "work_archive"]) expect(html).toContain(words)
        }
    })

    it("shows on a status or a period only it has, as a number's link to completed work picks", async () => {
        for (const query of ["status=COMPLETED", "status=REJECTED", "completed=month"]) expect(pressed(await obligationsList([obligation()], { query })), query).toBe("true")
        expect(pressed(await obligationsList([obligation()], { query: "status=AWAITING_RATING" }))).toBe("false")
    })

    it("offers each view its own statuses and orders", async () => {
        const list = options(await obligationsList([obligation()]))
        const archive = options(await obligationsList([obligation()], { query: "archive=1" }))
        for (const value of ["AWAITING_RATING", "PENDING", "OVERDUE", "smart_asc"]) expect([list.includes(value), archive.includes(value)], value).toEqual([true, false])
        for (const value of ["COMPLETED", "REJECTED"]) expect([list.includes(value), archive.includes(value)], value).toEqual([false, true])
        expect(list).not.toContain("NOT_RATED_YET")
    })

    it("says a search with nothing here is in the other view, with the way to it", async () => {
        const inArchive = await obligationsList([], { query: "search=gate", inOtherView: 3 })
        expect(inArchive).toContain("archive_list_no_results")
        expect(inArchive).toContain("archive_search")
        const inList = await obligationsList([], { query: "search=gate&archive=1", inOtherView: 2 })
        expect(inList).toContain("archive_no_results")
        expect(inList).toContain("archive_search_list")
        // In neither, it's as before.
        expect(await obligationsList([], { query: "search=gate" })).toContain("obligations_empty_filters")
        // Nothing left in the list, and work in the archive.
        expect(await obligationsList([], { inOtherView: 2 })).toContain("archive_list_empty")
        expect(await obligationsList([], { query: "archive=1" })).toContain("archive_empty")
    })
})

describe("a Team Leader's two tabs (LATER_CHANGES_PLAN.md §7.16)", () => {
    const tabs = (html: string) => {
        const at = html.indexOf('class="ui-tablinks"')
        return at < 0 ? "" : html.slice(html.lastIndexOf("<nav", at), html.indexOf("</nav>", at))
    }

    it("are My obligations and My team's obligations, between the header and the filters, the one shown marked", async () => {
        const html = await obligationsList([obligation()], { reach: "TEAM", view: "my" })
        const row = tabs(html)
        expect(row).toContain('aria-label="obligations_tabs_label"')
        expect(row).toContain('<a class="ui-tab" aria-current="page" href="/dashboard/obligations?view=my&amp;page=1">my_obligations</a>')
        expect(row).toContain('<a class="ui-tab" href="/dashboard/obligations?view=active&amp;page=1">obligations_tab_team</a>')
        expect(html.indexOf("ui-tablinks")).toBeGreaterThan(html.indexOf("</header>"))
        expect(html.indexOf("ui-tablinks")).toBeLessThan(html.indexOf("ui-filterbar"))
        const team = tabs(await obligationsList([obligation()], { reach: "TEAM", view: "active" }))
        expect(team).toContain('<a class="ui-tab" aria-current="page" href="/dashboard/obligations?view=active&amp;page=1">')
        expect(team).toContain('<a class="ui-tab" href="/dashboard/obligations?view=my&amp;page=1">')
    })

    it("keep the filters picked, and start the other tab on its first page", async () => {
        const row = tabs(await obligationsList([obligation()], { reach: "TEAM", view: "my", query: "status=PENDING&page=2" }))
        expect(row).toContain('href="/dashboard/obligations?status=PENDING&amp;page=1&amp;view=active"')
        expect(row).not.toContain("page=2")
    })

    it("the team's, with nobody on the team yet, says why and who can fix it", async () => {
        const html = await obligationsList([], { reach: "TEAM", view: "active" })
        expect(html).toContain("team_empty_title")
        expect(html).toContain("team_empty_body")
        expect(await obligationsList([], { reach: "TEAM", view: "my" })).not.toContain("team_empty_title")
    })

    it("aren't there for an Admin or an employee", async () => {
        expect(tabs(await obligationsList([obligation()], { reach: "COMPANY" }))).toBe("")
        expect(tabs(await obligationsList([obligation()], { sees: false, reach: null }))).toBe("")
    })
})

describe("how often an obligation recurs", () => {
    it("is in sentence case, as the list's other words are (DESIGN.md §3.4)", () => {
        for (const key of ["recurrence_one_time", "recurrence_daily", "recurrence_weekly", "recurrence_monthly", "recurrence_yearly"] as const) {
            const word = en[key]
            expect(word.slice(1), key).toBe(word.slice(1).toLowerCase())
        }
    })
})

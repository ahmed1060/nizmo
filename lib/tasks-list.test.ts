import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"

/**
 * The Tasks list on the building blocks (UI_PLAN.md §5 step 5): its page
 * header, a filter bar, and the tasks as a table on computers and cards on
 * phones (DESIGN.md §5.4), each with where it's done, who it's for, its
 * deadline, its points, its status and what to do next.
 */

const address = { query: "" }
const viewer = { reach: "COMPANY" as string | null, creates: true }
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, refresh: () => {} }),
    useSearchParams: () => new URLSearchParams(address.query),
    // Where the list is, for what's shown arriving (components/useArrivals.ts).
    usePathname: () => "/dashboard/tasks",
}))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => key }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: () => "Tasks" }) }))
vi.mock("@/lib/useCan", () => ({
    useCan: () => ({ can: (p: string) => p !== "tasks.create" || viewer.creates, scope: () => viewer.reach, companyWide: () => viewer.reach === "COMPANY" }),
}))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }))
// Its filters' own options aren't what's checked here.
vi.mock("@/components/DateRangePicker", () => ({ default: () => null }))
vi.mock("@/components/locations/usePlaceFilters", () => ({ usePlaceFilters: () => [] }))
vi.mock("@/components/lists/useNameFilter", () => ({ useNameFilter: () => [] }))

const NOW = Date.parse("2026-10-30T12:00:00Z")
const me = { id: "me", firstName: "Tarek", lastName: "Ali" }
const mona = { id: "u2", firstName: "Mona", lastName: "Adel" }
const task = (fields: object = {}) => ({
    id: "t1", title: "Fix the gate", status: "PENDING", difficulty: 3,
    deadline: "2026-11-02T09:00:00Z", createdAt: "2026-10-20T09:00:00Z", updatedAt: "2026-10-20T09:00:00Z",
    assignees: [mona], creator: { firstName: "Hana", lastName: "Said" }, memberCosts: null,
    client: { name: "Al Noor" }, place: { name: "Maadi branch", client: { name: "Al Noor" } }, location: null,
    ...fields,
})

async function tasksList(tasks: ReturnType<typeof task>[], { query = "", view = "active", reach = "COMPANY" as string | null, creates = true, inOtherView = 0 } = {}) {
    address.query = query
    viewer.reach = reach
    viewer.creates = creates
    const { default: TasksClient } = await import("@/app/(dashboard)/dashboard/tasks/TasksClient")
    return renderToStaticMarkup(h(TasksClient, { tasks, total: tasks.length, inOtherView, page: 1, totalPages: 1, currentUserId: me.id, view, now: NOW }))
}

describe("the Tasks list", () => {
    it("has the page header, with Create new task as its one primary button for whoever creates tasks", async () => {
        const html = await tasksList([task()])
        expect(html).toContain('class="ui-page-header"')
        expect(html).toContain("tasks_subtitle")
        const header = html.slice(html.indexOf('class="ui-page-header"'), html.indexOf("</header>"))
        expect(header).toContain('href="/dashboard/tasks/new"')
        expect(header).toContain("create_new_task")
        expect(html.match(/ui-btn-primary/g)?.length).toBe(1)
        expect(await tasksList([task()], { creates: false })).not.toContain("create_new_task")
    })

    it("lists each task as a table row and a phone card, its title linking to it, with where it's done", async () => {
        const html = await tasksList([task()])
        expect(html).toContain('<table class="ui-table">')
        expect(html).toContain('class="ui-list-card"')
        expect(html).toContain('href="/dashboard/tasks/t1"')
        expect(html).toContain("Al Noor - Maadi branch")
        // No points: they come from the rating (LATER_CHANGES_PLAN.md §7.6).
        expect(html).not.toContain("count_pts_other")
        expect(html).toContain("status_pending")
        // Not the old glass cards, nor their quick view.
        expect(html).not.toContain("glass-card")
        expect(html).not.toContain("title-button")
    })

    it("marks a task past its deadline and not yet done as overdue, in words", async () => {
        const late = await tasksList([task({ deadline: "2026-10-29T09:00:00Z", status: "IN_PROGRESS" })])
        expect(late).toContain('data-tone="overdue"')
        expect(late).toContain("ui_overdue")
        const done = await tasksList([task({ deadline: "2026-10-29T09:00:00Z", status: "COMPLETED" })])
        expect(done).not.toContain('data-tone="overdue"')
    })

    it("has what's due in the next seven days among them, and with what's overdue only while a link on Home asks for it (§7.74)", async () => {
        const week = await tasksList([task()], { query: "status=DUE_WEEK" })
        expect(week).toContain('<option value="DUE_WEEK" selected="">list_due_week')
        expect(week).not.toContain("list_due_week_or_late")
        expect(await tasksList([task()], { query: "status=DUE_WEEK_OR_LATE" })).toContain('<option value="DUE_WEEK_OR_LATE" selected="">')
    })

    it("says so to someone who sees only their own, whose bar has no status otherwise, and lets them clear it (§7.74)", async () => {
        const own = await tasksList([task({ assignees: [me] })], { reach: null, view: "my", query: "status=DUE_WEEK" })
        expect(own).toContain('<option value="DUE_WEEK" selected="">')
        expect(own).toContain("ui_reset_filters")
        expect(own).toContain('class="ui-filterbar-count"')
        expect(own).not.toContain("all_employees")
        expect(await tasksList([], { reach: null, view: "my", query: "status=DUE_WEEK" })).toContain("tasks_empty_filters")
    })

    it("has Overdue among the statuses, picked from the address (LATER_CHANGES_PLAN.md §7.73)", async () => {
        const html = await tasksList([task()], { query: "status=OVERDUE" })
        expect(html).toMatch(/<option value="OVERDUE"[^>]*>ui_overdue<\/option>/)
        expect(html).toContain('<option value="OVERDUE" selected="">')
        expect((await tasksList([], { query: "status=OVERDUE" }))).toContain("tasks_empty_filters")
    })

    it("says who assigned their own tasks, and who a task is for otherwise", async () => {
        const mine = await tasksList([task({ assignees: [me] })], { reach: null, view: "my" })
        expect(mine).toContain("assigned_by")
        expect(mine).toContain("Hana Said")
        const team = await tasksList([task()])
        expect(team).toContain("assignees_label")
        expect(team).toContain("Mona Adel")
    })

    it("offers starting a task to whoever it's for, and viewing it to anyone else", async () => {
        expect(await tasksList([task({ assignees: [me] })], { reach: null, view: "my" })).toContain("start_task")
        expect(await tasksList([task({ assignees: [me], status: "IN_PROGRESS" })], { reach: null, view: "my" })).toContain("continue_task")
        expect(await tasksList([task()])).toContain("view_task")
    })

    it("offers it on a phone's card too, where the table isn't shown (found by Codex on PR 118)", async () => {
        const cards = (html: string) => html.slice(html.indexOf('<ul class="ui-cards"'))
        const start = cards(await tasksList([task({ assignees: [me] })], { reach: null, view: "my" }))
        expect(start).toContain("start_task")
        expect(start).toContain('href="/dashboard/tasks/t1"')
        expect(cards(await tasksList([task({ assignees: [me], status: "IN_PROGRESS" })], { reach: null, view: "my" }))).toContain("continue_task")
        expect(cards(await tasksList([task()]))).toContain("view_task")
    })

    it("shows each assignee their own cost on a shared task", async () => {
        const html = await tasksList([task({ assignees: [me, mona], memberCosts: { me: 150 } })], { reach: null, view: "my" })
        expect(html).toContain("tasks_my_cost")
        expect(html).toContain("150.00")
    })

    it("gives an employee the search alone, and everyone else the filters", async () => {
        const own = await tasksList([task({ assignees: [me] })], { reach: null, view: "my" })
        expect(own).toContain('class="ui-panel ui-filterbar"')
        expect(own).not.toContain("ui-filterbar-toggle")
        const all = await tasksList([task()])
        expect(all).toContain("ui-filterbar-toggle")
        expect(all).toContain("all_employees")
        expect(all).toContain("all_statuses")
    })

    it("gives a Team Leader their tasks and their team's as tabs, keeping the filters", async () => {
        const html = await tasksList([task()], { reach: "TEAM", view: "active", query: "status=PENDING&view=active&page=2" })
        expect(html).toContain('class="ui-tablinks"')
        expect(html).toContain("my_tasks")
        expect(html).toContain("tasks_tab_team")
        expect(html).toContain('href="/dashboard/tasks?status=PENDING&amp;view=my&amp;page=1"')
        expect(html).toMatch(/aria-current="page"[^>]*>tasks_tab_team/)
        expect(await tasksList([task()])).not.toContain("ui-tablinks")
    })

    it("says it's narrowed to one's team, as a number on Home opened it, for whoever sees the company's (§7.74)", async () => {
        const html = await tasksList([task()], { query: "view=team&status=OVERDUE" })
        expect(html).not.toContain("ui-tablinks")
        expect(html).toContain("tasks_tab_team")
        expect(await tasksList([task()], { query: "status=OVERDUE" })).not.toContain("tasks_tab_team")
    })

    it("says why a Team Leader's team list is empty, and offers Reset when filters empty it", async () => {
        const team = await tasksList([], { reach: "TEAM", view: "active" })
        expect(team).toContain("team_empty_title")
        expect(team).toContain("team_empty_body")
        const filtered = await tasksList([], { query: "status=REJECTED" })
        expect(filtered).toContain("tasks_empty_filters")
        expect(filtered).toContain("ui_reset_filters")
        expect(await tasksList([])).toContain("tasks_empty")
    })
})

describe("the archive (UI_PLAN.md §4.9)", () => {
    const button = (html: string) => /<button[^>]*ui-archive-button[^>]*aria-pressed="(true|false)"[^>]*>|<button[^>]*aria-pressed="(true|false)"[^>]*ui-archive-button[^>]*>/.exec(html)
    const pressed = (html: string) => { const found = button(html); return found && (found[1] ?? found[2]) }
    const options = (html: string) => [...html.matchAll(/<option value="([^"]*)"/g)].map(m => m[1])

    it("has its button after the one that adds, for whoever adds or not, pressed while it shows", async () => {
        const list = await tasksList([task()])
        expect(list.indexOf("ui-archive-button")).toBeGreaterThan(list.indexOf('href="/dashboard/tasks/new"'))
        expect(pressed(list)).toBe("false")
        expect(pressed(await tasksList([task()], { query: "archive=1" }))).toBe("true")
        expect(pressed(await tasksList([task()], { creates: false }))).toBe("false")
        // The words under the title keep both lines' room, so nothing moves.
        for (const query of ["", "archive=1"]) {
            const html = await tasksList([task()], { query })
            for (const words of ["tasks_subtitle", "tasks_archive_subtitle", "work_archive"]) expect(html).toContain(words)
        }
    })

    it("shows on a status or a period only it has, as a number's link to completed work picks", async () => {
        for (const query of ["status=COMPLETED", "status=REJECTED", "completed=month"]) expect(pressed(await tasksList([task()], { query })), query).toBe("true")
        expect(pressed(await tasksList([task()], { query: "status=AWAITING_RATING" }))).toBe("false")
    })

    it("offers each view its own statuses and orders", async () => {
        const list = options(await tasksList([task()]))
        const archive = options(await tasksList([task()], { query: "archive=1" }))
        for (const value of ["AWAITING_RATING", "PENDING", "OVERDUE", "smart_asc"]) expect([list.includes(value), archive.includes(value)], value).toEqual([true, false])
        for (const value of ["COMPLETED", "REJECTED"]) expect([list.includes(value), archive.includes(value)], value).toEqual([false, true])
        expect(list).not.toContain("NOT_RATED_YET")
    })

    it("says a search with nothing here is in the other view, with the way to it", async () => {
        const inArchive = await tasksList([], { query: "search=gate", inOtherView: 3 })
        expect(inArchive).toContain("archive_list_no_results")
        expect(inArchive).toContain("archive_search")
        const inList = await tasksList([], { query: "search=gate&archive=1", inOtherView: 2 })
        expect(inList).toContain("archive_no_results")
        expect(inList).toContain("archive_search_list")
        // In neither, it's as before.
        expect(await tasksList([], { query: "search=gate" })).toContain("tasks_empty_filters")
        // Nothing left in the list, and work in the archive.
        expect(await tasksList([], { inOtherView: 2 })).toContain("archive_list_empty")
        expect(await tasksList([], { query: "archive=1" })).toContain("archive_empty")
    })
})

describe("a deadline", () => {
    it("lines up its digits with the rows above and below (web interface audit)", () => {
        const css = readFileSync("components/ui/ui.css", "utf8")
        const rule = css.slice(css.indexOf(".ui-due {"), css.indexOf("}", css.indexOf(".ui-due {")))
        expect(rule).toContain("font-variant-numeric: tabular-nums")
    })
})

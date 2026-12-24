import { beforeAll, beforeEach, describe, it, expect, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { en } from "./translations/en"
import { serializeAccess, type Bundle } from "./features/bundles"
import { withGrants } from "./permissions/test-actors"
import { encodeGrants } from "./permissions/grants"

/**
 * The dashboard, by what the company's package includes (DESIGN.md §5.5,
 * Page layout): a tile, a queue or a section of a module it doesn't include
 * isn't there, and what it would have counted isn't read. It showed a
 * company without HR its bonuses, deductions and day off credit, and one
 * without Company Management its tasks and obligations, with Create new
 * task in its header.
 */

const state = vi.hoisted(() => ({
    session: null as unknown,
    read: [] as string[],
    payWhere: null as unknown,
    expiryCounts: { soon: 0, expired: 0 },
    requests: 3,
    late: [] as unknown[],
    getsReports: false,
}))

vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("next/navigation", async importOriginal => ({
    ...await importOriginal<typeof import("next/navigation")>(),
    redirect: (path: string) => { throw new Error(`Redirect to ${path}`) },
}))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("next/headers", () => ({
    cookies: async () => ({ get: (name: string) => (name === "NEXT_LOCALE" ? { value: "en" } : undefined) }),
    headers: async () => ({ get: () => null }),
}))
// An overdue row says so in words.
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => (en as Record<string, string>)[key] ?? key }) }))
vi.mock("@/components/AccessDenied", () => ({ default: () => null }))
vi.mock("@/lib/services/company.service", () => ({ CompanyService: { getBranding: async () => null } }))
// Who the company reports go to is their own (lib/company-reports.test.ts).
vi.mock("@/lib/services/company-report.service", () => ({ CompanyReportService: { reads: async () => state.getsReports } }))
// What waits under Requests: which kinds, and in which package, is the feed's own (lib/requests-page.test.ts).
vi.mock("@/lib/requests/feed", () => ({
    tabsFor: (v: { role?: string }) => ({ mine: true, review: v.role === "ADMIN" }),
    waitingForReview: async () => { state.read.push("requests.waiting"); return state.requests },
}))
// Each read, by its table and kind, so what isn't read can be told.
vi.mock("@/lib/prisma", () => {
    const read = (name: string, answer: unknown) => async () => { state.read.push(name); return answer }
    return {
        prisma: {
            $queryRaw: async () => {
                state.read.push("records.expiryAlertCounts")
                return [state.expiryCounts]
            },
            task: {
                groupBy: read("task.groupBy", [{ status: "COMPLETED", _count: 2 }, { status: "PENDING_CONFIRMATION", _count: 1 }]),
                findMany: async () => { state.read.push("task.findMany"); return state.late },
                count: read("task.count", 1),
            },
            taskRequest: { count: read("taskRequest.count", 2) },
            expense: { count: read("expense.count", 5) },
            clientExpense: { count: read("clientExpense.count", 6) },
            clientFeeSchedule: { count: read("clientFeeSchedule.count", 0) },
            faceReview: { count: read("faceReview.count", 0) },
            salaryRecord: {
                aggregate: async (args: { where: unknown }) => { state.read.push("salaryRecord.aggregate"); state.payWhere = args.where; return { _sum: { bonusDays: 1, deductions: 2 } } },
                findUnique: read("salaryRecord.findUnique", { bonusDays: 1, deductions: 2 }),
            },
            dayOffRequest: {
                findFirst: read("dayOffRequest.findFirst", { id: "d1", type: "CASUAL", status: "PENDING", date: new Date("2026-11-10T00:00:00Z"), endDate: null }),
            },
            obligation: { findMany: read("obligation.findMany", []), count: read("obligation.count", 0) },
            user: { findUnique: read("user.findUnique", { dayOffCredit: 15, baseDayOffCredit: 21 }) },
            company: { findUnique: read("company.findUnique", null) },
            systemSettings: { findUnique: read("systemSettings.findUnique", null) },
            // Ratings this month (LATER_CHANGES_PLAN.md §7.6): none.
            workRating: { findMany: read("workRating.findMany", []) },
        },
    }
})

type Who = "ADMIN" | "TEAM_LEADER" | "EMPLOYEE"
const ids: Record<Who, string> = { ADMIN: "a1", TEAM_LEADER: "t1", EMPLOYEE: "e1" }
/** Someone at a company whose package is these bundles; none given is a company with no package, which has everything. */
const at = (who: Who, ...bundles: Bundle[]) => ({
    user: {
        ...withGrants({ id: ids[who], role: who, companyId: "c1" }),
        firstName: "Amal",
        ...(bundles.length ? { featureAccess: serializeAccess({ unrestricted: false, bundles: new Set(bundles) }) } : {}),
    },
})

async function home(session: unknown) {
    state.session = session
    state.read = []
    const { default: DashboardPage } = await import("@/app/(dashboard)/dashboard/page")
    return renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({}) }))
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const tile = (label: string) => new RegExp(`<dt>(?:<a [^>]*>)?${esc(label)}(?:</a>)?</dt>`)
const section = (title: string) => `<h2 class="ui-section-title">${title}</h2>`
/** The one line a card has, such as the month's bonuses and deductions. */
const line = (title: string) => `<h2 class="ui-line-card-title">${title}</h2>`
const LATE = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `Late ${i}`, deadline: new Date(Date.UTC(2026, 10, 10 + i)), extendedTo: null, assignees: [], formerAssignees: [] }))

beforeAll(async () => {
    await import("@/app/(dashboard)/dashboard/page")
}, 120000)
beforeEach(() => {
    state.read = []
    state.expiryCounts = { soon: 0, expired: 0 }
    state.requests = 3
    state.late = []
    state.getsReports = false
})

describe("the dashboard without a signed-in person (§7.30)", () => {
    it.each([null, {}, { user: { name: "Expired viewer" } }])("sends %j to sign in before reading dashboard data", async session => {
        state.session = session
        const { default: DashboardPage } = await import("@/app/(dashboard)/dashboard/page")
        await expect(DashboardPage({ searchParams: Promise.resolve({ company: "Any company" }) }))
            .rejects.toThrow("Redirect to /api/auth/ended")
        expect(state.read).toEqual([])
    })
})

describe("the company reports' button (§7.73)", () => {
    it("is the header's last, for whoever the reports go to, in any package that has something for them", async () => {
        expect(await home(at("ADMIN"))).not.toContain(en.company_reports)
        state.getsReports = true
        for (const session of [at("ADMIN"), at("ADMIN", "HR"), at("ADMIN", "COMPANY_MANAGEMENT")]) {
            const header = (await home(session)).match(/<header[^]*?<\/header>/)![0]
            expect(header).toMatch(new RegExp(`${esc(en.company_reports)}</button></div></header>$`))
        }
    })
})

describe("the overview, for whoever sees others' tasks", () => {
    it("has every part where the package includes both", async () => {
        for (const session of [at("ADMIN"), at("ADMIN", "COMPANY_MANAGEMENT", "HR")]) {
            const html = await home(session)
            expect(html).toContain('href="/dashboard/tasks/new"')
            for (const label of [en.pending_task_reviews, en.task_requests, en.home_employee_requests, en.home_employee_expenses, en.client_expenses_title]) {
                expect(html).toMatch(tile(label))
            }
            expect(html).toContain(line(en.home_pay_month))
            expect(html).toContain(line(en.home_overdue_work))
            expect(html).toContain(section(en.home_task_status))
        }
    })

    it("has no bonuses or deductions where the package hasn't HR, and doesn't read them", async () => {
        const html = await home(at("ADMIN", "COMPANY_MANAGEMENT"))
        expect(html).not.toContain(line(en.home_pay_month))
        // The rest stays.
        expect(html).toMatch(tile(en.pending_task_reviews))
        expect(html).toMatch(tile(en.home_employee_requests))
        expect(state.read).not.toContain("salaryRecord.aggregate")
    })

    it("has no tasks where the package hasn't Company Management, and doesn't read them", async () => {
        const html = await home(at("ADMIN", "HR"))
        expect(html).not.toContain('href="/dashboard/tasks/new"')
        expect(html).not.toMatch(tile(en.pending_task_reviews))
        expect(html).not.toMatch(tile(en.task_requests))
        expect(html).not.toContain(en.home_overdue_work)
        expect(html).not.toContain(section(en.home_task_status))
        // The rest stays: adding someone is Core, pay and leave are HR's.
        expect(html).toContain('href="/dashboard/employees/new"')
        expect(html).toContain(line(en.home_pay_month))
        expect(html).toMatch(tile(en.home_employee_requests))
        for (const read of ["task.groupBy", "task.findMany", "task.count", "taskRequest.count", "obligation.findMany"]) expect(state.read).not.toContain(read)
        // Nor ratings, which are of tasks and obligations (LATER_CHANGES_PLAN.md §7.6).
        expect(state.read).not.toContain("workRating.findMany")
    })

    it("leaves out a queue section with nothing left in it", async () => {
        // A Team Leader decides neither leave nor name changes, so what they
        // decide is all Company Management's.
        const leader = await home(at("TEAM_LEADER", "HR"))
        expect(leader).not.toContain(en.home_needs_decision)
        expect(await home(at("TEAM_LEADER", "COMPANY_MANAGEMENT"))).toContain(section(en.home_needs_decision))
    })

    it("has no tile for a queue with none waiting, and says so in one line where every one is empty", async () => {
        const html = await home(at("ADMIN"))
        // None waits in these.
        for (const label of [en.obligation_approvals, en.client_fees_title, en.home_face_photos]) expect(html).not.toMatch(tile(label))
        state.requests = 0
        const { prisma } = await import("@/lib/prisma") as any
        const counts = [prisma.task, prisma.taskRequest, prisma.expense, prisma.clientExpense]
        const before = counts.map(table => table.count)
        for (const table of counts) table.count = async () => 0
        try {
            const quiet = await home(at("ADMIN"))
            expect(quiet).toContain(line(en.home_needs_decision))
            expect(quiet).toContain(en.home_needs_decision_none)
        } finally {
            counts.forEach((table, i) => { table.count = before[i] })
        }
    })

    it("shows how many are overdue, the oldest three, and the way to them all", async () => {
        state.late = LATE(5)
        const html = await home(at("ADMIN"))
        expect(html).toContain(`<h2 class="ui-section-title">${en.overdue_tasks} <span class="ui-section-count">5</span></h2>`)
        expect(html).toContain('href="/dashboard/tasks?status=OVERDUE"')
        for (const n of [0, 1, 2]) expect(html).toContain(`href="/dashboard/tasks/t${n}"`)
        expect(html).not.toContain('href="/dashboard/tasks/t3"')
        // No obligation is overdue, so there's no empty box for them.
        expect(html).not.toContain(en.home_overdue_obligations)
    })

    it("puts what needs a decision and what's late first, then records, performance and the money", async () => {
        state.late = LATE(1)
        state.expiryCounts = { soon: 2, expired: 1 }
        const html = await home(at("ADMIN"))
        const order = [en.home_needs_decision, en.overdue_tasks, en.home_client_records, en.home_task_status, en.home_pay_month].map(title => html.indexOf(`>${title}`))
        expect(order).toEqual([...order].sort((a, b) => a - b))
        expect(order[0]).toBeGreaterThan(-1)
    })
})

describe("one's own dashboard", () => {
    it("has every part where the package includes both", async () => {
        for (const session of [at("EMPLOYEE"), at("EMPLOYEE", "COMPANY_MANAGEMENT", "HR")]) {
            const html = await home(session)
            for (const label of [en.overall_progress, en.bonus, en.payroll_deductions]) expect(html).toMatch(tile(label))
            for (const title of [en.task_distribution, en.credit_overview, en.due_this_week, en.my_day_off_request]) expect(html).toContain(section(title))
            expect(html).toContain(en.no_obligations_assigned)
        }
    })

    it("has no pay or day off where the package hasn't HR, and doesn't read them", async () => {
        const html = await home(at("EMPLOYEE", "COMPANY_MANAGEMENT"))
        expect(html).not.toMatch(tile(en.bonus))
        expect(html).not.toMatch(tile(en.payroll_deductions))
        expect(html).not.toContain(section(en.credit_overview))
        expect(html).not.toContain(section(en.my_day_off_request))
        // The rest stays.
        expect(html).toMatch(tile(en.overall_progress))
        expect(html).toContain(section(en.task_distribution))
        expect(html).toContain(section(en.due_this_week))
        expect(html).toContain(en.no_obligations_assigned)
        for (const read of ["salaryRecord.findUnique", "user.findUnique", "dayOffRequest.findFirst"]) expect(state.read).not.toContain(read)
    })

    it("has no tasks or obligations where the package hasn't Company Management, and doesn't read them", async () => {
        const html = await home(at("EMPLOYEE", "HR"))
        expect(html).not.toMatch(tile(en.overall_progress))
        expect(html).not.toContain(section(en.task_distribution))
        expect(html).not.toContain(section(en.due_this_week))
        expect(html).not.toContain(en.no_obligations_assigned)
        // The rest stays.
        expect(html).toMatch(tile(en.bonus))
        expect(html).toMatch(tile(en.payroll_deductions))
        expect(html).toContain(section(en.credit_overview))
        expect(html).toContain(section(en.my_day_off_request))
        for (const read of ["task.groupBy", "task.findMany", "obligation.findMany"]) expect(state.read).not.toContain(read)
    })
})

// A company may give any role a permission the home page reads (production,
// 28 Nov): an Employee role given View tasks for the company was shown the
// Admin overview, with the company's bonuses and deductions and Create new
// task. The overview is for whoever manages others; each part of it asks for
// its own permission.
describe("a role the company changed", () => {
    const custom = (role: Who, grants: Record<string, string>) => ({
        user: { id: ids[role], role, companyId: "c1", firstName: "Amal", grants: encodeGrants(grants as any) },
    })

    it("links to both expiry states only for someone who can view Records", async () => {
        state.expiryCounts = { soon: 2, expired: 1 }
        const allowed = await home(custom("EMPLOYEE", { "records.view": "COMPANY" }))
        expect(allowed).toContain(line(en.home_client_records))
        expect(allowed).toContain('href="/dashboard/records?expiry=alert-soon"')
        expect(allowed).toContain('href="/dashboard/records?expiry=alert-expired"')
        expect(state.read).toContain("records.expiryAlertCounts")

        const denied = await home(custom("EMPLOYEE", { "tasks.view": "OWN" }))
        expect(denied).not.toContain(en.home_client_records)
        expect(state.read).not.toContain("records.expiryAlertCounts")
    })

    it("an Employee who may view the company's tasks still has their own dashboard", async () => {
        const html = await home(custom("EMPLOYEE", { "tasks.view": "COMPANY", "records.view": "COMPANY", "dayoff.request": "OWN" }))
        // One's own, by its own tiles: both greet by name (§7.74).
        expect(html).toMatch(tile(en.overall_progress))
        expect(html).toContain(en.hello_name.replace("{name}", "Amal"))
        expect(html).not.toContain(line(en.home_pay_month))
        expect(html).not.toContain('href="/dashboard/tasks/new"')
        expect(state.read).not.toContain("salaryRecord.aggregate")
        // Their own pay, as on anyone's own dashboard.
        expect(html).toMatch(tile(en.bonus))
        // What it counts is their own tasks, and so is what it opens (review on PR 458).
        const tasksLinks = [...html.matchAll(/href="(\/dashboard\/tasks[^"]*)"/g)].map(m => m[1].replace(/&amp;/g, "&"))
        expect(tasksLinks.length).toBeGreaterThan(0)
        for (const href of tasksLinks) expect(href).toMatch(/^\/dashboard\/tasks\?view=my(&|$)/)
    })

    it("an overview's task links still open the tasks it counts", async () => {
        const html = await home(at("ADMIN"))
        expect(html).toContain('href="/dashboard/tasks?status=PENDING_CONFIRMATION"')
        expect(html).not.toContain("view=my")
    })

    it("someone who reviews tasks has the overview, but Create new task only if they may create one", async () => {
        const html = await home(custom("TEAM_LEADER", { "tasks.view": "TEAM", "tasks.review": "TEAM", "employees.view": "TEAM" }))
        expect(html).toContain(section(en.home_task_status))
        expect(html).toMatch(tile(en.pending_task_reviews))
        expect(html).not.toContain('href="/dashboard/tasks/new"')
        const creator = await home(custom("TEAM_LEADER", { "tasks.view": "TEAM", "tasks.create": "TEAM", "locations.view": "COMPANY", "employees.view": "TEAM" }))
        expect(creator).toContain('href="/dashboard/tasks/new"')
    })

    it("someone who may view the company's tasks and people, but only their team's salaries, sees only their team's bonuses and deductions", async () => {
        const html = await home(custom("TEAM_LEADER", { "tasks.view": "COMPANY", "employees.view": "COMPANY", "salary.view": "TEAM" }))
        expect(html).toContain(line(en.home_pay_month))
        expect(state.payWhere).toEqual({ month: expect.any(Number), year: expect.any(Number), user: { companyId: "c1", OR: [{ teamLeaderId: "t1" }, { id: "t1" }] } })
    })

    it("someone who sees others but not their salaries has no one's bonuses (the owner, 29 Nov)", async () => {
        for (const session of [at("TEAM_LEADER"), custom("TEAM_LEADER", { "tasks.view": "COMPANY", "employees.view": "COMPANY" })]) {
            const html = await home(session)
            // Still the overview: only the pay goes.
            expect(html).toContain(section(en.home_task_status))
            expect(html).not.toContain(line(en.home_pay_month))
            expect(state.read).not.toContain("salaryRecord.aggregate")
        }
    })

    it("someone who may view tasks but sees nobody else has no one's bonuses", async () => {
        const html = await home(custom("TEAM_LEADER", { "tasks.view": "COMPANY", "tasks.review": "COMPANY" }))
        expect(html).toContain(section(en.home_task_status))
        expect(html).not.toContain(line(en.home_pay_month))
        expect(state.read).not.toContain("salaryRecord.aggregate")
    })
})

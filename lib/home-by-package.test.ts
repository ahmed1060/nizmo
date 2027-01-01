import { beforeAll, beforeEach, describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { renderToStaticMarkup } from "react-dom/server"
import { en } from "./translations/en"
import { serializeAccess, type Bundle } from "./features/bundles"
import { changedRole, withGrants } from "./permissions/test-actors"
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
    attendance: { own: null, team: null } as { own: unknown; team: unknown },
    late: [] as unknown[],
    getsReports: false,
    newReports: [] as string[],
    mine: { late: [] as unknown[], week: [] as unknown[] },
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
vi.mock("@/lib/services/company-report.service", () => ({ CompanyReportService: { reads: async () => state.getsReports, unopened: async () => state.newReports } }))
// What waits under Requests: which kinds, and in which package, is the feed's own (lib/requests-page.test.ts).
vi.mock("@/lib/requests/feed", () => ({
    decidesRequests: (v: { role?: string }) => v.role === "ADMIN",
    waitingForReview: async () => { state.read.push("requests.waiting"); return state.requests },
}))
// How each day is read is its own (lib/attendance-today.test.ts).
vi.mock("@/lib/services/attendance-today.service", () => ({ attendanceToday: async () => { state.read.push("attendanceToday"); return state.attendance } }))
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
                // One's own, asked for by id, apart from everyone's.
                findMany: async ({ where }: { where: unknown }) => {
                    state.read.push("task.findMany")
                    const asked = JSON.stringify(where)
                    return asked.includes('"assignees":{"some":{"id":') ? asked.includes('"gte"') ? state.mine.week : state.mine.late : state.late
                },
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
            // Days carried in from last year (LATER_CHANGES_PLAN.md §7.82): none.
            dayOffCreditSnapshot: { findUnique: read("dayOffCreditSnapshot.findUnique", null) },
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
/** The month's bonuses and deductions, its title the way to the payroll or one's own salary, for whoever has one. */
const payLine = (title: string, href = "") => new RegExp(`<h2 class="ui-line-card-title">${href ? `<a [^>]*href="${esc(href)}"[^>]*>` : "(?:<a [^>]*>)?"}${esc(title)}(?:</a>)?</h2>`)
const LATE = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `Late ${i}`, deadline: new Date(Date.UTC(2026, 10, 10 + i)), extendedTo: null, assignees: [], formerAssignees: [] }))

beforeAll(async () => {
    await import("@/app/(dashboard)/dashboard/page")
}, 120000)
beforeEach(() => {
    state.read = []
    state.expiryCounts = { soon: 0, expired: 0 }
    state.requests = 3
    state.attendance = { own: null, team: null }
    state.late = []
    state.getsReports = false
    state.newReports = []
    state.mine = { late: [], week: [] }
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

    it("has a red dot, said to a screen reader too, while the week's or the month's isn't opened", async () => {
        state.getsReports = true
        expect(await home(at("ADMIN"))).not.toContain("ui-new-dot")
        for (const kinds of [["WEEKLY"], ["MONTHLY"], ["WEEKLY", "MONTHLY"]]) {
            state.newReports = kinds
            expect(await home(at("ADMIN"))).toContain(`${en.company_reports}<span class="ui-new-dot"><span class="ui-visually-hidden">${en.company_reports_new}</span></span></button>`)
        }
    })

    it("is there whatever sections their role's Home has (§7.74)", async () => {
        state.getsReports = true
        const html = await home({ user: { id: ids.ADMIN, role: "ADMIN", companyId: "c1", firstName: "Amal", grants: encodeGrants({ "tasks.view": "COMPANY", "tasks.review": "COMPANY" } as any) } })
        expect(html).toContain(en.company_reports)
        expect(html).not.toContain("ui-section-title")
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
            expect(html).toMatch(payLine(en.home_pay_month))
            expect(html).toContain(line(en.home_overdue_work))
            expect(html).toContain(section(en.home_task_status))
        }
    })

    it("has no bonuses or deductions where the package hasn't HR, and doesn't read them", async () => {
        const html = await home(at("ADMIN", "COMPANY_MANAGEMENT"))
        expect(html).not.toMatch(payLine(en.home_pay_month))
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
        expect(html).toMatch(payLine(en.home_pay_month))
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

    it("says what's overdue by the company's day, not the server's", async () => {
        // Half past midnight on the 11th in Cairo.
        state.late = [{ ...LATE(1)[0], deadline: new Date("2026-11-10T22:30:00Z") }]
        expect(await home(at("ADMIN"))).toContain("11 Nov 2026")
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
            for (const title of [en.home_overdue_work, en.home_my_week]) expect(html).toContain(line(title))
            expect(html).toMatch(payLine(en.home_my_pay_month))
            for (const title of [en.task_distribution, en.credit_overview]) expect(html).toContain(section(title))
            expect(html).toContain(en.home_latest_day_off.replace("{type}", en.casual_day_off))
        }
    })

    it("has no pay or day off where the package hasn't HR, and doesn't read them", async () => {
        const html = await home(at("EMPLOYEE", "COMPANY_MANAGEMENT"))
        expect(html).not.toMatch(payLine(en.home_my_pay_month))
        expect(html).not.toContain(section(en.credit_overview))
        expect(html).not.toContain(en.casual_day_off)
        // The rest stays.
        expect(html).toContain(section(en.task_distribution))
        expect(html).toContain(line(en.home_my_week))
        for (const read of ["salaryRecord.findUnique", "user.findUnique", "dayOffRequest.findFirst"]) expect(state.read).not.toContain(read)
    })

    it("has no tasks or obligations where the package hasn't Company Management, and doesn't read them", async () => {
        const html = await home(at("EMPLOYEE", "HR"))
        expect(html).not.toContain(section(en.task_distribution))
        expect(html).not.toContain(en.home_my_week)
        expect(html).not.toContain(en.home_overdue_work)
        // The rest stays.
        expect(html).toMatch(payLine(en.home_my_pay_month))
        expect(html).toContain(section(en.credit_overview))
        for (const read of ["task.groupBy", "task.findMany", "obligation.findMany"]) expect(state.read).not.toContain(read)
    })

    it("has their own overdue, however far they may see, then their week, before how they did", async () => {
        state.late = LATE(5)
        state.mine = { late: LATE(4).map(t => ({ ...t, title: `Mine ${t.id}`, status: "PENDING" })), week: [{ ...LATE(1)[0], id: "w1", title: "This week", status: "IN_PROGRESS", deadline: new Date(Date.now() + 864e5) }] }
        const html = await home({ user: { id: "e1", role: "EMPLOYEE", companyId: "c1", firstName: "Amal", grants: changedRole("EMPLOYEE", { "tasks.view": "COMPANY", "dayoff.request": "OWN" }) } })
        expect(html).toContain('<span class="ui-section-count">4</span>')
        expect(html).toContain('href="/dashboard/tasks?employeeId=e1&amp;status=OVERDUE"')
        expect(html).not.toContain("Late 0")
        const order = [en.overdue_tasks, en.home_my_week, en.task_distribution, en.credit_overview, en.home_my_pay_month].map(title => html.indexOf(`>${title}`))
        expect(order).toEqual([...order].sort((a, b) => a - b))
        expect(order[0]).toBeGreaterThan(-1)
        // Overdue is said once, above.
        expect(html.match(/Mine t0/g)).toHaveLength(1)
        expect(html).toContain("This week")
    })
})

describe("today's attendance (the owner, 24 December)", () => {
    it("is one's own punch first of all, opening that day's punches", async () => {
        state.attendance.own = { state: "LATE", arrived: "2026-12-24T09:20:00", left: null, lateMinutes: 20 }
        const html = await home(at("EMPLOYEE"))
        expect(html).toContain(`href="/dashboard/attendance?tab=punches&amp;year=2026&amp;month=12&amp;day=24">`)
        expect(html).toMatch(new RegExp(`${en.home_punch_arrived}: <strong>9:20\\s*am</strong>`, "i"))
        expect(html).toContain(`${en.home_punch_left}: <strong>—</strong>`)
        expect(html).toContain('<span class="ui-badge ui-badge-waiting">Late: 20 minutes</span>')
        expect(html.indexOf(en.home_punch)).toBeLessThan(html.indexOf(en.home_overdue_work))
        // Whoever sees others' has everyone's punches there, so theirs are picked out.
        expect(await home(at("ADMIN"))).toContain('href="/dashboard/attendance?tab=punches&amp;year=2026&amp;month=12&amp;day=24&amp;punchesOf=a1">')
        // A night shift left in the morning is on two days' punches, and whole on Days (Codex on PR 674).
        state.attendance.own = { state: "ON_TIME", arrived: "2026-12-31T22:00:00", left: "2027-01-01T06:00:00", lateMinutes: 0 }
        expect(await home(at("EMPLOYEE"))).toContain('href="/dashboard/attendance?tab=days&amp;year=2026&amp;month=12">')
        expect(await home(at("ADMIN"))).toContain('href="/dashboard/attendance?tab=days&amp;year=2026&amp;month=12&amp;daysOf=a1">')
    })

    it("has no times before the first punch, and isn't there for someone with no attendance, as an owner", async () => {
        state.attendance.own = { state: "NONE", arrived: null, left: null, lateMinutes: 0 }
        const html = await home(at("EMPLOYEE"))
        expect(html).toContain(en.home_punch_none)
        expect(html).not.toContain(`${en.home_punch_arrived}:`)
        state.attendance.own = null
        expect(await home(at("ADMIN"))).not.toContain(en.home_punch)
    })

    it("is one line of how many came, for whoever sees others', each number a button that opens its names", async () => {
        state.attendance.team = { came: 14, onLeave: 1, onMission: 0, notYet: 3 }
        const html = await home(at("ADMIN"))
        expect(html).toContain(line(en.home_attendance_today))
        for (const words of [`${en.home_attendance_came} 14`, `${en.audit_value_LEAVE} 1`, `${en.home_attendance_not_yet} 3`]) expect(html).toContain(words)
        expect(html).not.toContain(en.audit_value_MISSION)
        expect(html.match(/<button type="button" class="ui-line-card-link" aria-haspopup="dialog">/g)).toHaveLength(3)
        // Counted for their team alone, its way to the punches opens the team's (review on PR 615).
        expect(readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8")).toContain("if (shows.attendance === 'TEAM' && !scopesToTeam(viewer, 'attendance.view_team')) punches.set('punchesOf', 'team')")
        state.attendance.team = { came: 0, onLeave: 0, onMission: 0, notYet: 0 }
        expect(await home(at("ADMIN"))).toContain(en.home_attendance_nobody)
    })

    it("isn't read where the package hasn't Attendance", async () => {
        await home(at("ADMIN", "COMPANY_MANAGEMENT", "HR"))
        expect(state.read).not.toContain("attendanceToday")
    })
})

describe("one's own work, for whoever manages others", () => {
    it("is their week, their own overdue first, and how many more there are", async () => {
        state.late = LATE(2)
        state.mine = { late: LATE(5).map(t => ({ ...t, title: `Mine ${t.id}`, status: "PENDING" })), week: [] }
        const html = await home(at("TEAM_LEADER"))
        expect(html).toContain(section(en.home_my_week))
        for (const n of [0, 1, 2]) expect(html).toContain(`Mine t${n}`)
        expect(html).not.toContain("Mine t3")
        expect(html).toContain(en.home_my_week_more_late.replace("{count}", "2"))
        // Both lists hold it, so each has its link.
        // Opening what's here of it, their overdue among it (the owner, 27 December).
        expect(html).toContain('href="/dashboard/tasks?view=my&amp;status=DUE_WEEK_OR_LATE"')
        expect(html).toContain('href="/dashboard/obligations?status=DUE_WEEK_OR_LATE"')
        // With none of theirs overdue, what's due in the week alone.
        state.mine = { late: [], week: [{ ...LATE(1)[0], status: "PENDING" }] }
        expect(await home(at("TEAM_LEADER"))).toContain('href="/dashboard/tasks?view=my&amp;status=DUE_WEEK"')
    })

    it("isn't there with none of their own", async () => {
        for (const who of ["ADMIN", "TEAM_LEADER"] as const) expect(await home(at(who))).not.toContain(en.home_my_week)
    })

    it("has their leave where their role's Home does, as a Team Leader's and not an Admin's", async () => {
        expect(await home(at("TEAM_LEADER"))).toContain(section(en.credit_overview))
        expect(await home(at("ADMIN"))).not.toContain(section(en.credit_overview))
        expect(state.read).not.toContain("dayOffRequest.findFirst")
    })

    it("has their own bonuses and deductions, named as theirs, where they don't see others'", async () => {
        const leader = await home(at("TEAM_LEADER"))
        expect(leader).toMatch(payLine(en.home_my_pay_month, "/dashboard/employees/t1/history?tab=salary"))
        expect(leader).not.toMatch(payLine(en.home_pay_month))
        const admin = await home(at("ADMIN"))
        const now = new Date()
        expect(admin).toMatch(payLine(en.home_pay_month, `/dashboard/payroll?year=${now.getFullYear()}&amp;month=${now.getMonth() + 1}`))
        expect(admin).not.toMatch(payLine(en.home_my_pay_month))
    })
})

// A company may give any role a permission the home page reads (production,
// 28 Nov): an Employee role given View tasks for the company was shown the
// Admin overview, with the company's bonuses and deductions and Create new
// task. The overview is for whoever manages others; each part of it asks for
// its own permission.
describe("a role the company changed", () => {
    const custom = (role: Who, grants: Record<string, string>) => ({
        user: { id: ids[role], role, companyId: "c1", firstName: "Amal", grants: changedRole(role, grants) },
    })

    it("links to both expiry states only for someone who can view Records", async () => {
        state.expiryCounts = { soon: 2, expired: 1 }
        const allowed = await home(custom("EMPLOYEE", { "records.view": "COMPANY", "dashboard.records": "COMPANY" }))
        expect(allowed).toContain(line(en.home_client_records))
        expect(allowed).toContain('href="/dashboard/records?expiry=soon"')
        expect(allowed).toContain('href="/dashboard/records?expiry=expired"')
        expect(state.read).toContain("records.expiryAlertCounts")

        const denied = await home(custom("EMPLOYEE", { "dashboard.records": "COMPANY" }))
        expect(denied).not.toContain(en.home_client_records)
        expect(state.read).not.toContain("records.expiryAlertCounts")
    })

    it("an Employee who may view the company's tasks still has their own dashboard", async () => {
        const html = await home(custom("EMPLOYEE", { "tasks.view": "COMPANY", "records.view": "COMPANY", "dayoff.request": "OWN" }))
        // One's own, by its own donut: both greet by name (§7.74).
        expect(html).toContain(section(en.task_distribution))
        expect(html).toContain(en.hello_name.replace("{name}", "Amal"))
        expect(html).not.toMatch(payLine(en.home_pay_month))
        expect(html).not.toContain('href="/dashboard/tasks/new"')
        expect(state.read).not.toContain("salaryRecord.aggregate")
        // Their own pay, as on anyone's own dashboard.
        expect(html).toMatch(payLine(en.home_my_pay_month))
        // What it counts is their own tasks, and so is what it opens (review on PR 458).
        const tasksLinks = [...html.matchAll(/href="(\/dashboard\/tasks[^"]*)"/g)].map(m => m[1].replace(/&amp;/g, "&"))
        expect(tasksLinks.length).toBeGreaterThan(0)
        for (const href of tasksLinks) expect(href).toMatch(/^\/dashboard\/tasks\?employeeId=e1(&|$)/)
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
        const html = await home(custom("TEAM_LEADER", { "tasks.view": "COMPANY", "employees.view": "COMPANY", "salary.view": "TEAM", "dashboard.pay": "COMPANY" }))
        expect(html).toMatch(payLine(en.home_pay_month))
        expect(state.payWhere).toEqual({ month: expect.any(Number), year: expect.any(Number), user: { companyId: "c1", OR: [{ teamLeaderId: "t1" }, { id: "t1" }] } })
    })

    it("someone who sees others but not their salaries has no one's bonuses (the owner, 29 Nov)", async () => {
        for (const session of [at("TEAM_LEADER"), custom("TEAM_LEADER", { "tasks.view": "COMPANY", "employees.view": "COMPANY" })]) {
            const html = await home(session)
            // Still the overview: only the pay goes.
            expect(html).toContain(section(en.home_task_status))
            expect(html).not.toMatch(payLine(en.home_pay_month))
            expect(state.read).not.toContain("salaryRecord.aggregate")
        }
    })

    it("someone who may view tasks but sees nobody else has no one's bonuses", async () => {
        const html = await home(custom("TEAM_LEADER", { "tasks.view": "COMPANY", "tasks.review": "COMPANY" }))
        expect(html).toContain(section(en.home_task_status))
        expect(html).not.toMatch(payLine(en.home_pay_month))
        expect(state.read).not.toContain("salaryRecord.aggregate")
    })
})

// Which sections a role's Home has, and how far each counts, is the role's
// own (LATER_CHANGES_PLAN.md §7.74), never its name's.
describe("a role's own Home", () => {
    const role = (grants: Record<string, string>, who: Who = "EMPLOYEE") => ({
        user: { id: ids[who], role: who, companyId: "c1", firstName: "Amal", grants: encodeGrants(grants as any) },
    })
    const SEES_ALL = { "tasks.view": "COMPANY", "obligations.view": "COMPANY", "tasks.review": "COMPANY", "records.view": "COMPANY", "salary.view": "COMPANY", "employees.view": "COMPANY" }

    it("has only the sections picked, and reads nothing for the others, whatever the role may see", async () => {
        state.expiryCounts = { soon: 2, expired: 1 }
        const html = await home(role({ ...SEES_ALL, "dashboard.task_status": "COMPANY" }))
        expect(html).toContain(section(en.home_task_status))
        for (const words of [en.home_needs_decision, en.home_overdue_work, en.home_my_week, en.home_client_records, en.home_pay_month, en.home_my_pay_month, en.credit_overview]) expect(html).not.toContain(words)
        expect(state.read.filter(read => read !== "systemSettings.findUnique" && read !== "company.findUnique")).toEqual(["task.groupBy", "task.count"])
    })

    it("greets, and nothing more, with none picked", async () => {
        const html = await home(role(SEES_ALL))
        expect(html).toContain(en.hello_name.replace("{name}", "Amal"))
        expect(html).not.toContain("ui-section-title")
        expect(html).not.toContain("ui-line-card-title")
    })

    it("counts the team's alone where that's picked, though the role sees the company's, and opens those", async () => {
        const html = await home(role({ ...SEES_ALL, "dashboard.task_status": "TEAM", "dashboard.pay": "TEAM", "dashboard.decisions": "TEAM" }))
        expect(html).toContain('href="/dashboard/tasks?view=team&amp;status=PENDING_CONFIRMATION"')
        expect(html).not.toContain('href="/dashboard/tasks?status=')
        expect(state.payWhere).toMatchObject({ user: { companyId: "c1", OR: [{ teamLeaderId: "e1" }, { id: "e1" }] } })
    })

    it("counts one's own where that's picked", async () => {
        const html = await home(role({ ...SEES_ALL, "dashboard.task_status": "OWN", "dashboard.pay": "OWN" }))
        expect(html).toContain(section(en.task_distribution))
        expect(html).toContain('href="/dashboard/tasks?employeeId=e1&amp;status=PENDING"')
        expect(html).toMatch(payLine(en.home_my_pay_month))
        expect(state.read).not.toContain("salaryRecord.aggregate")
    })

    it("never shows more than the role sees: picked for the company without the permission, it's one's own, or nothing", async () => {
        state.expiryCounts = { soon: 2, expired: 1 }
        const html = await home(role({ "dashboard.task_status": "COMPANY", "dashboard.pay": "COMPANY", "dashboard.records": "COMPANY", "dashboard.decisions": "COMPANY", "dashboard.overdue": "COMPANY" }))
        expect(html).toContain(section(en.task_distribution))
        expect(html).toMatch(payLine(en.home_my_pay_month))
        expect(html).not.toContain(en.home_client_records)
        expect(html).not.toContain(en.home_needs_decision)
        // The one count of tasks is of those left unrated, for the chart.
        expect(state.read.filter(read => read === "task.count")).toHaveLength(1)
        for (const read of ["salaryRecord.aggregate", "records.expiryAlertCounts", "expense.count"]) expect(state.read).not.toContain(read)
    })
})

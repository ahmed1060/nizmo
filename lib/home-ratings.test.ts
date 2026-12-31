import { beforeAll, beforeEach, describe, it, expect, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { en } from "./translations/en"
import { changedRole, withGrants } from "./permissions/test-actors"

/**
 * Ratings on Home (LATER_CHANGES_PLAN.md §7.6; DESIGN.md §5.5): whoever may
 * rate is told how many are waiting for them, opening the list on Awaiting
 * rating; and someone rated this month sees the month's points, from how
 * many, and the last few.
 */

const state = vi.hoisted(() => ({
    session: null as unknown,
    waiting: { tasks: 3, obligations: 1 },
    month: { year: 2026, month: 11, points: 0, count: 0, recent: [] as unknown[] },
    picked: "",
    asked: [] as string[],
}))

vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("next/headers", () => ({
    cookies: async () => ({ get: (name: string) => (name === "NEXT_LOCALE" ? { value: "en" } : name === "scopedCompanyId" && state.picked ? { value: state.picked } : undefined) }),
    headers: async () => ({ get: () => null }),
}))
vi.mock("@/components/AccessDenied", () => ({ default: () => null }))
vi.mock("@/lib/services/company.service", () => ({ CompanyService: { getBranding: async () => null } }))
vi.mock("@/lib/services/company-report.service", () => ({ CompanyReportService: { reads: async () => false } }))
vi.mock("@/lib/services/rating.service", () => ({
    RatingService: {
        waitingFor: async () => { state.asked.push("waitingFor"); return state.waiting },
        monthFor: async () => { state.asked.push("monthFor"); return state.month },
    },
}))
vi.mock("@/lib/services/attendance-today.service", () => ({ attendanceToday: async () => ({ own: null, team: null }) }))
vi.mock("@/lib/requests/feed", () => ({ decidesRequests: () => false, waitingForReview: async () => 0 }))
vi.mock("@/lib/prisma", () => ({
    prisma: {
        $queryRaw: async () => [{ soon: 0, expired: 0 }],
        task: { groupBy: async () => [], findMany: async () => [], count: async () => 0 },
        taskRequest: { count: async () => 0 }, expense: { count: async () => 0 }, clientExpense: { count: async () => 0 },
        clientFeeSchedule: { count: async () => 0 }, faceReview: { count: async () => 0 },
        salaryRecord: { aggregate: async () => ({ _sum: { bonusDays: 0, deductions: 0 } }), findUnique: async () => null },
        dayOffRequest: { findFirst: async () => null }, dayOffCreditSnapshot: { findUnique: async () => null },
        obligation: { findMany: async () => [], count: async () => 0 },
        user: { findUnique: async () => ({ dayOffCredit: 15, baseDayOffCredit: 21 }) },
        // The company a Super Admin looks at, by its name.
        company: { findUnique: async () => ({ id: "c1", name: "Acme" }) },
        systemSettings: { findUnique: async () => null },
    },
}))

type Who = "ADMIN" | "TEAM_LEADER" | "EMPLOYEE"
const at = (who: Who) => ({ user: { ...withGrants({ id: `${who}-1`, role: who, companyId: "c1" }), firstName: "Amal" } })
const superAdmin = { user: { id: "sa", role: "SUPER_ADMIN", firstName: "Sam" } }
/** Where the Super Admin sees a company's overview: looking at that company. */
const ACME = { company: "Acme" }

async function home(session: unknown, searchParams: Record<string, string> = {}) {
    state.session = session
    state.asked = []
    const { default: DashboardPage } = await import("@/app/(dashboard)/dashboard/page")
    return renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve(searchParams) }))
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
/** A tile: its label, linked where it opens a list. */
const tile = (label: string, href?: string) => new RegExp(`<dt>${href ? `<a [^>]*href="${esc(href.replace(/&/g, "&amp;"))}"[^>]*>` : "(?:<a [^>]*>)?"}${esc(label)}(?:</a>)?</dt>`)
const section = (title: string) => `<h2 class="ui-section-title">${title}</h2>`

beforeAll(async () => {
    await import("@/app/(dashboard)/dashboard/page")
}, 120000)
beforeEach(() => {
    state.waiting = { tasks: 3, obligations: 1 }
    state.month = { year: 2026, month: 11, points: 0, count: 0, recent: [] }
})

describe("waiting for your rating", () => {
    it("tells whoever may rate how many tasks and obligations wait for them, opening each list on Awaiting rating", async () => {
        const html = await home(at("ADMIN"))
        expect(html).toMatch(tile(en.rating_waiting_tasks, "/dashboard/tasks?status=AWAITING_RATING&toDecide=1"))
        expect(html).toMatch(tile(en.rating_waiting_obligations, "/dashboard/obligations?status=AWAITING_RATING&toDecide=1"))
        expect(html).toMatch(/<dd[^>]*>3<\/dd>/)
        expect(html).toMatch(/<dd[^>]*>1<\/dd>/)
    })

    it("opens a Team Leader's on their team's tasks and their team's obligations (review on PR 457)", async () => {
        const html = await home(at("TEAM_LEADER"))
        expect(html).toMatch(tile(en.rating_waiting_tasks, "/dashboard/tasks?view=team&status=AWAITING_RATING&toDecide=1"))
        // Their own obligations, where the list opens, are never the ones waiting for their rating.
        expect(html).toMatch(tile(en.rating_waiting_obligations, "/dashboard/obligations?view=active&status=AWAITING_RATING&toDecide=1"))
    })

    it("is there on someone's own dashboard too, for whoever may rate without the overview (review on PR 457)", async () => {
        const rater = (grants: Record<string, string>) => ({ user: { id: "e9", role: "EMPLOYEE", companyId: "c1", firstName: "Amal", grants: changedRole("EMPLOYEE", { "dashboard.decisions": "TEAM", ...grants }) } })
        const obligationsOnly = await home(rater({ "obligations.view": "TEAM", "obligations.rate": "TEAM", "dayoff.request": "OWN" }))
        expect(obligationsOnly).not.toContain(en.admin_overview)
        expect(obligationsOnly).toMatch(tile(en.rating_waiting_obligations, "/dashboard/obligations?view=active&status=AWAITING_RATING&toDecide=1"))
        expect(obligationsOnly).not.toMatch(tile(en.rating_waiting_tasks))
        expect(state.asked).toContain("waitingFor")
        const both = await home(rater({ "tasks.view": "TEAM", "tasks.rate": "TEAM", "obligations.view": "TEAM", "obligations.rate": "TEAM" }))
        expect(both).toMatch(tile(en.rating_waiting_tasks))
        expect(both).toMatch(tile(en.rating_waiting_obligations))
    })

    it("isn't there, nor counted, for someone who may not rate, nor for the Super Admin", async () => {
        for (const [session, params] of [[at("EMPLOYEE"), {}], [superAdmin, ACME]] as const) {
            const html = await home(session, params)
            // The Super Admin's is the company's overview, as looked at.
            if (session === superAdmin) expect(html).toContain(en.admin_overview)
            expect(html).not.toMatch(tile(en.rating_waiting_tasks))
            expect(html).not.toMatch(tile(en.rating_waiting_obligations))
            expect(state.asked).not.toContain("waitingFor")
        }
    })
})

describe("the Super Admin's Home", () => {
    it("is a company's overview once it's picked in the top bar (LATER_CHANGES_PLAN.md §7.74)", async () => {
        state.picked = "c1"
        try {
            const html = await home(superAdmin)
            expect(html).toContain(en.admin_overview)
            expect(html).toContain(section(en.home_task_status))
            // They've no work, leave or pay of their own.
            for (const words of [en.home_my_week, en.credit_overview, en.home_my_pay_month]) expect(html).not.toContain(words)
        } finally {
            state.picked = ""
        }
    })
})

describe("this month's ratings", () => {
    const recent = [
        { points: 8, createdAt: new Date("2026-11-25T10:00:00Z"), title: "Fix the gate", taskId: "t1", obligationId: null },
        { points: 6, createdAt: new Date("2026-11-20T10:00:00Z"), title: "VAT return", taskId: null, obligationId: "o1" },
    ]

    it("shows the month's points, from how many, and the last few, each opening its work", async () => {
        state.month = { year: 2026, month: 11, points: 14, count: 2, recent }
        for (const session of [at("EMPLOYEE"), at("TEAM_LEADER")]) {
            const html = (await home(session)).replace(/&#x27;/g, "'")
            expect(html).toContain(section(en.rating_month_title))
            expect(html).toContain("November 2026")
            expect(html).toContain("14 points from 2")
            expect(html).toContain('href="/dashboard/tasks/t1"')
            expect(html).toContain('href="/dashboard/obligations/o1"')
            expect(html).toContain("+8 points")
        }
    })

    it("isn't on an Admin's unless their Home is given it (the owner, 24 December), nor read", async () => {
        state.month = { year: 2026, month: 11, points: 14, count: 2, recent }
        expect(await home(at("ADMIN"))).not.toContain(section(en.rating_month_title))
        expect(state.asked).not.toContain("monthFor")
    })

    it("isn't there for someone not rated this month, nor read for the Super Admin", async () => {
        expect(await home(at("EMPLOYEE"))).not.toContain(section(en.rating_month_title))
        state.month = { year: 2026, month: 11, points: 14, count: 2, recent }
        expect(await home(superAdmin, ACME)).not.toContain(section(en.rating_month_title))
        expect(state.asked).not.toContain("monthFor")
    })
})

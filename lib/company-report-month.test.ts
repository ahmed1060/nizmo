import { beforeEach, describe, expect, it, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { monthReportEmail, monthSaysSomething } from "./company-report-email"
import type { MonthReport } from "./company-report-month"
import { OBLIGATIONS_COMPLETED, obligationsCompletedIn, TASKS_COMPLETED, tasksCompletedIn } from "./completed-work"
import { serializeAccess, type Bundle } from "./features/bundles"
import { encodeGrants } from "./permissions/grants"
import { withGrants } from "./permissions/test-actors"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * The month's company report (LATER_CHANGES_PLAN.md §7.73, PR 5): what each
 * number counts and the list it opens, what it's compared with, its own
 * address, how its dialog and its email read in both languages, and the lists'
 * filter by when something was completed.
 */

const state = vi.hoisted(() => ({
    session: null as unknown,
    readers: ["o1"] as string[],
    /** Each read, by its table, with what it was asked. */
    asked: [] as { of: string; where: any }[],
    answer: {} as Record<string, (where: string) => unknown>,
    locale: "en" as "en" | "ar",
}))
const read = (of: string, none: unknown) => async ({ where }: any) => {
    state.asked.push({ of, where })
    return state.answer[of]?.(JSON.stringify(where)) ?? none
}
vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({
    prisma: {
        task: { findMany: read("task", []) },
        obligation: { findMany: read("obligation", []) },
        expense: { aggregate: read("expense", { _count: { _all: 0 }, _sum: { amount: null } }) },
        clientExpense: { aggregate: read("clientExpense", { _count: { _all: 0 }, _sum: { amount: null } }) },
        clientRecord: { aggregate: read("clientRecord", { _count: { _all: 0 }, _min: { expiryDate: null } }) },
    },
}))
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: state.locale, t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }),
}))
vi.mock("@/lib/services/filter-zone", () => ({ filterTimeZone: async () => "Africa/Cairo", periodIn: async () => null }))
vi.mock("@/lib/services/decisions.service", () => ({ waitingInDetail: async () => [{ key: "taskReviews", count: 4 }, { key: "expenses", count: 3 }] }))
vi.mock("@/lib/services/appraisal.service", () => ({
    AppraisalService: { top: async (...args: unknown[]) => { state.asked.push({ of: "top", where: args.slice(1) }); return [{ id: "e1", points: 28, count: 3, name: { id: "e1", firstName: "Sara", lastName: "Mahmoud", firstNameAr: "سارة", lastNameAr: "محمود", teamLeaderId: "t1" }, link: true }] } },
}))
vi.mock("@/lib/services/company-report.service", () => ({ CompanyReportService: { reads: async (u: { id: string }) => state.readers.includes(u.id) } }))

const { monthReport } = await import("./services/company-report-month.service")
const owner = { ...withGrants({ id: "o1", role: "ADMIN", companyId: "c1" }), companyId: "c1" }
// 1 am on 1 January in Cairo, still December in UTC.
const NOW = new Date("2026-12-31T23:00:00Z")
const DECEMBER = "2026-11-30T22:00:00.000Z"
const NOVEMBER = "2026-10-31T22:00:00.000Z"
const at = (day: string) => new Date(`2026-12-${day}T10:00:00Z`)
const DONE = [
    { deadline: at("10"), extendedTo: null, handedInAt: at("09") },
    // Late for its deadline as set, and on time for its extension.
    { deadline: at("10"), extendedTo: at("15"), handedInAt: at("14") },
    { deadline: at("10"), extendedTo: null, handedInAt: at("11") },
    // From before a hand-in's time was kept.
    { deadline: at("10"), extendedTo: null, handedInAt: null },
]
const inDecember = (where: string) => where.includes(`"gte":"${DECEMBER}"`)
const inNovember = (where: string) => where.includes(`"gte":"${NOVEMBER}"`)
const isLate = (where: string) => where.includes('"IN_PROGRESS"')

beforeEach(() => {
    state.session = { user: owner }
    state.readers = ["o1"]
    state.asked = []
    state.locale = "en"
    state.answer = {
        task: where => isLate(where) ? [{ deadline: at("20"), extendedTo: null, handedInAt: null }, { deadline: at("28"), extendedTo: null, handedInAt: null }] : inDecember(where) ? DONE : inNovember(where) ? DONE.slice(0, 2) : [],
        obligation: where => isLate(where) ? [] : inDecember(where) ? DONE.slice(0, 1) : [],
        expense: where => inDecember(where) ? { _count: { _all: 34 }, _sum: { amount: "18400.50" } } : { _count: { _all: 30 }, _sum: { amount: 16900 } },
        clientRecord: () => ({ _count: { _all: 2 }, _min: { expiryDate: new Date("2026-12-12T00:00:00Z") } }),
    }
})

describe("what the month's report says", () => {
    it("counts what was completed on the company's calendar, beside the month before, each opening its own list", async () => {
        const { period, work } = await monthReport(owner, NOW)
        expect(period).toEqual({ from: "2026-12-01", to: "2026-12-31" })
        expect(work!.tasks).toEqual({ count: 4, href: "/dashboard/tasks?completed=2026-12-01..2026-12-31", before: 2 })
        expect(work!.obligations).toEqual({ count: 1, href: "/dashboard/obligations?completed=2026-12-01..2026-12-31", before: 0 })
    })

    it("has what waits for its rating now apart from what's completed, opening the list on it, and no line with none (UI_PLAN.md §4.9)", async () => {
        expect((await monthReport(owner, NOW)).work).toMatchObject({ tasksToRate: null, obligationsToRate: null })
        const { task } = state.answer
        state.answer.task = where => where.includes('"AWAITING_RATING"') ? DONE.slice(0, 3) : task(where)
        const report = await monthReport(owner, NOW)
        expect(report.work).toMatchObject({ tasks: { count: 4 }, tasksToRate: { count: 3, href: "/dashboard/tasks?status=AWAITING_RATING" }, obligationsToRate: null })
        const { Month } = await import("@/components/reports/CompanyReports")
        expect(renderToStaticMarkup(h(Month, { report }))).toContain(en.company_reports_tasks_to_rate)
        const { text } = monthReportEmail({
            language: "en", t: key => en[key], report, origin: "https://nizmo.vercel.app", brand: null,
            person: { firstName: "Karim", lastName: "Adel", firstNameAr: null, lastNameAr: null }, company: { name: "Al Noor Services", nameAr: null },
        })
        expect(text).toContain(`- ${en.company_reports_tasks_to_rate}: 3`)
        expect(text).not.toContain(en.company_reports_obligations_to_rate)
    })

    it("has how much was on time by the date that counts, out of what has a hand-in's time", async () => {
        expect((await monthReport(owner, NOW)).work!.onTime).toEqual({ done: 3, of: 4, before: { done: 2, of: 2 } })
    })

    it("has what was due that month and still isn't done", async () => {
        const { work } = await monthReport(owner, NOW)
        expect(work!.lateTasks).toEqual({ count: 2, href: "/dashboard/tasks?status=OVERDUE&due=2026-12-01..2026-12-31", oldestDays: 12 })
        expect(work!.lateObligations).toBeNull()
        const { where } = state.asked.find(a => a.of === "task" && isLate(JSON.stringify(a.where)))!
        const month = { gte: new Date(DECEMBER), lt: new Date("2026-12-31T22:00:00Z") }
        expect(where.AND).toContainEqual({ OR: [{ extendedTo: null, deadline: month }, { extendedTo: month }] })
    })

    it("adds up the expenses approved, as each Costs tab's list has them", async () => {
        const { expenses } = await monthReport(owner, NOW)
        expect(expenses).toEqual({
            staff: { count: 34, total: 18400.5, href: "/dashboard/costs?tab=expenses&approved=2026-12-01..2026-12-31", before: 30, totalBefore: 16900 },
            clients: { count: 0, total: 0, href: "/dashboard/costs?tab=client-expenses&approved=2026-12-01..2026-12-31", before: 0, totalBefore: 0 },
        })
        const { where } = state.asked.find(a => a.of === "expense")!
        expect(where.AND).toEqual([{ taskCostId: null, companyId: "c1" }, { status: { in: ["APPROVED", "PAID"] }, decidedAt: { gte: new Date(DECEMBER), lt: new Date("2026-12-31T22:00:00Z") } }])
    })

    it("has active clients' records whose date fell in the month and is still that one, as the Records page's Expired filter does", async () => {
        expect((await monthReport(owner, NOW)).records).toEqual({ count: 2, href: "/dashboard/records?expiry=expired&expiredIn=2026-12-01..2026-12-31", oldestDays: 20 })
        const { where } = state.asked.find(a => a.of === "clientRecord")!
        expect(where.section).toEqual({ client: { companyId: "c1", archivedAt: null } })
        expect(where.expiryDate).toEqual({ gte: new Date("2026-12-01T00:00:00Z"), lte: new Date("2026-12-31T00:00:00Z") })
    })

    it("ranks the month's as Home does, and has what waits now as one number", async () => {
        const { top, waiting } = await monthReport(owner, NOW)
        expect(state.asked.find(a => a.of === "top")!.where).toEqual(["c1", "2026-12-01..2026-12-31", NOW, {}])
        expect(top!.people[0].href).toBe("/dashboard/employees/e1?mode=view&period=2026-12-01..2026-12-31")
        expect(JSON.stringify(top)).not.toContain("teamLeaderId")
        expect(waiting).toBe(7)
    })

    it("isn't compared with a month Nizmo has nothing of", async () => {
        const { task, expense } = state.answer
        state.answer.task = where => inNovember(where) ? [] : task(where)
        state.answer.expense = where => inDecember(where) ? expense(where) : null
        const { work, expenses } = await monthReport(owner, NOW)
        expect([work!.tasks!.before, work!.obligations!.before, work!.onTime!.before, expenses!.staff!.before, expenses!.staff!.totalBefore]).toEqual([null, null, null, null, null])
        expect(work!.tasks!.count).toBe(4)
    })

    it("has no part its reader or the package hasn't, and reads nothing for it", async () => {
        const narrow = (grants: Record<string, string>, ...bundles: Bundle[]) => ({ id: "o1", role: "ADMIN", companyId: "c1", grants: encodeGrants(grants as any), featureAccess: serializeAccess({ unrestricted: false, bundles: new Set(bundles) }) })
        expect(await monthReport(narrow({ "tasks.view": "COMPANY" }, "HR"), NOW)).toMatchObject({ work: null, expenses: null, records: null })
        expect(state.asked.map(a => a.of)).toEqual(["top"])
    })
})

describe("its own address", () => {
    const get = async () => (await import("@/app/api/company-reports/month/route")).GET(new Request("http://localhost/api/company-reports/month"), { params: Promise.resolve({}) } as never)

    it("answers whoever the reports go to, and nobody else", async () => {
        expect((await get()).status).toBe(200)
        state.readers = []
        expect((await get()).status).toBe(403)
        state.session = null
        expect((await get()).status).toBe(401)
    })
})

describe("the dialog's month", () => {
    const draw = async (report: MonthReport) => renderToStaticMarkup(h((await import("@/components/reports/CompanyReports")).Month, { report }))
    const words = (html: string) => html.replace(/<[^>]+>/g, "\n").replaceAll("&#x27;", "'").split("\n").map(s => s.trim()).filter(Boolean)

    it("says each number with the month before's under it", async () => {
        const html = await draw(await monthReport(owner, NOW))
        for (const href of ["/dashboard/tasks?completed=2026-12-01..2026-12-31", "/dashboard/costs?tab=expenses&amp;approved=2026-12-01..2026-12-31", "/dashboard?report=week"]) expect(html).toContain(`href="${href}"`)
        const said = words(html)
        for (const line of ["Month before: 2", "3 of 4 handed in by the deadline, month before: 100%", "75%", "Oldest 12 days late", "18,400.5 EGP, month before: 16,900 EGP", "Sara Mahmoud", "93%", en.company_reports_waiting_where, "7"]) expect(said).toContain(line)
        expect(said).not.toContain(en.company_reports_obligations_still_late)
    })

    it("is in Arabic's own digits", async () => {
        state.locale = "ar"
        const said = words(await draw(await monthReport(owner, NOW)))
        for (const line of ["الشهر السابق: ٢", "أقدمها متأخرة ١٢ يومًا", "سارة محمود", ar.company_reports_month_work]) expect(said).toContain(line)
        expect(said.join(" ")).toContain("سُلّم ٣ من ٤ في الموعد")
    })
})

describe("its email", () => {
    const email = async (language: "en" | "ar", report?: MonthReport) => monthReportEmail({
        language, t: key => (language === "ar" ? ar : en)[key], report: report ?? await monthReport(owner, NOW), origin: "https://nizmo.vercel.app", brand: null,
        person: { firstName: "Karim", lastName: "Adel", firstNameAr: "كريم", lastNameAr: "عادل" }, company: { name: "Al Noor Services", nameAr: "شركة النور للخدمات" },
    })

    it("has the numbers alone: no amount and no comparison", async () => {
        const { subject, text, html } = await email("en")
        expect(subject).toBe("Report for December 2026: 5 items completed")
        expect(text).toContain("Here is the summary for December 2026.")
        for (const line of [`- ${en.company_reports_tasks_completed}: 4`, `- ${en.company_reports_on_time}: 75%`, `- ${en.home_employee_expenses}: 34`, `- ${en.company_reports_records_lapsed}: 2`, `- ${en.company_reports_waiting}: 7`]) expect(text).toContain(line)
        expect(text).toContain("Open the month's report: https://nizmo.vercel.app/dashboard?report=month")
        for (const said of [text, html]) for (const kept of ["18,400", "18400", "EGP", "Month before", "month before"]) expect(said).not.toContain(kept)
    })

    it("is in Arabic too, and says nothing was completed by leaving it out of the subject", async () => {
        expect((await email("ar")).subject).toBe("تقرير شهر ديسمبر ٢٠٢٦: ٥ أعمال مكتملة")
        const none: MonthReport = { period: { from: "2026-12-01", to: "2026-12-31" }, work: null, expenses: null, records: null, top: null, waiting: 0 }
        expect((await email("en", none)).subject).toBe("Report for December 2026")
        expect(monthSaysSomething(none)).toBe(true)
        expect(monthSaysSomething({ ...none, waiting: null })).toBe(false)
    })
})

describe("the lists' filter by when work was completed", () => {
    const period = { gte: new Date(DECEMBER), lt: new Date("2026-12-31T22:00:00Z") }

    it("is the day it was approved without a rating, else its rating's", () => {
        const when = { OR: [
            { completedUnratedAt: period },
            { completedUnratedAt: null, ratings: { some: { OR: [{ workCompletedAt: period }, { workCompletedAt: null, createdAt: period }] } } },
        ] }
        expect(tasksCompletedIn(period)).toEqual({ AND: [TASKS_COMPLETED, when] })
        expect(obligationsCompletedIn(period)).toEqual({ AND: [OBLIGATIONS_COMPLETED, when] })
    })

    it("offers four periods, and the days a report's link asks for while they're the ones picked", async () => {
        const { PeriodSelect } = await import("@/components/filters/PeriodSelect")
        const options = (value: string) => [...renderToStaticMarkup(h(PeriodSelect, { about: en.completed_when, value, onChange: () => {} })).matchAll(/<option value="([^"]*)"/g)].map(m => m[1])
        expect(options("")).toEqual(["", "month", "last_month", "year", "last_year"])
        expect(options("2026-12-01..2026-12-31")).toEqual(["", "2026-12-01..2026-12-31", "month", "last_month", "year", "last_year"])
        expect(options("nonsense")).toEqual(["", "month", "last_month", "year", "last_year"])
    })
})

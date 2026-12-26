import { beforeEach, describe, expect, it, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { encodeGrants } from "./permissions/grants"
import { withGrants } from "./permissions/test-actors"
import { serializeAccess } from "./features/bundles"
import type { WeekReport } from "./company-report-week"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * The week's company report (LATER_CHANGES_PLAN.md §7.73, PR 3): what it
 * says and to whom, its own address, and how its dialog reads in both
 * languages. What each number counts is in lib/decisions.test.ts.
 */

const state = vi.hoisted(() => ({
    session: null as unknown,
    readers: ["o1"] as string[],
    queues: [] as unknown[],
    records: { soon: 5, expired: 59 },
    overdue: { tasks: null, obligations: null } as { tasks: unknown; obligations: unknown },
    top: null as unknown,
    asked: [] as { of: string; args: unknown[] }[],
    locale: "en" as "en" | "ar",
}))
const asks = (of: string, answer: (...args: any[]) => unknown) => async (...args: unknown[]) => { state.asked.push({ of, args }); return answer(...args) }
vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: state.locale, t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }),
}))
vi.mock("@/lib/services/filter-zone", () => ({ filterTimeZone: async () => "Africa/Cairo" }))
vi.mock("@/lib/services/attendance-policy.service", () => ({ AttendancePolicyService: { versions: async () => [] } }))
vi.mock("@/lib/services/decisions.service", () => ({ waitingInDetail: async () => state.queues }))
vi.mock("@/lib/services/overdue.service", () => ({ overdueFor: async () => state.overdue, overduePeople: asks("people", () => 4) }))
vi.mock("@/lib/services/record.service", () => ({
    RecordService: {
        expiryAlertCounts: asks("records.counts", () => state.records),
        list: asks("records", (_session, { expiryAlert }) => ({
            data: [{ daysToExpiry: expiryAlert === "alert-soon" ? 5 : -20, client: { id: "cl1", name: "Hope Co", nameAr: "شركة الأمل" }, section: { id: "s1", title: "Licences" }, content: "Licence no. 123" }],
        })),
    },
}))
vi.mock("@/lib/services/appraisal.service", () => ({ AppraisalService: { top: asks("top", () => state.top) } }))
vi.mock("@/lib/services/company-report.service", () => ({ CompanyReportService: { reads: async (u: { id: string }) => state.readers.includes(u.id) } }))

const { weekReport } = await import("./services/company-report-week.service")
const owner = { ...withGrants({ id: "o1", role: "ADMIN", companyId: "c1" }), companyId: "c1" }
// 2 am on Sunday 27 December in Cairo, still Saturday in UTC.
const NOW = new Date("2026-12-27T00:00:00Z")
const PERSON = { id: "e1", firstName: "Sara", lastName: "Mahmoud", firstNameAr: "سارة", lastNameAr: "محمود", teamLeaderId: "t1" }

beforeEach(() => {
    state.session = { user: owner }
    state.readers = ["o1"]
    state.asked = []
    state.locale = "en"
    state.records = { soon: 5, expired: 59 }
    state.queues = [
        { key: "taskReviews", count: 4, href: "/dashboard/tasks?status=PENDING_CONFIRMATION", oldest: new Date("2026-12-21T23:30:00Z") },
        { key: "requests", count: 4, href: "/dashboard/requests?tab=review&show=waiting", oldest: "2026-12-23", kinds: [{ kind: "dayOff", count: 2 }, { kind: "permission", count: 1 }, { kind: "mission", count: 1 }] },
        { key: "expenses", count: 1, href: "/dashboard/costs?tab=expenses&status=WAITING", oldest: new Date("2026-12-27T00:00:00Z"), total: 3250 },
        { key: "facePhotos", count: 0, href: "/dashboard/attendance?tab=face", oldest: null },
    ]
    state.overdue = {
        tasks: { count: 5, href: "/dashboard/tasks?status=OVERDUE", oldest: [{ id: "t1", title: "Renew the contract", due: new Date("2026-12-25T10:00:00Z") }] },
        obligations: { count: 0, href: "/dashboard/obligations?status=OVERDUE", oldest: [] },
    }
    state.top = [{ id: "e1", points: 19, count: 2, name: PERSON, link: true }]
})

describe("what the week's report says", () => {
    it("counts days on the company's own calendar, and leaves out what has nothing waiting", async () => {
        const report = await weekReport(owner, NOW)
        expect(report.period).toEqual({ from: "2026-12-20", to: "2026-12-26" })
        expect(report.decisions).toEqual([
            { key: "taskReviews", count: 4, href: "/dashboard/tasks?status=PENDING_CONFIRMATION", oldestDays: 5 },
            { key: "requests", count: 4, href: "/dashboard/requests?tab=review&show=waiting", oldestDays: 4, kinds: [{ kind: "dayOff", count: 2 }, { kind: "permission", count: 1 }, { kind: "mission", count: 1 }] },
            { key: "expenses", count: 1, href: "/dashboard/costs?tab=expenses&status=WAITING", oldestDays: 0, total: 3250 },
        ])
        expect(report.overdue).toEqual({ tasks: { count: 5, href: "/dashboard/tasks?status=OVERDUE", oldestDays: 2 }, obligations: null, people: 4 })
    })

    it("names no one late, nor what's late or a record's words", async () => {
        const sent = JSON.stringify(await weekReport(owner, NOW))
        expect(sent).not.toContain("Renew the contract")
        expect(sent).not.toContain("Licence no. 123")
        // Nor a leader's id with a performer's name.
        expect(sent).not.toContain("teamLeaderId")
    })

    it("has Home's own two numbers of records, each opening what it counted, with the nearest three and the longest expired", async () => {
        const { records } = await weekReport(owner, NOW)
        expect(records).toEqual({
            soon: { count: 5, href: "/dashboard/records?expiry=alert-soon", next: [{ client: { name: "Hope Co", nameAr: "شركة الأمل" }, section: "Licences", days: 5 }] },
            expired: { count: 59, href: "/dashboard/records?expiry=alert-expired", oldestDays: 20 },
        })
        // The expired list starts with the last to expire, so the longest ago is the 59th.
        expect(state.asked.filter(a => a.of === "records").map(a => a.args[1])).toEqual([{ expiryAlert: "alert-soon", page: 1, limit: 3 }, { expiryAlert: "alert-expired", page: 59, limit: 1 }])
    })

    it("reads no record where none is counted", async () => {
        state.records = { soon: 0, expired: 0 }
        expect((await weekReport(owner, NOW)).records).toEqual({
            soon: { count: 0, href: "/dashboard/records?expiry=alert-soon", next: [] }, expired: { count: 0, href: "/dashboard/records?expiry=alert-expired", oldestDays: null },
        })
        expect(state.asked.some(a => a.of === "records")).toBe(false)
    })

    it("ranks last week's from 2 rated works, each opening on that week", async () => {
        const { top } = await weekReport(owner, NOW)
        expect(state.asked.find(a => a.of === "top")!.args.slice(1)).toEqual(["c1", "2026-12-20..2026-12-26", NOW, 2])
        expect(top!.href).toBe("/dashboard/employees?sort=performance_desc&period=2026-12-20..2026-12-26")
        expect(top!.people[0]).toMatchObject({ id: "e1", points: 19, count: 2, href: "/dashboard/employees/e1?mode=view&period=2026-12-20..2026-12-26" })
    })

    it("has no part its reader or the package hasn't, and reads nothing for it", async () => {
        state.queues = []
        state.overdue = { tasks: null, obligations: null }
        state.top = null
        const narrow = { id: "o1", role: "ADMIN", companyId: "c1", grants: encodeGrants({ "tasks.view": "COMPANY" } as any), featureAccess: serializeAccess({ unrestricted: false, bundles: new Set(["HR"]) }) }
        expect(await weekReport(narrow, NOW)).toEqual({ period: { from: "2026-12-20", to: "2026-12-26" }, decisions: null, overdue: null, records: null, top: null })
        expect(state.asked.map(a => a.of)).toEqual(["top"])
    })
})

describe("its own address", () => {
    const get = async () => (await import("@/app/api/company-reports/week/route")).GET(new Request("http://localhost/api/company-reports/week"), { params: Promise.resolve({}) } as never)

    it("answers whoever the report goes to, and nobody else", async () => {
        const res = await get()
        expect(res.status).toBe(200)
        expect((await res.json()).data.overdue.people).toBe(4)
        state.readers = []
        expect((await get()).status).toBe(403)
        state.readers = ["o1"]
        state.session = { user: { id: "o1", role: "SUPER_ADMIN" } }
        expect((await get()).status).toBe(403)
        state.session = null
        expect((await get()).status).toBe(401)
    })
})

describe("the dialog", () => {
    const draw = async (report: WeekReport) => {
        const { Week } = await import("@/components/reports/CompanyReports")
        return renderToStaticMarkup(h(Week, { report }))
    }
    /** What a screen reader reads, a line for each part. */
    const words = (html: string) => html.replace(/<[^>]+>/g, "\n").split("\n").map(s => s.trim()).filter(Boolean)

    it("says each number with a little under it, linking to its list", async () => {
        const html = await draw(await weekReport(owner, NOW))
        for (const href of ["/dashboard/tasks?status=PENDING_CONFIRMATION", "/dashboard/requests?tab=review&amp;show=waiting", "/dashboard/tasks?status=OVERDUE", "/dashboard/records?expiry=alert-soon", "/dashboard/records?expiry=alert-expired"]) {
            expect(html).toContain(`href="${href}"`)
        }
        const said = words(html)
        for (const line of ["Oldest 5 days ago", "Day off: 2, Permission hours: 1, oldest 4 days ago", "3,250 EGP, today", "People: 4", "Oldest 2 days late", "Hope Co, Licences: in 5 days", "Oldest 20 days ago", "Sara Mahmoud", "95%"]) {
            expect(said).toContain(line)
        }
        expect(said).not.toContain(en.home_overdue_obligations)
        expect(said).not.toContain(en.home_face_photos)
    })

    it("is in Arabic's own digits and forms", async () => {
        state.locale = "ar"
        const said = words(await draw(await weekReport(owner, NOW)))
        for (const line of ["أقدمها منذ ٥ أيام", "إجازة: ٢، ساعات إذن: ١، أقدمها منذ ٤ أيام", "أقدمها متأخرة يومين", "شركة الأمل، Licences: بعد ٥ أيام", "أقدمها منذ ٢٠ يومًا", "سارة محمود"]) {
            expect(said).toContain(line)
        }
    })

    it("says so in a line where nothing waits or nothing's late, and has no empty records or ranking", async () => {
        const said = words(await draw({
            period: { from: "2026-12-20", to: "2026-12-26" }, decisions: [], overdue: { tasks: null, obligations: null, people: 0 },
            records: { soon: { count: 0, href: "/x", next: [] }, expired: { count: 0, href: "/x", oldestDays: null } }, top: { href: null, people: [] },
        }))
        expect(said).toEqual([en.home_needs_decision, en.home_needs_decision_none, en.home_overdue_work, en.home_overdue_none])
    })

    it("leaves out how long where that isn't known", async () => {
        const said = words(await draw({
            period: { from: "2026-12-20", to: "2026-12-26" }, overdue: null, records: null, top: null,
            decisions: [{ key: "taskReviews", count: 2, href: "/dashboard/tasks", oldestDays: null }],
        }))
        expect(said).toEqual([en.home_needs_decision, en.pending_task_reviews, "2"])
    })
})

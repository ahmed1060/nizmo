import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * Putting the company reports out (LATER_CHANGES_PLAN.md §7.73, PR 4): to
 * whom, once each, what a refused or a lost email leaves behind, and each
 * person's own switch and red dot. What the email says is in
 * lib/company-report-email.test.ts.
 */

type Copy = { id: string; emailClaimedAt: Date | null; emailedAt: Date | null }
const WEEKLY = { kind: "WEEKLY", period: { from: "2026-12-20", to: "2026-12-26" } }
const MONTHLY = { kind: "MONTHLY", period: { from: "2026-11-01", to: "2026-11-30" } }
const FULL = { period: WEEKLY.period, decisions: [], overdue: null, records: null, top: null }
const MONTH = { period: MONTHLY.period, work: { tasks: { count: 3, href: "/dashboard/tasks", before: null }, obligations: null, onTime: null, lateTasks: null, lateObligations: null }, expenses: null, records: null, top: null, waiting: 0 }

const state = vi.hoisted(() => ({
    session: null as unknown,
    maintenance: false,
    companies: [] as any[],
    where: null as unknown,
    due: {} as Record<string, unknown[]>,
    readers: {} as Record<string, string[]>,
    people: {} as Record<string, any>,
    copies: new Map<string, any>(),
    report: null as unknown,
    month: null as unknown,
    notices: [] as unknown[][],
    noticeFails: false,
    actors: [] as any[],
    sent: [] as any[],
    send: (async () => "SENT") as (message: any) => Promise<string>,
    emails: true,
    saved: [] as unknown[],
    swr: undefined as unknown,
    locale: "en" as "en" | "ar",
}))
vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({
    prisma: {
        company: { findMany: async ({ where }: any) => { state.where = where; return state.companies } },
        user: { findMany: async ({ where }: any) => where.id.in.map((id: string) => state.people[id]) },
        // All or none, as the database has it: what one that throws put out is gone.
        $transaction: async (work: (tx: unknown) => Promise<unknown>) => {
            const added: string[] = []
            try { return await work({ added }) } catch (error) { for (const id of added) state.copies.delete(id); throw error }
        },
    },
}))
vi.mock("@/lib/email", () => ({ sendOfficeEmail: async (message: any) => { state.sent.push(message); return state.send(message) } }))
vi.mock("@/lib/page-brand-colour", () => ({ defaultBrandColour: async () => null }))
vi.mock("@/lib/services/system-settings.service", () => ({ SystemSettingsService: { get: async () => ({ maintenanceMode: state.maintenance }) } }))
vi.mock("@/lib/services/role.service", () => ({ RoleService: { forToken: async () => ({ roleId: "r1", roleVersion: 1, grants: "the role's" }) } }))
vi.mock("@/lib/services/company-report-week.service", () => ({ weekReport: async (actor: unknown) => { state.actors.push(actor); if (state.report instanceof Error) throw state.report; return state.report } }))
vi.mock("@/lib/services/company-report-month.service", () => ({ monthReport: async () => state.month }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notify: async (...args: unknown[]) => { const tx = args.pop(); if (state.noticeFails || !tx) throw new Error("no"); state.notices.push(args) } } }))
vi.mock("@/lib/services/company-report.service", () => {
    const key = (...parts: string[]) => parts.join("/")
    return {
        CompanyReportService: {
            due: async (id: string) => state.due[id] ?? [],
            readers: async (id: string) => state.readers[id] ?? [],
            reads: async (u: { id: string; companyId: string }) => (state.readers[u.companyId] ?? []).includes(u.id),
            copyOf: async (c: string, u: string, kind: string, from: string) => state.copies.get(key(c, u, kind, from)) ?? null,
            putOut: async (c: string, u: string, reports: { kind: string; periodStart: string }[], tx: { added: string[] }) => {
                const isNew = reports.filter(r => !state.copies.has(key(c, u, r.kind, r.periodStart)))
                for (const { kind, periodStart } of isNew) {
                    const id = key(c, u, kind, periodStart)
                    state.copies.set(id, { id, emailClaimedAt: null, emailedAt: null })
                    tx.added.push(id)
                }
                return isNew.map(r => r.kind)
            },
            claimEmail: async (id: string) => { const copy = state.copies.get(id); if (copy.emailClaimedAt) return false; copy.emailClaimedAt = new Date(); return true },
            emailSettled: async (id: string, sent: boolean) => { Object.assign(state.copies.get(id), sent ? { emailedAt: new Date() } : { emailClaimedAt: null }) },
            emails: async () => state.emails,
            setEmails: async (id: string, on: boolean) => { state.saved.push([id, on]) },
            opened: async (...args: unknown[]) => { state.saved.push(args) },
        },
    }
})
vi.mock("swr", () => ({ default: () => ({ data: state.swr, mutate: async () => {} }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: state.locale, t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }) }))

const { sendCompanyReports } = await import("./services/company-report-send.service")
const NOW = new Date("2026-12-27T05:00:00Z")
const company = (id: string, more = {}) => ({
    id, name: `Company ${id}`, nameAr: null, createdAt: new Date("2026-01-01T00:00:00Z"), trialPreset: null, trialExtensionDays: 0, package: null,
    payments: [{ endDate: new Date("2027-06-01T00:00:00Z"), graceExtensionHours: 0 }], ...more,
})
const person = (id: string, more = {}) => ({
    id, role: "ADMIN", email: `${id}@office.co`, emailVerifiedAt: NOW, language: "en", companyReportEmails: true,
    firstName: id, lastName: "Owner", firstNameAr: null, lastNameAr: null, ...more,
})
const run = (budget?: number) => sendCompanyReports("https://nizmo.vercel.app", budget, NOW)
const copy = (c: string, u: string): Copy | undefined => state.copies.get(`${c}/${u}/WEEKLY/2026-12-20`)

beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.stubEnv("VERCEL_ENV", "production")
    Object.assign(state, {
        maintenance: false, where: null, report: FULL, month: MONTH, notices: [], noticeFails: false, actors: [], sent: [], send: async () => "SENT", emails: true, saved: [], swr: undefined, locale: "en",
        companies: [company("c1")], due: { c1: [WEEKLY], c2: [WEEKLY] }, readers: { c1: ["o1", "o2"], c2: ["b1"] },
        people: { o1: person("o1"), o2: person("o2", { language: "ar" }), b1: person("b1") },
    })
    state.copies.clear()
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.useRealTimers() })

describe("the daily job", () => {
    it("emails each reader theirs, in their account's language, from what they may see", async () => {
        expect(await run()).toEqual({ reports: 2, emails: 2 })
        expect(state.sent.map(m => m.to.address)).toEqual(["o1@office.co", "o2@office.co"])
        expect(state.sent[0].subject).toBe(en.company_reports_email_subject_none)
        expect(state.sent[1].subject).toBe(ar.company_reports_email_subject_none)
        expect(state.actors[0]).toEqual({ id: "o1", role: "ADMIN", companyId: "c1", grants: "the role's", featureAccess: { unrestricted: true, bundles: expect.any(Array) } })
        expect(copy("c1", "o1")!.emailedAt).not.toBeNull()
    })

    it("sends each once, however many times it runs, and two at once", async () => {
        await Promise.all([run(), run()])
        await run()
        expect(state.sent).toHaveLength(2)
    })

    it("asks only for companies with them on that aren't banned, and leaves out one out of its subscription", async () => {
        state.companies = [company("c1", { payments: [{ endDate: new Date("2026-11-01T00:00:00Z"), graceExtensionHours: 0 }] }), company("c2")]
        expect(await run()).toEqual({ reports: 1, emails: 1 })
        expect(state.where).toEqual({ companyReportsOn: true, isBanned: false })
        expect(state.sent.map(m => m.to.address)).toEqual(["b1@office.co"])
    })

    it("still sends in a trial, and in the days of grace after a subscription", async () => {
        state.companies = [
            company("c1", { payments: [], createdAt: new Date("2026-12-20T00:00:00Z"), trialPreset: "FOURTEEN_DAYS" }),
            company("c2", { payments: [{ endDate: new Date("2026-12-26T00:00:00Z"), graceExtensionHours: 0 }] }),
        ]
        expect((await run()).emails).toBe(3)
    })

    it("sends the month's beside the week's where both are due, each once", async () => {
        state.readers.c1 = ["o1"]
        state.due = { c1: [WEEKLY, MONTHLY] }
        expect(await run()).toEqual({ reports: 2, emails: 2 })
        expect(state.sent.map(m => m.subject)).toEqual([en.company_reports_email_subject_none, "Report for November 2026: 3 items completed"])
        expect([...state.copies.keys()]).toEqual(["c1/o1/WEEKLY/2026-12-20", "c1/o1/MONTHLY/2026-11-01"])
        await run()
        expect(state.sent).toHaveLength(2)
    })

    it("puts out no month's report with nothing in it its reader may see", async () => {
        state.due = { c1: [MONTHLY] }
        state.month = { period: MONTHLY.period, work: null, expenses: null, records: null, top: null, waiting: null }
        expect(await run()).toEqual({ reports: 0, emails: 0 })
    })

    it("does nothing on a day none is due, under maintenance or on a preview", async () => {
        state.due = { c1: [] }
        expect(await run()).toEqual({ reports: 0, emails: 0 })
        state.due = { c1: [WEEKLY] }
        state.maintenance = true
        expect(await run()).toEqual({ reports: 0, emails: 0 })
        state.maintenance = false
        vi.stubEnv("VERCEL_ENV", "preview")
        expect(await run()).toEqual({ reports: 0, emails: 0 })
        expect(state.copies.size).toBe(0)
    })

    it("puts the report out without an email for someone who turned it off, or whose address isn't verified", async () => {
        state.people.o1.companyReportEmails = false
        state.people.o2.emailVerifiedAt = null
        expect(await run()).toEqual({ reports: 2, emails: 0 })
        expect(copy("c1", "o1")).toMatchObject({ emailClaimedAt: null, emailedAt: null })
        // Nor does the second chance work it out again for them.
        state.actors = []
        await run()
        expect(state.actors).toEqual([])
    })

    it("puts out nothing where its reader has no part of it", async () => {
        state.report = { ...FULL, decisions: null }
        expect(await run()).toEqual({ reports: 0, emails: 0 })
        expect(state.copies.size).toBe(0)
    })
})

describe("an email that didn't go", () => {
    const refuse = (error: object) => { state.send = async m => { if (m.to.address === "o1@office.co") throw Object.assign(new Error("no"), error); return "SENT" } }

    it.each([["the server refused it", { responseCode: 550, code: "EENVELOPE" }], ["the sign-in failed", { code: "EAUTH" }], ["it was never reached", { code: "ESOCKET", syscall: "connect" }]])(
        "where %s, is sent the next time, the others' sent meanwhile", async (_, error) => {
            refuse(error)
            await expect(run()).rejects.toThrow("Company reports: 1 didn't go, 1 emailed")
            expect(copy("c1", "o1")).toMatchObject({ emailClaimedAt: null, emailedAt: null })
            state.send = async () => "SENT"
            expect(await run()).toEqual({ reports: 0, emails: 1 })
            expect(state.sent.map(m => m.to.address)).toEqual(["o1@office.co", "o2@office.co", "o1@office.co"])
        })

    it("where it may have, isn't sent again", async () => {
        refuse({ code: "ECONNECTION" })
        await expect(run()).rejects.toThrow()
        expect(copy("c1", "o1")!.emailClaimedAt).not.toBeNull()
        expect(copy("c1", "o1")!.emailedAt).toBeNull()
        state.sent = []
        await run()
        expect(state.sent).toEqual([])
    })

    it("where the server never answers, is given up in time and isn't sent again", async () => {
        state.readers.c1 = ["o1"]
        state.send = () => new Promise(() => {})
        await expect(run(1000)).rejects.toThrow("1 didn't go")
        expect(copy("c1", "o1")!.emailClaimedAt).not.toBeNull()
    })

    it("isn't begun once the time is up, and waits for the next time", async () => {
        await expect(run(0)).rejects.toThrow("2 didn't go")
        expect(state.sent).toEqual([])
        expect((await run()).emails).toBe(2)
    })

    it("to a demo address isn't marked as sent, and isn't tried again", async () => {
        state.readers.c1 = ["o1"]
        state.send = async () => "SKIPPED_UNROUTABLE"
        expect(await run()).toEqual({ reports: 1, emails: 0 })
        expect(copy("c1", "o1")!.emailedAt).toBeNull()
        await run()
        expect(state.sent).toHaveLength(1)
    })

    it("from one that couldn't be worked out doesn't stop another company's", async () => {
        state.companies = [company("c1"), company("c2")]
        state.readers.c1 = ["gone"]
        await expect(run()).rejects.toThrow("Company reports: 1 didn't go, 1 emailed")
        expect(state.sent.map(m => m.to.address)).toEqual(["b1@office.co"])
    })
})

describe("the notice about it", () => {
    const line = (count: number) => ({ count, href: "/x", oldestDays: 1 })
    const BUSY = { ...FULL, decisions: [{ key: "expenses", ...line(20) }, { key: "taskReviews", ...line(2) }], overdue: { tasks: line(5), obligations: line(4), people: 3 } }
    const waiting = (n: number) => ({ key: "notice_report_waiting", params: { n } })
    beforeEach(() => { state.readers.c1 = ["o1"] })

    it("says how many wait and how many are late, once, and opens the week's", async () => {
        state.report = BUSY
        await Promise.all([run(), run()])
        await run()
        expect(state.notices).toEqual([["o1", "COMPANY_REPORT", { key: "notice_report_week", params: { waiting: waiting(22), late: { key: "notice_report_late", params: { n: 9 } } } }, "week"]])
    })

    it("isn't there for a week with nothing that needs them, whose email says so", async () => {
        expect(await run()).toEqual({ reports: 1, emails: 1 })
        expect(state.notices).toEqual([])
        // Records alone need them, though they aren't one of its two numbers.
        state.copies.clear()
        state.report = { ...FULL, records: { soon: { ...line(1), next: [] }, expired: line(0) } }
        await run()
        expect(state.notices).toEqual([["o1", "COMPANY_REPORT", { key: "notice_report_week", params: { waiting: "", late: "" } }, "week"]])
    })

    it("is one for both on the same day, and the month's alone opens the month's", async () => {
        state.report = BUSY
        state.month = { ...MONTH, waiting: 22 }
        state.due = { c1: [WEEKLY, MONTHLY] }
        await run()
        expect(state.notices.map(([, , text, page]) => [(text as { key: string }).key, page])).toEqual([["notice_report_both", "week"]])
        state.copies.clear()
        state.notices = []
        state.due = { c1: [MONTHLY] }
        await run()
        expect(state.notices).toEqual([["o1", "COMPANY_REPORT", { key: "notice_report_month", params: { waiting: waiting(22), late: "" } }, "month"]])
    })

    it("goes to someone with the email off, and before an email that fails", async () => {
        state.report = BUSY
        state.people.o1.companyReportEmails = false
        await run()
        expect(state.notices).toHaveLength(1)
        state.copies.clear()
        state.people.o1.companyReportEmails = true
        state.send = async () => { throw Object.assign(new Error("refused"), { responseCode: 550 }) }
        await expect(run()).rejects.toThrow()
        expect(state.notices).toHaveLength(2)
        // The second chance is the email's alone.
        state.send = async () => "SENT"
        await run()
        expect(state.notices).toHaveLength(2)
    })

    it("leads to the report, and nowhere else its address might say", async () => {
        const { noticeTarget } = await import("./notice-target")
        const to = (relatedId: string) => noticeTarget({ id: "n1", type: "COMPANY_REPORT", relatedId, messageKey: "notice_report_week", userId: "o1" })
        expect(["week", "month", "//evil.example"].map(to)).toEqual(["/dashboard?report=week", "/dashboard?report=month", null])
    })

    it("is one for both where two runs meet, not one from each", async () => {
        state.report = BUSY
        state.due = { c1: [WEEKLY, MONTHLY] }
        await Promise.all([run(), run(), run()])
        expect(state.notices.map(([, , text]) => (text as { key: string }).key)).toEqual(["notice_report_both"])
        expect(state.sent).toHaveLength(2)
    })

    it("that couldn't be written leaves its report for the next run, which does both, and stops no one else's", async () => {
        state.report = BUSY
        state.noticeFails = true
        await expect(run()).rejects.toThrow("Company reports: 1 didn't go, 0 emailed")
        expect(state.copies.size).toBe(0)
        state.noticeFails = false
        expect(await run()).toEqual({ reports: 1, emails: 1 })
        expect(state.notices).toHaveLength(1)
    })

    it("that couldn't be written doesn't hold the email of one put out before", async () => {
        state.report = BUSY
        state.send = async () => { throw Object.assign(new Error("refused"), { responseCode: 550 }) }
        await expect(run()).rejects.toThrow()
        state.send = async () => "SENT"
        state.sent = []
        state.due = { c1: [WEEKLY, MONTHLY] }
        state.noticeFails = true
        await expect(run()).rejects.toThrow("Company reports: 1 didn't go, 1 emailed")
        expect([...state.copies.keys()]).toEqual(["c1/o1/WEEKLY/2026-12-20"])
        expect(copy("c1", "o1")!.emailedAt).not.toBeNull()
    })
})

describe("one's own switch and red dot", () => {
    const owner = { id: "o1", role: "ADMIN", companyId: "c1", grants: "" }
    const call = async (path: "email" | "opened", method: "GET" | "PUT" | "POST", body?: unknown) => {
        const route = path === "email" ? await import("@/app/api/company-reports/email/route") : await import("@/app/api/company-reports/opened/route")
        const req = new Request(`http://localhost/api/company-reports/${path}`, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) })
        return (route as Record<string, any>)[method](req, { params: Promise.resolve({}) })
    }

    it("says whether theirs is on, and nothing to someone the reports don't go to", async () => {
        state.session = { user: owner }
        expect((await (await call("email", "GET")).json()).data).toEqual({ on: true })
        state.session = { user: { ...owner, id: "a9" } }
        expect((await (await call("email", "GET")).json()).data).toEqual({ on: null })
    })

    it("changes their own alone", async () => {
        state.session = { user: owner }
        expect((await call("email", "PUT", { on: false, userId: "o2" })).status).toBe(200)
        expect(state.saved).toEqual([["o1", false]])
        expect((await call("email", "PUT", { on: "no" })).status).toBe(400)
        state.session = { user: { ...owner, id: "a9" } }
        expect((await call("email", "PUT", { on: false })).status).toBe(403)
        expect(state.saved).toHaveLength(1)
    })

    it("marks the one they opened, their own alone", async () => {
        state.session = { user: owner }
        expect((await call("opened", "POST", { kind: "WEEKLY" })).status).toBe(200)
        expect((await call("opened", "POST", { kind: "MONTHLY" })).status).toBe(200)
        expect((await call("opened", "POST", { kind: "YEARLY" })).status).toBe(400)
        expect(state.saved).toEqual([["c1", "o1", "WEEKLY"], ["c1", "o1", "MONTHLY"]])
        state.session = { user: { ...owner, id: "a9" } }
        expect((await call("opened", "POST", { kind: "WEEKLY" })).status).toBe(403)
        expect(state.saved).toHaveLength(2)
    })

    const card = async () => renderToStaticMarkup(h((await import("@/components/profile/CompanyReportsEmailCard")).default))
    it("has a card on their profile once it's known the reports go to them", async () => {
        expect(await card()).toBe("")
        state.swr = { data: { on: null } }
        expect(await card()).toBe("")
        state.swr = { data: { on: true } }
        expect(await card()).toContain(`aria-label="${en.settings_turn_off} ${en.company_reports_email_label}"`)
        state.swr = { data: { on: false } }
        state.locale = "ar"
        expect(await card()).toContain(`aria-label="${ar.settings_turn_on} ${ar.company_reports_email_label}"`)
        // On one's own profile alone, where it's an Admin's.
        expect(readFileSync("components/EmployeeProfileForm.tsx", "utf8")).toContain("{access.companyReports && <CompanyReportsEmailCard />}")
    })
})

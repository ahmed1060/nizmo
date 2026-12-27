import { describe, expect, it } from "vitest"
import { companyReportEmail, saysSomething, type ReportEmailFacts } from "./company-report-email"
import type { WeekReport } from "./company-report-week"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * The week's report as an email (LATER_CHANGES_PLAN.md §7.73, PR 4): its
 * words in each language, where its links go, and what it never says.
 * Who's sent it, and when, is in lib/company-report-send.test.ts.
 */

const REPORT: WeekReport = {
    period: { from: "2026-12-20", to: "2026-12-26" },
    decisions: [
        { key: "taskReviews", count: 4, href: "/dashboard/tasks?status=PENDING_CONFIRMATION", oldestDays: 5 },
        { key: "expenses", count: 7, href: "/dashboard/costs?tab=expenses&status=WAITING", oldestDays: 0, total: 3250 },
    ],
    overdue: { tasks: { count: 5, href: "/dashboard/tasks?status=OVERDUE", oldestDays: 2 }, obligations: null, people: 4 },
    records: {
        soon: { count: 5, href: "/dashboard/records?expiry=soon", next: [{ client: { name: "Hope Co", nameAr: "شركة الأمل" }, section: "Licences", days: 5 }] },
        expired: { count: 59, href: "/dashboard/records?expiry=expired", oldestDays: 20 },
    },
    top: { href: "/dashboard/employees", people: [{ id: "e1", name: { firstName: "Sara", lastName: "Mahmoud", firstNameAr: "سارة", lastNameAr: "محمود" }, points: 19, count: 2, href: "/dashboard/employees/e1?mode=view" }] },
}
const NOTHING: WeekReport = {
    period: REPORT.period, decisions: [], overdue: { tasks: null, obligations: null, people: 0 },
    records: { soon: { count: 0, href: "/x", next: [] }, expired: { count: 0, href: "/x", oldestDays: null } }, top: { href: null, people: [] },
}
const email = (more: Partial<ReportEmailFacts> = {}) => {
    const language = more.language ?? "en"
    return companyReportEmail({
        language, t: key => (language === "ar" ? ar : en)[key], report: REPORT, origin: "https://nizmo.vercel.app", brand: null,
        person: { firstName: "Karim", lastName: "Adel", firstNameAr: "كريم", lastNameAr: "عادل" }, company: { name: "Al Noor Services", nameAr: "شركة النور للخدمات" }, ...more,
    })
}
// Names are kept whole in the plain text by marks that can't be seen (DESIGN.md §3.2), and Arabic's percent has one too.
const ISOLATES = new RegExp(`[${String.fromCharCode(0x2068, 0x2069, 0x061c)}]`, "g")
const lines = (text: string) => text.replace(ISOLATES, "").split("\n")

describe("the week's report as an email", () => {
    it("says how many of each, and the top three, in English", () => {
        const sent = email()
        expect(sent.subject).toBe("Week's report: 11 items waiting for your decision, 5 overdue")
        const said = lines(sent.text)
        expect(said[0]).toBe("Hello Karim Adel,")
        expect(said[1]).toMatch(/^Here is the summary for the week of 20.{1,3}26 Dec 2026\.$/)
        expect(said.slice(2)).toEqual([
            "",
            en.home_needs_decision, `- ${en.pending_task_reviews}: 4`, `- ${en.home_employee_expenses}: 7`,
            "",
            `${en.home_overdue_work} (People: 4)`, `- ${en.overdue_tasks}: 5`,
            "",
            en.home_client_records, `- ${en.company_reports_records_soon}: 5`, `- ${en.company_reports_records_expired}: 59`,
            "",
            en.company_reports_top, "- Sara Mahmoud: 95%",
            "",
            "Open the week's report: https://nizmo.vercel.app/dashboard?report=week",
            "",
            en.company_reports_email_foot,
            "Privacy policy: https://nizmo.vercel.app/privacy",
        ])
    })

    it("is in Arabic's own digits and forms, right to left", () => {
        const sent = email({ language: "ar" })
        expect(sent.subject).toBe("تقرير الأسبوع: ١١ بندًا بحاجة لقرارك و٥ أعمال متأخرة")
        expect(lines(sent.text)[0]).toBe("مرحبًا كريم عادل،")
        expect(lines(sent.text)).toContain("- سارة محمود: ٩٥٪")
        expect(sent.html).toContain('<html lang="ar" dir="rtl">')
        expect(sent.html).toContain("<bdi>شركة النور للخدمات</bdi>")
    })

    it("links each number to its list, on Nizmo's own address", () => {
        const { html } = email()
        for (const path of ["/dashboard/tasks?status=PENDING_CONFIRMATION", "/dashboard/costs?tab=expenses&amp;status=WAITING", "/dashboard/tasks?status=OVERDUE", "/dashboard/records?expiry=soon", "/dashboard/records?expiry=expired", "/dashboard?report=week"]) {
            expect(html).toContain(`href="https://nizmo.vercel.app${path}"`)
        }
        for (const [, href] of html.matchAll(/href="([^"]*)"/g)) expect(href).toMatch(/^https:\/\/nizmo\.vercel\.app\//)
    })

    it("has no amount and no client's name, in either part", () => {
        const { text, html } = email()
        for (const said of [text, html]) for (const kept of ["3,250", "3250", "EGP", "Hope Co", "Licences"]) expect(said).not.toContain(kept)
    })

    it("keeps a name's own code out of the email's", () => {
        const { html, subject } = email({ person: { firstName: "<b>Karim", lastName: "Adel" }, company: { name: "A & B <i>" } })
        expect(html).toContain("&lt;b&gt;Karim Adel")
        expect(html).toContain("A &amp; B &lt;i&gt;")
        expect(subject).not.toContain("<")
    })

    it("is from Nizmo, with no one to reply to", () => {
        expect(email()).toMatchObject({ fromName: "Nizmo", replyTo: null })
    })

    it.each([
        ["only what's late", { ...NOTHING, overdue: REPORT.overdue }, "Week's report: 5 overdue"],
        ["only what waits", { ...NOTHING, decisions: [{ ...REPORT.decisions![0], count: 1 }] }, "Week's report: 1 item waiting for your decision"],
        ["only records", { ...NOTHING, records: REPORT.records }, en.company_reports_email_subject_records],
        ["nothing", NOTHING, en.company_reports_email_subject_none],
    ])("has a subject for %s", (_, report, subject) => {
        const sent = email({ report })
        expect(sent.subject).toBe(subject)
        expect(sent.text.includes(en.company_reports_email_nothing)).toBe(report === NOTHING)
    })

    it("is there to send only where its reader has a part of it", () => {
        expect(saysSomething(NOTHING)).toBe(true)
        expect(saysSomething({ period: REPORT.period, decisions: null, overdue: null, records: null, top: null })).toBe(false)
    })
})

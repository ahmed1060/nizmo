import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * Payroll's Approve while anything of the month waits for a decision
 * (LATER_CHANGES_PLAN.md §7.85; ATTENDANCE_PLAN.md §6.9, §12.1, PR 276; DESIGN.md
 * §5.5, Dialog): in place of asking, the window says so, lists each kind
 * under a heading, opening where it's decided, and offers Close. Scans with
 * no employee are a warning, which stops nothing.
 */

const state = { locale: "en" as "en" | "ar" }
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: state.locale, isRtl: state.locale === "ar", t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }),
}))

const days = [
    { userId: "e1", name: "Ehab One", date: "2026-10-04", status: "INCOMPLETE" as const, firstIn: "2026-10-04T09:40:00.000Z", lastOut: null },
    { userId: "e1", name: "Ehab One", date: "2026-10-05", status: "TO_CONFIRM" as const, firstIn: "2026-10-05T09:00:00.000Z", lastOut: "2026-10-05T13:30:00.000Z" },
]
// As the markup writes them.
const esc = (text: string) => text.replace(/'/g, "&#x27;")
const settle = (fields: Record<string, unknown> = {}) => ({ count: 2, byStatus: { INCOMPLETE: 1, TO_CONFIRM: 1 }, days, requests: {}, ...fields })
const nothing = { count: 0, byStatus: { INCOMPLETE: 0, TO_CONFIRM: 0 }, days: [] }
type Suspended = { userId: string; name: string; nameAr?: string | null; undecidedDays: number }

async function render(locale: "en" | "ar" = "en", fields: Record<string, unknown> = {}, { suspended = [] as Suspended[], decides = true } = {}) {
    state.locale = locale
    const { WaitingDecisions } = await import("@/app/(dashboard)/dashboard/payroll/SettleFirst")
    return renderToStaticMarkup(h(WaitingDecisions, { settle: settle(fields), suspended, year: 2026, month: 10, onDecide: decides ? () => {} : undefined }))
}
async function warnings(locale: "en" | "ar", fields: Record<string, unknown>) {
    state.locale = locale
    const { ApproveWarnings } = await import("@/app/(dashboard)/dashboard/payroll/SettleFirst")
    return renderToStaticMarkup(h(ApproveWarnings, { settle: settle(fields) }))
}
const heading = (text: string) => new RegExp(`<section aria-labelledby="([^"]+)"><h3 id="\\1" class="ui-subsection-title">${text}</h3>`)

describe("the days to settle before a month's payroll is approved", () => {
    it("says why, then a row for each, opening the Exceptions screen on its day and kind", async () => {
        const html = await render()
        expect(html).toContain(`<p>${esc(en.payroll_waits_msg.replace("{period}", "October 2026"))}</p>`)
        expect(html).toMatch(heading(en.payroll_waits_days))
        expect(html).toContain('href="/dashboard/attendance?tab=exceptions&amp;year=2026&amp;month=10&amp;day=4&amp;kind=incomplete"')
        expect(html).toContain('href="/dashboard/attendance?tab=exceptions&amp;year=2026&amp;month=10&amp;day=5&amp;kind=departure"')
        expect(html.match(/<li/g)).toHaveLength(2)
    })

    it("names each day's person, date, what it waits on and its scans", async () => {
        const html = await render()
        expect(html).toContain("Ehab One")
        expect(html).toContain("Sun 4 Oct")
        expect(html).toContain(en.exc_tab_incomplete)
        expect(html).toContain(en.exc_tab_departure)
        expect(html).toContain(`${en.exc_punched}: <bdi>09:40</bdi>`)
        expect(html).toContain(`${en.exc_punched}: <bdi>09:00–13:30</bdi>`)
    })

    it("names each day's person in the page's language, their Arabic name where they have one (LATER_CHANGES_PLAN.md §3.1, 8m)", async () => {
        const named = days.map(d => ({ ...d, nameAr: "إيهاب واحد" }))
        const html = await render("ar", { days: named })
        expect(html).toContain("إيهاب واحد")
        expect(html).not.toContain("Ehab One")
        // One with no Arabic name keeps the English; an English page has the English.
        expect(await render("ar")).toContain("Ehab One")
        expect(await render("en", { days: named })).toContain("Ehab One")
    })

    it("in Arabic, its words, dates and digits", async () => {
        const html = await render("ar")
        expect(html).toContain(ar.payroll_waits_msg.replace("{period}", "أكتوبر ٢٠٢٦"))
        expect(html).toContain(ar.exc_tab_incomplete)
        expect(html).toContain(ar.exc_tab_departure)
        expect(html).toContain("<bdi>٠٩:٤٠</bdi>")
        expect(html).toContain("أكتوبر")
    })

    it("names a pending task check-in and links directly to the task", async () => {
        const html = await render("en", {
            count: 1, days: [], byStatus: { INCOMPLETE: 0, TO_CONFIRM: 0 },
            taskCheckIns: [{ userId: "e1", name: "Ehab One", date: "2026-10-04", taskId: "t1", taskTitle: "Count the stock" }],
        })
        expect(html).toContain('href="/dashboard/tasks/t1"')
        expect(html).toContain("Ehab One")
        expect(html).toContain("Sun 4 Oct")
        expect(html).toContain("Count the stock")
        expect(html).toContain("Task check-in to review")
    })

    it("shows the task check-in row in Arabic with the employee's Arabic name", async () => {
        const html = await render("ar", {
            count: 1, days: [], byStatus: { INCOMPLETE: 0, TO_CONFIRM: 0 },
            taskCheckIns: [{ userId: "e1", name: "Ehab One", nameAr: "إيهاب واحد", date: "2026-10-04", taskId: "t1", taskTitle: "جرد المخزون" }],
        })
        expect(html).toContain('href="/dashboard/tasks/t1"')
        expect(html).toContain("إيهاب واحد")
        expect(html).toContain("جرد المخزون")
        expect(html).toContain(ar.payroll_settle_task_check_in)
    })

    it("says how many more wait of each kind when it lists only some, each opening its own list on the month (review on PR 276)", async () => {
        const more = (n: string, kind: string) => esc(en.payroll_settle_more.replace("{n}", n).replace("{kind}", kind))
        // 51 departures to confirm and 1 punch missing: both listed ones shown, 50 departures left.
        const html = await render("en", { count: 52, byStatus: { INCOMPLETE: 1, TO_CONFIRM: 51 } })
        expect(html).toContain(more("50", en.exc_tab_departure))
        expect(html).toContain('href="/dashboard/attendance?tab=exceptions&amp;year=2026&amp;month=10&amp;kind=departure"')
        expect(html).not.toContain(more("0", en.exc_tab_incomplete))
        expect(html).not.toContain('month=10&amp;kind=incomplete"')
        // Some of each left over: a line for each.
        const both = await render("en", { count: 7, byStatus: { INCOMPLETE: 4, TO_CONFIRM: 3 } })
        expect(both).toContain(more("3", en.exc_tab_incomplete))
        expect(both).toContain(more("2", en.exc_tab_departure))
        // All listed: none.
        expect(await render()).not.toContain(esc(en.payroll_settle_more.split("{n}")[1].split("{kind}")[0]))
    })
})

describe("the rest that waits", () => {
    it("is a row for each kind of request with any, with how many, opening the Requests page on it", async () => {
        const html = await render("en", { ...nothing, requests: { overtime: 3, leave: 1, permissions: 1, missions: 0, missing: 0, checkIns: 2, phones: 1, advances: 1 } })
        expect(html).toMatch(heading(en.payroll_undecided_title))
        for (const kind of ["overtime", "dayOff", "permission", "flagged", "phone", "salaryAdvance"]) {
            expect(html, kind).toContain(`href="/dashboard/requests?tab=review&amp;kind=${kind}&amp;show=waiting"`)
        }
        expect(html).not.toContain("kind=missingPunch")
        expect(html).not.toContain("kind=mission&")
        expect(html).toContain(en.payroll_undecided_permissions)
        expect(html).toMatch(/<span class="ui-row-end"><span class="ui-num">3<\/span><\/span>/)
        // No days wait, so nothing of them.
        expect(html).not.toContain(en.payroll_waits_days)
    })

    it("names the check-ins Nizmo's team reviews apart, with nothing of the company's to open", async () => {
        const html = await render("en", { ...nothing, nizmoCheckIns: 1 })
        expect(html).toMatch(heading(en.payroll_undecided_title))
        expect(html).toContain(esc(en.payroll_undecided_check_ins_nizmo))
        expect(html).not.toContain("kind=flagged")
    })

    it("counts lateness and absence nobody reviewed, opening each on Exceptions, by month where the payroll month touches two", async () => {
        const one = await render("en", { ...nothing, unreviewed: [{ year: 2026, month: 10, lateEarly: 5, absent: 2 }] })
        expect(one).toMatch(heading(en.payroll_waits_unreviewed))
        expect(one).toContain('href="/dashboard/attendance?tab=exceptions&amp;year=2026&amp;month=10&amp;kind=lateEarly"')
        expect(one).toContain('href="/dashboard/attendance?tab=exceptions&amp;year=2026&amp;month=10&amp;kind=absent"')
        // The button that deducts them all is attendance's, never here.
        expect(one).not.toContain(en.exc_accept_all)
        const two = await render("en", { ...nothing, unreviewed: [{ year: 2026, month: 9, lateEarly: 1, absent: 0 }, { year: 2026, month: 10, lateEarly: 0, absent: 2 }] })
        expect(two).toContain("September 2026")
        expect(two).toContain('month=9&amp;kind=lateEarly"')
        expect(two).not.toContain('month=9&amp;kind=absent"')
        expect(two).toContain('month=10&amp;kind=absent"')
    })

    it("names whose suspended days are undecided, with the button for whoever decides them", async () => {
        const suspended = [{ userId: "e2", name: "Nour Two", nameAr: "نور اثنان", undecidedDays: 3 }]
        const html = await render("en", nothing, { suspended })
        expect(html).toMatch(heading(en.payroll_waits_suspended))
        expect(html).toContain("Nour Two")
        expect(html).toContain(`aria-label="${en.suspended_days_decide_for.replace("{name}", "Nour Two")}"`)
        expect(await render("en", nothing, { suspended, decides: false })).not.toContain("<button")
        expect(await render("ar", nothing, { suspended })).toContain("نور اثنان")
    })

    it("counts the expenses waiting for approval, opening them", async () => {
        const html = await render("en", { ...nothing, expenses: 2 })
        expect(html).toMatch(heading(en.payroll_waits_expenses))
        expect(html).toContain('href="/dashboard/costs?tab=expenses&amp;status=WAITING"')
    })

    it("in Arabic, its words and digits", async () => {
        const html = await render("ar", { ...nothing, requests: { missing: 12 }, expenses: 4 })
        expect(html).toContain(ar.payroll_undecided_title)
        expect(html).toContain(ar.payroll_undecided_missing)
        expect(html).toContain("١٢")
        expect(html).toContain(ar.payroll_waits_expenses_row)
        expect(html).toContain("٤")
    })
})

describe("what approving only warns of", () => {
    it("is the scans with no employee, opening where they're matched, and nothing with none", async () => {
        const html = await warnings("en", { ...nothing, unmatched: 3 })
        expect(html).toMatch(heading(en.payroll_warns_title))
        expect(html).toContain(esc(en.payroll_warns_msg))
        expect(html).toContain('href="/dashboard/attendance?tab=numbers"')
        expect(html).toContain('<span class="ui-num">3</span>')
        expect(await warnings("ar", { ...nothing, unmatched: 3 })).toContain("٣")
        expect(await warnings("en", { ...nothing, unmatched: 0 })).toBe("")
    })
})

describe("Payroll's Approve uses them", () => {
    const PAGE = readFileSync("app/(dashboard)/dashboard/payroll/page.tsx", "utf8")
    const dialog = PAGE.slice(PAGE.indexOf("open={confirming?.kind === 'approve'}"), PAGE.indexOf("open={confirming?.kind === 'paid'}"))

    it("says what waits in place of asking, with Close in place of Approve", () => {
        expect(dialog).toContain("<WaitingDecisions settle={settle} suspended={suspended} year={year} month={month}")
        expect(dialog).toContain("title={t(waits ? 'payroll_settle_title' : 'payroll_approve_title')}")
        expect(dialog).toMatch(/actions=\{waits\s*\?\s*<Button onClick=\{closeConfirm\}>\{t\('close'\)\}<\/Button>/)
        expect(PAGE).toContain("const waits = (settle ? waitingInAll(settle) : 0) > 0 || suspended.length > 0")
    })

    it("asks, with the warnings, once nothing waits", () => {
        expect(dialog).toContain("<ApproveWarnings settle={settle} />")
        expect(dialog.indexOf("<ApproveWarnings")).toBeGreaterThan(dialog.indexOf("t('payroll_approve_msg')"))
    })

    it("stays open and shows what waits when the server refuses for it", () => {
        expect(PAGE).toContain("body?.details?.code === 'DAYS_TO_SETTLE'")
        expect(PAGE.slice(PAGE.indexOf("body?.details?.code === 'SUSPENSION_UNDECIDED'")).slice(0, 160)).toContain("return 'settle'")
        expect(dialog).toContain("if ((await approve()) !== 'settle') setConfirming(null)")
    })

    it("reads what waits from the register, or from the refusal when the register read again can't show it (review on PR 276)", () => {
        // An approval undone takes the recompute that found the day with it.
        expect(PAGE).toContain("setRefused(body.details.waiting ?? null)")
        expect(PAGE).toContain("const settle = view?.toSettle && waitingInAll(view.toSettle) > 0 ? view.toSettle : refused ?? view?.toSettle ?? null")
        // Forgotten when the window opens again, and with the company or month.
        expect(PAGE).toContain("const openApprove = () => { setRefused(null); setConfirming({ kind: 'approve' }) }")
        expect(PAGE.slice(PAGE.indexOf("if (scope !== scopeShown) {"), PAGE.indexOf("const { can } = useCan()"))).toContain("setRefused(null)")
    })
})

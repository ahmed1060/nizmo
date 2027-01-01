import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * Payroll's register on the building blocks, its top first (UI_PLAN.md §5
 * step 5): the page header with its status and the draft's buttons, the
 * month it's for picked under it (DESIGN.md §5.3), the totals as tiles with
 * the file beside them, and paying and sending in one card.
 */

const state = {
    locale: "en" as "en" | "ar",
    role: "ADMIN",
    grants: new Set<string>(),
    keys: [] as (string | null)[],
    result: {} as { data?: unknown; error?: unknown; isLoading?: boolean },
    /** Pages of attendance changed after payroll, as the server sends them. */
    discrepancies: undefined as unknown[] | undefined,
    /** The page's address, after the "?" (DESIGN.md §5.3). */
    search: "",
    /** The company in view, from the top bar's switcher; null is All companies. */
    company: null as string | null,
    /** The modules the company's package has (PR 425): none unless asked. */
    modules: new Set<string>(),
}
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: state.role } }, status: "authenticated" }) }))
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: state.locale, t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }),
}))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/useCan", () => ({ useCan: () => ({ can: (p: string) => state.grants.has(p) }) }))
vi.mock("@/lib/features/useFeatures", () => ({ useFeatures: () => ({ has: (m: string) => state.modules.has(m) }) }))
vi.mock("swr", () => ({
    default: (key: string | null) => {
        state.keys.push(key)
        const idle = { data: undefined, error: undefined, isLoading: false, isValidating: false, mutate: async () => {} }
        return key ? { ...idle, ...state.result } : idle
    },
}))
vi.mock("next/navigation", () => ({
    useSearchParams: () => new URLSearchParams(state.search),
    usePathname: () => "/dashboard/payroll",
    useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }),
}))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: state.company }) }))
vi.mock("swr/infinite", () => ({ default: () => ({ data: state.discrepancies, mutate: async () => {}, size: 1, setSize: () => {} }) }))

type View = Record<string, unknown>
const view = (fields: View = {}, register: View = {}): View => ({
    year: 2026, month: 10, payrollDay: 1, status: "DRAFT",
    // The month's payday as a date, and its period (LATER_CHANGES_PLAN.md §7.10, PR 430).
    payday: { date: "2026-11-01", changed: false }, period: { from: "2026-10-01", to: "2026-10-31" },
    approvableFrom: "2026-11-01", periodOver: true, settingClose: "2026-10-31",
    delivery: null, payslipIds: {},
    register: { entries: [], payableMinor: 1234500, carriedMinor: 0, includedCount: 12, excludedCount: 0, pendingDecisions: [], ...register },
    refused: [], variance: null, sinceDraft: null, draftSavedAt: null, debts: [],
    ...fields,
})
const delivery = (fields: View = {}) => ({ paidAt: null, batchSize: 25, sent: 3, sendable: 12, unsent: 9, ...fields })

async function page({ shows, role = "ADMIN", grants = [], locale = "en", discrepancies, search = "", company = null, modules = [] }: { shows?: View | "loading" | "failed"; role?: string; grants?: string[]; locale?: "en" | "ar"; discrepancies?: unknown[]; search?: string; company?: string | null; modules?: string[] } = {}) {
    state.discrepancies = discrepancies
    state.modules = new Set(modules)
    state.search = search
    state.company = company
    state.role = role
    state.grants = new Set(grants)
    state.locale = locale
    state.keys = []
    state.result = shows === "loading" ? { isLoading: true }
        : shows === "failed" ? { error: new Error("Request failed") }
            : { data: shows ? { data: shows } : undefined }
    const { default: PayrollRegisterPage } = await import("@/app/(dashboard)/dashboard/payroll/page")
    return renderToStaticMarkup(h(PayrollRegisterPage))
}
const header = (html: string) => html.slice(html.indexOf('class="ui-page-header"'), html.indexOf("</header>"))
const period = (html: string) => {
    const at = html.indexOf('class="ui-panel ui-period"')
    if (at < 0) return ""
    const next = ['<section', '<div class="ui-panel'].map(m => html.indexOf(m, at + 1)).filter(i => i > 0)
    return html.slice(at, next.length ? Math.min(...next) : undefined)
}
const totals = (html: string) => {
    const at = html.indexOf(`<h2 class="ui-section-title">${en.payroll_totals}</h2>`)
    return at < 0 ? "" : html.slice(html.lastIndexOf('<section class="ui-section">', at), html.indexOf("</section>", at))
}
// The delivery card, up to the totals after it.
const card = (html: string, title: string) => {
    const at = html.indexOf(`<h2 class="ui-card-title">${title}</h2>`)
    if (at < 0) return ""
    const end = html.indexOf('<section class="ui-section">', at)
    return html.slice(html.lastIndexOf('<section class="ui-panel ui-card">', at), end < 0 ? undefined : end)
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-10-15T09:00:00Z"))
})
afterEach(() => { vi.useRealTimers() })

describe("Payroll's page header", () => {
    it("names the register, with its status, the month it's for and its payday", async () => {
        const top = header(await page({ shows: view() }))
        expect(top).toContain('<h1 class="ui-page-title"><span class="ui-title-with-badge">Payroll register<span class="ui-badge ui-badge-neutral">Draft</span></span></h1>')
        // The payday was "Month 25": the month's label, not the payday's. Since PR 430, the payday as a date.
        expect(top).toContain('<p class="ui-page-subtitle">October 2026. Payday: Sunday 1 November')
        expect(header(await page({ shows: view({ status: "APPROVED" }) }))).toContain('<span class="ui-badge ui-badge-good">Approved</span>')
        expect(header(await page({ shows: view({ status: "PAID" }) }))).toContain('<span class="ui-badge ui-badge-good">Paid</span>')
    })

    it("says the month in the page's language, its digits too", async () => {
        const top = header(await page({ shows: view(), locale: "ar" }))
        expect(top).toContain("أكتوبر ٢٠٢٦. يوم الصرف: الأحد")
        expect(top).toContain("١ نوفمبر")
    })

    it("has no status until there's a register to have one", async () => {
        expect(header(await page({ shows: "loading" }))).not.toContain("ui-badge")
    })

    it("holds a draft's Save draft and Approve, for whoever may do each", async () => {
        const both = header(await page({ shows: view(), grants: ["payroll.prepare", "payroll.approve"] }))
        expect(both).toMatch(/<div class="ui-page-actions"><button type="button" class="ui-btn ui-btn-secondary">Save draft<\/button><button type="button" class="ui-btn ui-btn-primary">Approve<\/button><\/div>/)
        expect(header(await page({ shows: view(), grants: ["payroll.prepare"] }))).not.toContain(">Approve<")
        expect(header(await page({ shows: view(), grants: ["payroll.approve"] }))).not.toContain("Save draft")
        expect(header(await page({ shows: view() }))).not.toContain("ui-page-actions")
        // Approved, the figures are fixed: nothing to save or approve.
        expect(header(await page({ shows: view({ status: "APPROVED" }), grants: ["payroll.prepare", "payroll.approve"] }))).not.toContain("ui-page-actions")
    })

    it("offers Recalculate this month before Save draft, on a draft, to whoever may save it, where the company has attendance (PR 425)", async () => {
        const all = { grants: ["payroll.prepare", "payroll.approve"], modules: ["ATTENDANCE"] }
        expect(header(await page({ shows: view(), ...all }))).toMatch(/<div class="ui-page-actions"><button type="button" class="ui-btn ui-btn-secondary">Recalculate this month<\/button><button type="button" class="ui-btn ui-btn-secondary">Save draft<\/button><button type="button" class="ui-btn ui-btn-primary">Approve<\/button><\/div>/)
        expect(header(await page({ shows: view(), ...all, locale: "ar" }))).toContain(">إعادة احتساب هذا الشهر<")
        // Not without attendance, nor to whoever may only approve, nor once approved.
        expect(header(await page({ shows: view(), grants: all.grants }))).not.toContain("Recalculate")
        expect(header(await page({ shows: view(), grants: ["payroll.approve"], modules: all.modules }))).not.toContain("Recalculate")
        expect(header(await page({ shows: view({ status: "APPROVED" }), ...all }))).not.toContain("Recalculate")
    })

    it("doesn't offer to approve a month with nobody in it", async () => {
        const top = header(await page({ shows: view({}, { includedCount: 0 }), grants: ["payroll.approve"] }))
        expect(top).toMatch(/<button type="button" class="ui-btn ui-btn-primary" disabled="">Approve<\/button>/)
    })

    it("is the only header: not the old one with its colours typed in", async () => {
        const html = await page({ shows: view(), grants: ["payroll.prepare", "payroll.approve"] })
        expect(html).toContain('<div class="ui-page">')
        expect(html).not.toMatch(/<h1 style=/)
        expect(header(html)).not.toContain("<select")
    })
})

describe("the month Payroll is for", () => {
    it("is picked under the header, the month and the year each with its label", async () => {
        const html = await page({ shows: view() })
        const picker = period(html)
        expect(html.indexOf('class="ui-panel ui-period"')).toBeGreaterThan(html.indexOf("</header>"))
        expect(picker).toMatch(/<label for="[^"]+" class="ui-label">Month<\/label>/)
        expect(picker).toMatch(/<label for="[^"]+" class="ui-label">Year<\/label>/)
        expect(picker.match(/<option /g)?.length).toBe(12 + 5)
        expect(picker).toContain('<option value="10" selected="">October</option>')
        expect(picker).toContain('<option value="2026" selected="">2026</option>')
        expect(picker).not.toContain(">Company<")
    })

    it("names the months and years in the page's language", async () => {
        const picker = period(await page({ shows: view(), locale: "ar" }))
        expect(picker).toContain('<option value="10" selected="">أكتوبر</option>')
        expect(picker).toContain('<option value="2026" selected="">٢٠٢٦</option>')
    })

    it("opens on the month its address names, so a reload or a link keeps it", async () => {
        const html = await page({ shows: view(), search: "year=2025&month=3" })
        expect(header(html)).toContain('<p class="ui-page-subtitle">March 2025. Payday: ')
        expect(period(html)).toContain('<option value="3" selected="">March</option>')
        expect(period(html)).toContain('<option value="2025" selected="">2025</option>')
        expect(state.keys).toContain("/api/payroll/2025/3")
    })

    it("offers the year a link opened even when it's further off", async () => {
        const picker = period(await page({ shows: view(), search: "year=2019&month=3" }))
        expect(picker).toContain('<option value="2019" selected="">2019</option>')
    })

    it("opens on this month when its address names none it could be", async () => {
        await page({ shows: view(), search: "year=2026&month=13" })
        expect(state.keys).toContain("/api/payroll/2026/10")
    })

    it("has no company picker of its own: the Super Admin's is the company in view, from the top bar", async () => {
        const html = await page({ role: "SUPER_ADMIN", company: "c1", shows: view({ delivery: delivery() }) })
        expect(period(html)).not.toContain(">Company<")
        expect(state.keys).toContain("/api/payroll/2026/10?companyId=c1")
        expect(html).toContain('href="/api/payroll/2026/10/export?locale=en&amp;companyId=c1"')
    })
})

describe("what Payroll shows before its register", () => {
    it("asks the Super Admin to pick a company at the top, and asks the server nothing until then", async () => {
        const html = await page({ role: "SUPER_ADMIN" })
        expect(html).toContain(`<p class="ui-empty-title">${en.payroll_pick_company_hint}</p>`)
        expect(en.payroll_pick_company_hint).toBe("Pick a company at the top to see its register.")
        expect(state.keys.filter(k => k?.startsWith("/api/payroll"))).toEqual([])
    })

    it("says while the register loads", async () => {
        const html = await page({ shows: "loading" })
        expect(html).toMatch(/<div class="ui-panel" role="status"><div class="ui-empty">.*<p class="ui-empty-title">Loading the register…<\/p>/)
    })

    it("says when it didn't load, with Try again", async () => {
        const html = await page({ shows: "failed" })
        expect(html).toContain('<p class="ui-empty-title">Couldn&#x27;t load the register.</p>')
        expect(html).toMatch(/<button type="button" class="ui-btn ui-btn-secondary">Try again<\/button>/)
        expect(html).not.toContain(en.payroll_totals)
    })
})

describe("Payroll's totals", () => {
    it("are tiles under their heading", async () => {
        const part = totals(await page({ shows: view() }))
        expect(part).toContain('<dl class="ui-tiles">')
        expect(part).toContain("<dt>To be paid</dt><dd>12,345.00</dd>")
        expect(part).toContain("<dt>People</dt><dd>12</dd>")
        // Only when there are any.
        expect(part).not.toContain("Excluded")
        expect(part).not.toContain("Carried as debt")
        const more = totals(await page({ shows: view({}, { excludedCount: 2, carriedMinor: 50000 }) }))
        expect(more).toContain("<dt>Excluded</dt><dd>2</dd>")
        expect(more).toContain("<dt>Carried as debt</dt><dd>500.00</dd>")
    })

    it("count in the page's language", async () => {
        const part = await page({ shows: view(), locale: "ar" })
        expect(part).toContain(`<dt>${ar.payroll_included}</dt><dd>١٢</dd>`)
    })

    it("have the register's file beside their heading, once it's stored", async () => {
        expect(totals(await page({ shows: view() }))).not.toContain("/export")
        const part = totals(await page({ shows: view({ delivery: delivery() }) }))
        expect(part).toContain('<a class="ui-btn ui-btn-quiet ui-btn-sm" href="/api/payroll/2026/10/export?locale=en" download="">Download Excel</a>')
        // In the page's language (LATER_CHANGES_PLAN.md §7.84).
        expect(await page({ shows: view({ delivery: delivery() }), locale: "ar" })).toContain('href="/api/payroll/2026/10/export?locale=ar" download="">تنزيل ملف Excel</a>')
        // Not in the header, where it made three buttons beside Save draft and Approve.
        expect(header(await page({ shows: view({ delivery: delivery() }), grants: ["payroll.prepare", "payroll.approve"] }))).not.toContain("/export")
    })
})

describe("an approved month", () => {
    it("says its figures are the ones approved, in a card", async () => {
        const html = await page({ shows: view({ status: "APPROVED" }) })
        expect(html).toContain(`<section class="ui-panel ui-card"><p>${en.payroll_approved_locked}</p></section>`)
        expect(await page({ shows: view() })).not.toContain(en.payroll_approved_locked)
    })
})

describe("paying and sending", () => {
    const deliverer = ["payroll.issue_payslips", "payroll.mark_paid"]
    const approved = (d: View = {}) => view({ status: "APPROVED", delivery: delivery(d) })

    it("is one card, each half under its own title", async () => {
        const part = card(await page({ shows: approved(), grants: deliverer }), "Paying and sending")
        expect(part).toContain(`<p class="ui-card-note">${en.payroll_delivery_msg}</p>`)
        expect(part).toContain('<div class="ui-columns">')
        expect(part).toContain('<h3 class="ui-subsection-title">Send payslips</h3>')
        expect(part).toContain('<h3 class="ui-subsection-title">Mark as paid</h3>')
        expect(part).not.toContain("style=")
    })

    it("sends the next batch, and says how far it's got", async () => {
        const part = card(await page({ shows: approved(), grants: deliverer }), "Paying and sending")
        expect(part).toContain("3 of 12 sent")
        expect(part).toMatch(/<button type="button" class="ui-btn ui-btn-primary">Send next 9<\/button>/)
        const sent = card(await page({ shows: approved({ sent: 12, unsent: 0 }), grants: deliverer }), "Paying and sending")
        expect(sent).toContain(en.payroll_issue_all_sent)
        expect(sent).not.toContain("Send next")
        expect(card(await page({ shows: approved({ sendable: 0, sent: 0, unsent: 0 }), grants: deliverer }), "Paying and sending")).toContain(en.payroll_issue_none)
    })

    it("records the payment on a day picked as a field, with its hint", async () => {
        const part = card(await page({ shows: approved(), grants: deliverer }), "Paying and sending")
        expect(part).toMatch(/<label for="[^"]+" class="ui-label">Payment date<\/label>/)
        expect(part).toContain(`class="ui-hint">${en.payroll_paid_date_hint}</span>`)
        expect(part).toMatch(/<button type="button" class="ui-btn ui-btn-secondary">Mark as paid<\/button>/)
        const paid = card(await page({ shows: view({ status: "PAID", delivery: delivery({ paidAt: "2026-10-26T00:00:00.000Z" }) }), grants: deliverer }), "Paying and sending")
        expect(paid).toContain("Paid on 26 Oct 2026")
        expect(paid).not.toContain("Payment date")
    })

    it("offers each half's button only to whoever may do it", async () => {
        const sender = card(await page({ shows: approved(), grants: ["payroll.issue_payslips"] }), "Paying and sending")
        expect(sender).toContain("Send next 9")
        expect(sender).not.toContain("Payment date")
        const payer = card(await page({ shows: approved(), grants: ["payroll.mark_paid"] }), "Paying and sending")
        expect(payer).not.toContain("Send next")
        expect(payer).toContain("Payment date")
        expect(await page({ shows: approved() })).not.toContain("Paying and sending")
        // Not before it's approved.
        expect(await page({ shows: view({ delivery: delivery() }), grants: deliverer })).not.toContain("Paying and sending")
    })
})

// ── Part 2: the review cards (UI_PLAN.md §5 step 5) ──

/** A card by its title: the card's own tag, and all it holds. */
const reviewCard = (html: string, title: string) => {
    const at = html.indexOf(`<h2 class="ui-card-title">${title}`)
    if (at < 0) return ""
    return html.slice(html.lastIndexOf('<section class="ui-panel ui-card"', at), html.indexOf("</section>", at) + "</section>".length)
}
const person = (fields: View) => ({ userId: "u", name: "Mona Adel", previousMinor: 100000, currentMinor: 120000, deltaMinor: 20000, kind: "CHANGED", ...fields })

describe("what changed since the draft was saved", () => {
    const moved = { deltaMinor: 15050, people: [person({ userId: "a" }), person({ userId: "b", name: "", deltaMinor: -4950, kind: "GONE" }), person({ userId: "c", name: "Same One", kind: "SAME", deltaMinor: 0 })] }

    it("is a card that waits on someone, its total beside its title, a row for each who moved", async () => {
        const part = reviewCard(await page({ shows: view({ sinceDraft: moved, draftSavedAt: "2026-10-30T10:15:00Z" }) }), en.payroll_since_draft)
        expect(part).toMatch(/^<section class="ui-panel ui-card" data-tone="waiting"><div class="ui-card-head"><h2 class="ui-card-title">[^<]+<\/h2><strong class="ui-num">\+150\.50<\/strong><\/div>/)
        expect(part).toContain("30 Oct 2026")
        expect(part).toMatch(/<span class="ui-item-title">Mona Adel<\/span><span class="ui-item-detail">Changed<\/span><\/span><span class="ui-row-end"><span class="ui-num">\+200\.00<\/span>/)
        // A row only the draft had has no name to give, and says so, once.
        expect(part).toContain(`<span class="ui-item-title">${en.payroll_since_draft_gone}</span></span>`)
        expect(part).toContain("−49.50")
        expect(part).not.toContain("Same One")
        expect(part).not.toContain("style=")
    })

    it("is only there while it's a draft, and only when someone moved", async () => {
        expect(await page({ shows: view({ status: "APPROVED", sinceDraft: moved }) })).not.toContain(en.payroll_since_draft)
        expect(await page({ shows: view({ sinceDraft: { deltaMinor: 0, people: [person({ kind: "SAME" })] } }) })).not.toContain(en.payroll_since_draft)
    })
})

describe("the change since last month", () => {
    it("is a card with its total beside its title and a row for each who changed", async () => {
        const part = reviewCard(await page({ shows: view({ variance: { previousTotalMinor: 0, currentTotalMinor: 0, deltaMinor: 20000, people: [person({}), person({ userId: "n", name: "New One", kind: "NEW" })] } }) }), en.payroll_variance)
        expect(part).toMatch(/^<section class="ui-panel ui-card"><div class="ui-card-head"><h2 class="ui-card-title">[^<]+<\/h2><strong class="ui-num">\+200\.00<\/strong><\/div>/)
        expect(part).toContain('<span class="ui-item-title">New One</span><span class="ui-item-detail">New</span>')
        expect(part).not.toContain("style=")
    })

    it("tells nothing to compare against from nothing changed", async () => {
        expect(reviewCard(await page({ shows: view() }), en.payroll_variance)).toContain(`<p class="ui-card-note">${en.payroll_no_previous}</p>`)
        expect(reviewCard(await page({ shows: view({ variance: { previousTotalMinor: 0, currentTotalMinor: 0, deltaMinor: 0, people: [person({ kind: "SAME", deltaMinor: 0 })] } }) }), en.payroll_variance))
            .toContain(`<p class="ui-card-note">${en.payroll_variance_SAME}</p>`)
    })

    it("says how many more changed than it lists", async () => {
        const people = Array.from({ length: 11 }, (_, i) => person({ userId: `p${i}`, name: `Person ${i}` }))
        const part = reviewCard(await page({ shows: view({ variance: { previousTotalMinor: 0, currentTotalMinor: 0, deltaMinor: 0, people } }) }), en.payroll_variance)
        expect(part.match(/<li>/g)).toHaveLength(8)
        expect(part).toContain(`<p class="ui-card-note">${en.payroll_variance_more.replace("{n}", "3")}</p>`)
    })
})

describe("suspended days, decided for the month (LATER_CHANGES_PLAN.md §7.71)", () => {
    const pending = { pendingDecisions: [{ userId: "a", name: "Mona Adel", undecidedDays: 3 }] }
    const decided = { decidedSuspensions: [{ userId: "b", name: "Hana Ali", nameAr: null, deducted: 9, paid: 0 }, { userId: "c", name: "Omar Nabil", nameAr: null, deducted: 0, paid: 2 }] }
    const button = (key: "decide" | "change", name: string) => `<button type="button" class="ui-btn ui-btn-secondary ui-btn-sm" aria-label="${en[`suspended_days_${key}_for`].replace("{name}", name)}">${en[`suspended_days_${key}`]}</button>`

    it("not yet decided, are a card that waits on someone, with the choice beside each name and nothing to tick", async () => {
        for (const grant of ["payroll.prepare", "payroll.approve"]) {
            const part = reviewCard(await page({ shows: view({}, pending), grants: [grant] }), en.payroll_pending_decisions)
            expect(part).toMatch(/^<section class="ui-panel ui-card" data-tone="waiting">/)
            expect(part).toContain('<span class="ui-item-title">Mona Adel</span>')
            expect(part).toContain(en.payroll_undecided_days.replace("{n}", "3"))
            expect(part).toContain(button("decide", "Mona Adel"))
            expect(part).not.toContain("checkbox")
            expect(part).not.toContain("style=")
        }
    })

    it("decided, say what was decided, and may be changed while the month is a draft", async () => {
        const part = reviewCard(await page({ shows: view({}, decided), grants: ["payroll.prepare"] }), en.suspended_days_title)
        expect(part).toContain("9 days deducted")
        expect(part).toContain("2 days paid")
        expect(part).toContain(button("change", "Hana Ali"))
        expect(reviewCard(await page({ shows: view({ status: "APPROVED" }, decided), grants: ["payroll.prepare"] }), en.suspended_days_title)).toBe("")
    })

    it("are only read by whoever neither saves nor approves, once approved, and before the month begins", async () => {
        for (const shows of [{ shows: view({}, pending), grants: ["payroll.view"] }, { shows: view({ status: "APPROVED" }, pending), grants: ["payroll.approve"] },
            { shows: view({}, pending), grants: ["payroll.approve"], search: "year=2026&month=11" }]) {
            expect(reviewCard(await page(shows), en.payroll_pending_decisions)).not.toContain("<button")
        }
    })
})

describe("debts over the company's limit (LATER_CHANGES_PLAN.md §7.12)", () => {
    const line = (label: string, amountMinor: number, source: string, kind = "DEDUCTION") => ({ kind, label, amountMinor, source, sourceId: "s1" })
    const entry = (userId: string, name: string, nameAr: string | null, lines: unknown[]) => ({
        userId, name, nameAr, lines, totals: { earningsMinor: 1000000, deductionsMinor: 0, netMinor: 600000, carriedMinor: 0 }, daysPaid: 30, wholeMonth: true, undecidedDays: 0, excluded: false,
    })
    const entries = [
        entry("k", "Karim Adel", "كريم عادل", [line("Salary", 1000000, "SALARY", "EARNING"), line("Social insurance", 100000, "SOCIAL_INSURANCE"), line("Salary advance, installment 3 of 6", 200000, "SALARY_ADVANCE"), line("Debt repayment", 100000, "DEBT_RECOVERY")]),
        entry("y", "Yasmin Hassan", null, [line("Salary", 1200000, "SALARY", "EARNING"), line("Debt repayment", 290000, "DEBT_RECOVERY")]),
        entry("s", "Salma Nabil", null, [line("Salary", 1500000, "SALARY", "EARNING")]),
    ]
    const move = {
        id: "a1", amountMinor: 1200000, months: 6, taken: 2, paidMinor: 400000, leftMinor: 800000, approvedOn: "2026-07-20", repaid: false,
        next: { year: 2026, month: 10, number: 3, amountMinor: 200000 }, settled: null, moveTo: [{ year: 2026, month: 11 }], atEnd: null, owed: false,
    }
    const people = [{ userId: "k", netMinor: 900000, capMinor: 225000, takenMinor: 300000, move }, { userId: "y", netMinor: 1080000, capMinor: 270000, takenMinor: 290000, move: null }]
    const over = (fields: View = {}) => view({ debtsOver: { percent: 25, people }, ...fields }, { entries })
    const warning = async (shown: Parameters<typeof page>[0]) => reviewCard(await page(shown), (shown?.locale === "ar" ? ar : en).payroll_debts_over)

    it("are a card that waits on someone: who, how much for debts, its share of the net pay and how much over", async () => {
        const part = await warning({ shows: over() })
        expect(part).toMatch(/^<section class="ui-panel ui-card" data-tone="waiting">/)
        expect(part).toContain("over 25% of the monthly net pay")
        expect(part).toContain("3,000.00 taken for debts, 33.33% of net pay")
        expect(part).toContain("750.00 over the limit")
        expect(part).toContain("2,900.00 taken for debts, 26.85% of net pay")
        expect(part).not.toContain("Salma Nabil")
        expect(part).not.toContain("style=")
    })

    it("open to how it was worked out: the net pay, the limit and each debt's line, no other deduction", async () => {
        const part = await warning({ shows: over() })
        const lines = part.slice(part.indexOf("ui-row-lines"), part.indexOf("Yasmin Hassan"))
        expect(lines).toContain('<li><span>Monthly net pay</span><span class="ui-num">9,000.00</span></li><li><span>Most for debts (25%)</span><span class="ui-num">2,250.00</span></li>')
        expect(lines).toContain('<li><span>Salary advance, installment 3 of 6</span><span class="ui-num">−2,000.00</span></li><li><span>Debt repayment</span><span class="ui-num">−1,000.00</span></li>')
        expect(lines).not.toContain("Social insurance")
    })

    it("offer to move the installment beside whoever has one to move, named for them", async () => {
        const part = await warning({ shows: over() })
        expect(part).toContain(`<button type="button" class="ui-btn ui-btn-secondary ui-btn-sm" aria-label="${en.salary_advance_move_for.replace("{name}", "Karim Adel").replace("'", "&#x27;")}">${en.salary_advance_move_button}</button>`)
        expect(part.split(`>${en.salary_advance_move_button}</button>`)).toHaveLength(2)
    })

    it("mark the same people in everyone on the register", async () => {
        const html = await page({ shows: over() })
        const badge = `<span class="ui-badge ui-badge-waiting">${en.payroll_debts_over_badge}</span>`
        expect(html).toContain(`Karim Adel${badge}`)
        expect(html).toContain(`Yasmin Hassan${badge}`)
        expect(html).not.toContain(`Salma Nabil${badge}`)
    })

    it("say it in Arabic, with its names and digits", async () => {
        const part = await warning({ shows: over(), locale: "ar" })
        expect(part).toContain("كريم عادل")
        expect(part).toContain("أي ٣٣٫٣٣٪ من صافي الراتب")
        expect(part).toContain("سلفة راتب، القسط ٣ من ٦")
    })

    it("say no share where there's no net pay to be a share of", async () => {
        const part = await warning({ shows: over({ debtsOver: { percent: 25, people: [{ ...people[1], netMinor: 0, capMinor: 0 }] } }) })
        expect(part).toContain("2,900.00 taken for debts<")
        expect(part).not.toMatch(/Infinity|NaN/)
    })

    it("aren't there while nobody's are, nor from a server still on the code before it", async () => {
        for (const shows of [over({ debtsOver: null }), over({ debtsOver: undefined })]) {
            const html = await page({ shows })
            expect(html).not.toContain(en.payroll_debts_over)
        }
    })
})

describe("people whose month can't be worked out", () => {
    it("is a card that says something's wrong, a row for each with why", async () => {
        const part = reviewCard(await page({ shows: view({ refused: [{ userId: "a", name: "Mona Adel", reason: "No salary on record" }] }) }), en.payroll_refused)
        expect(part).toMatch(/^<section class="ui-panel ui-card" data-tone="problem">/)
        expect(part).toContain('<span class="ui-item-title">Mona Adel</span><span class="ui-item-detail">No salary on record</span>')
        expect(part).not.toContain("style=")
    })
})

describe("attendance in payroll", () => {
    const entries = [{ userId: "a", name: "Mona Adel", lines: [], totals: { earningsMinor: 0, deductionsMinor: 0, netMinor: 0, carriedMinor: 0 }, daysPaid: 31, wholeMonth: true, undecidedDays: 0, excluded: false }]

    it("before it reaches payslips, shows what it would cost each person, deducted from nobody", async () => {
        const part = reviewCard(await page({ shows: view({ attendance: { reachesPayroll: false, from: null, discrepanciesOpen: 0, byPerson: { a: { lateness: 5000, earlyLeave: 0, absence: 10000, overtime: 2500, missionAllowance: 0 } } } }, { entries }) }), en.attpay_dry_title)
        expect(part).toMatch(/^<section class="ui-panel ui-card">/)
        expect(part).toContain("150.00")
        expect(part).toContain('<span class="ui-item-title">Mona Adel</span>')
        expect(part).toContain('<span class="ui-num">−150.00 · +25.00</span>')
        expect(part).not.toContain("style=")
        // No mission allowance that month: nothing is said of one.
        expect(part).not.toContain("mission allowance")
    })

    it("counts what the mission allowance would add with each person's overtime, and says its total (§6.10, PR 288)", async () => {
        const part = reviewCard(await page({ shows: view({ attendance: { reachesPayroll: false, from: null, discrepanciesOpen: 0, byPerson: { a: { lateness: 0, earlyLeave: 0, absence: 10000, overtime: 2500, missionAllowance: 60000 } } } }, { entries }) }), en.attpay_dry_title)
        expect(part).toContain(`<p>${en.attpay_dry_allowance.replace("{amount}", "600.00")}</p>`)
        expect(part).toContain('<span class="ui-num">−100.00 · +625.00</span>')
        // Somebody the allowance alone would pay is listed too.
        const only = reviewCard(await page({ shows: view({ attendance: { reachesPayroll: false, from: null, discrepanciesOpen: 0, byPerson: { a: { lateness: 0, earlyLeave: 0, absence: 0, overtime: 0, missionAllowance: 20000 } } } }, { entries }) }), en.attpay_dry_title)
        expect(only).toContain('<span class="ui-item-title">Mona Adel</span>')
        expect(only).toContain('<span class="ui-num">+200.00</span>')
    })

    it("once it does, says so under its title", async () => {
        const html = await page({ shows: view({ attendance: { reachesPayroll: true, from: "2026-09", discrepanciesOpen: 0, byPerson: {} } }) })
        expect(reviewCard(html, en.attpay_title)).toContain(`<p>${en.attpay_register_on.replace("{month}", "September 2026")}</p>`)
    })
})

describe("attendance changed after a month was approved", () => {
    const changed = (fields: View = {}) => ({ id: "d1", userId: "a", name: "Mona Adel", date: "2026-09-14", paidStatus: "ABSENT", nowStatus: "PRESENT", differenceMinor: 12000, resolvedAt: null, resolution: null, ...fields })
    const shows = view({ attendance: { reachesPayroll: true, from: "2026-09", discrepanciesOpen: 2, byPerson: {} } })

    it("is a card that waits on someone, a row for each day with what's owed", async () => {
        const part = reviewCard(await page({ shows, discrepancies: [{ data: { open: [changed(), changed({ id: "d2", differenceMinor: -3000 })], openCount: 2, nextCursor: null } }] }), en.attpay_changed_title)
        expect(part).toMatch(/^<section class="ui-panel ui-card" data-tone="waiting"><div class="ui-card-head"><h2 class="ui-card-title">Attendance changed after payroll \(2\)<\/h2>/)
        expect(part).toContain("14 Sept 2026 · <bdi>Mona Adel</bdi>")
        expect(part).toContain(`${en.audit_value_ABSENT} → ${en.audit_value_PRESENT}`)
        expect(part).toContain(en.attpay_owed_to.replace("{amount}", "120.00"))
        expect(part).toContain(en.attpay_owed_by.replace("{amount}", "30.00"))
        expect(part).not.toContain("style=")
    })

    it("offers Mark resolved to whoever prepares payroll, and more when there are", async () => {
        const pages = [{ data: { open: [changed()], openCount: 2, nextCursor: "c1" } }]
        const preparer = reviewCard(await page({ shows, discrepancies: pages, grants: ["payroll.prepare"] }), en.attpay_changed_title)
        // Named for its day and person, so a screen reader tells one row's from the next.
        expect(preparer).toMatch(/<button type="button" class="ui-btn ui-btn-secondary ui-btn-sm" aria-label="Mark resolved: 14 Sept 2026 · Mona Adel">Mark resolved<\/button>/)
        expect(preparer).toMatch(/<button type="button" class="ui-btn ui-btn-quiet">Show more<\/button>/)
        expect(reviewCard(await page({ shows, discrepancies: pages }), en.attpay_changed_title)).not.toContain("Mark resolved")
    })

    it("says how much more or less mission allowance than was paid, where it is part of the difference (PR 289)", async () => {
        const open = [changed({ allowanceMinor: 20000 }), changed({ id: "d2", differenceMinor: -2000, allowanceMinor: -2000 }), changed({ id: "d3", allowanceMinor: 0 })]
        const part = reviewCard(await page({ shows, discrepancies: [{ data: { open, openCount: 3, nextCursor: null } }] }), en.attpay_changed_title)
        expect(part).toContain(`<span class="ui-item-note">${en.attpay_changed_allowance_more.replace("{amount}", "200.00")}</span>`)
        expect(part).toContain(`<span class="ui-item-note">${en.attpay_changed_allowance_less.replace("{amount}", "20.00")}</span>`)
        // Once each: the third day's allowance didn't change, and one recorded before the allowance has none.
        expect(part.split('class="ui-item-note"').length - 1).toBe(2)
        expect(reviewCard(await page({ shows, discrepancies: [{ data: { open: [changed()], openCount: 1, nextCursor: null } }] }), en.attpay_changed_title)).not.toContain("ui-item-note")
        const arabic = reviewCard(await page({ shows, locale: "ar", discrepancies: [{ data: { open: [changed({ allowanceMinor: 20000 })], openCount: 1, nextCursor: null } }] }), ar.attpay_changed_title)
        expect(arabic).toContain(ar.attpay_changed_allowance_more.replace("{amount}", "٢٠٠٫٠٠"))
    })

    it("points its arrow the way Arabic reads", async () => {
        const part = reviewCard(await page({ shows, locale: "ar", discrepancies: [{ data: { open: [changed()], openCount: 1, nextCursor: null } }] }), ar.attpay_changed_title)
        expect(part).toContain(`${ar.audit_value_ABSENT} ← ${ar.audit_value_PRESENT}`)
    })
})

describe("a confirmation is for the register it was opened on", () => {
    const PAGE = readFileSync("app/(dashboard)/dashboard/payroll/page.tsx", "utf8")

    it("closes, and a decision being made, when the company or month changes under it", () => {
        // Review on PR 144: the company in view follows the top bar in every
        // tab, so a Super Admin who opened Approve for one company and
        // switched in another tab would have approved the other's register,
        // unseen. Reset while rendering, so the new register is never drawn
        // with the old one's dialog open.
        expect(PAGE).toContain("const scope = `${companyId}/${year}/${month}`")
        // A refusal's days to settle are forgotten with them (PR 276).
        expect(PAGE).toMatch(/if \(scope !== scopeShown\) \{\s*setScopeShown\(scope\)\s*setConfirming\(null\)\s*setDeciding\(null\)\s*setRefused\(null\)\s*\}/)
    })
})

// ── Part 3: everyone on the register, and what people owe (UI_PLAN.md §5 step 5) ──

const entry = (fields: View = {}) => ({
    userId: "a", name: "Hana Ali",
    lines: [
        { kind: "EARNING", label: "Basic salary", amountMinor: 1800000, source: "SALARY" },
        { kind: "DEDUCTION", label: "Late arrival", amountMinor: 30000, source: "ATTENDANCE", sourceId: "LATENESS" },
    ],
    totals: { earningsMinor: 1800000, deductionsMinor: 30000, netMinor: 1770000, carriedMinor: 0 },
    daysPaid: 31, wholeMonth: true, undecidedDays: 0, excluded: false,
    ...fields,
})

describe("everyone on the register", () => {
    it("is a card with a row for each person, whose name opens their pay lines", async () => {
        const part = reviewCard(await page({ shows: view({}, { entries: [entry()] }) }), en.payroll_people)
        expect(part).toMatch(/^<section class="ui-panel ui-card"><div class="ui-card-head"><h2 class="ui-card-title">Everyone on the register<\/h2><\/div><ul class="ui-rows" aria-label="Everyone on the register">/)
        expect(part).toMatch(/<button type="button" class="ui-row-main ui-row-toggle" aria-expanded="false" aria-controls="[^"]+"><span class="ui-item-title">Hana Ali<svg/)
        expect(part).toContain('<span class="ui-item-detail">Days paid: 31</span>')
        expect(part).toContain('<span class="ui-row-end"><strong class="ui-num">17,700.00</strong></span>')
        // The lines are there, closed: an earning as it is, a deduction with its minus.
        expect(part).toContain(`aria-label="${en.payroll_lines_of.replace("{name}", "Hana Ali").replace("'", "&#x27;")}" hidden="">`)
        expect(part).toContain('<li><span>Basic salary</span><span class="ui-num">18,000.00</span></li>')
        expect(part).toContain(`<li><span>${en.attpay_line_LATENESS}</span><span class="ui-num">−300.00</span></li>`)
        expect(part).not.toContain("style=")
    })

    it("links each stored payslip, named for its person, and says what's carried as a debt", async () => {
        const shows = view({ payslipIds: { a: "p1" } }, { entries: [entry({ totals: { earningsMinor: 0, deductionsMinor: 50000, netMinor: 0, carriedMinor: 50000 } })] })
        const part = reviewCard(await page({ shows }), en.payroll_people)
        expect(part).toContain('<a class="ui-row-link" aria-label="Payslip: Hana Ali" href="/dashboard/documents/payslip/p1">Payslip</a>')
        expect(part).toContain('<span class="ui-row-carried">500.00 carried as debt</span>')
        // None for a person not stored yet: a link to nothing is worse than none.
        expect(reviewCard(await page({ shows: view({}, { entries: [entry()] }) }), en.payroll_people)).not.toContain("/dashboard/documents/payslip/")
    })

    it("shows an excluded person with the word and why, rather than fading them out", async () => {
        const shows = view({ payslipIds: { a: "p1" } }, { entries: [entry({ excluded: true, exclusionReason: "On unpaid leave", undecidedDays: 2 })] })
        const part = reviewCard(await page({ shows }), en.payroll_people)
        expect(part).toContain('<span class="ui-item-title">Hana Ali<span class="ui-badge ui-badge-neutral">Excluded</span>')
        expect(part).toContain(`<span class="ui-item-detail">Days paid: 31 · ${en.payroll_undecided_days.replace("{n}", "2")} · On unpaid leave</span>`)
        // Excluded is not paid, so there's no payslip to open.
        expect(part).not.toContain("/dashboard/documents/payslip/")
        expect(part).not.toContain("opacity")
    })

    it("counts and pays in the page's language", async () => {
        const part = reviewCard(await page({ shows: view({}, { entries: [entry()] }), locale: "ar" }), ar.payroll_people)
        expect(part).toContain(ar.payroll_days_paid_n.replace("{n}", "٣١"))
        expect(part).toContain("١٧٬٧٠٠٫٠٠")
    })

    it("never sets two numbers either side of the dot in Arabic, where it reads as a zero", async () => {
        // Found in the browser (PR 145): "٣١ · ١١" read as one number, the
        // middle dot drawn like the Arabic zero beside Arabic digits.
        const part = reviewCard(await page({ shows: view({}, { entries: [entry({ undecidedDays: 11 })] }), locale: "ar" }), ar.payroll_people)
        const detail = part.match(/<span class="ui-item-detail">([^<]*)<\/span>/)![1]
        expect(detail).toContain("١١")
        expect(detail).not.toMatch(/[٠-٩] · [٠-٩]/)
    })

    it("says when there's nobody to pay", async () => {
        const part = reviewCard(await page({ shows: view() }), en.payroll_people)
        expect(part).toContain(`<p class="ui-card-note">${en.payroll_empty}</p>`)
        expect(part).not.toContain("ui-rows")
    })
})

describe("what people owe", () => {
    const debt = (fields: View = {}) => ({ id: "d1", userId: "a", name: "Hana Ali", amount: 3000, originalAmount: 5000, recoveredAmount: 2000, dueDate: "2026-11-24T22:00:00.000Z", dueDay: "2026-11-25", source: "PAYSLIP_CARRY", ...fields })

    it("is a card with a row for each debt: who, when it's due, what's been recovered, and what's left", async () => {
        const part = reviewCard(await page({ shows: view({ debts: [debt()] }) }), en.payroll_debts)
        expect(part).toMatch(/^<section class="ui-panel ui-card"><div class="ui-card-head"><h2 class="ui-card-title">Outstanding<\/h2><\/div><p class="ui-card-note">/)
        expect(part).toContain('<span class="ui-item-title">Hana Ali</span>')
        // Due on the company's day, not the browser's: the 25th, though it
        // starts on the 24th in UTC.
        expect(part).toContain(`<span class="ui-item-detail">Due 25 Nov 2026 · ${en.payroll_debt_recovered.replace("{paid}", "2,000.00").replace("{total}", "5,000.00")}</span>`)
        expect(part).toContain('<span class="ui-num">3,000.00</span>')
        expect(part).not.toContain("style=")
    })

    it("leaves out what's been recovered when nothing has", async () => {
        const part = reviewCard(await page({ shows: view({ debts: [debt({ amount: 5000, recoveredAmount: 0 })] }) }), en.payroll_debts)
        expect(part).toContain('<span class="ui-item-detail">Due 25 Nov 2026</span>')
    })

    it("offers Write off, named for its person, only to whoever may write debts off", async () => {
        const shows = view({ debts: [debt()] })
        expect(reviewCard(await page({ shows, grants: ["debts.waive"] }), en.payroll_debts)).toContain(`<button type="button" class="ui-btn ui-btn-secondary ui-btn-sm" aria-label="${en.payroll_debt_waive_title.replace("{name}", "Hana Ali").replace("'", "&#x27;")}">Write off</button>`)
        expect(reviewCard(await page({ shows }), en.payroll_debts)).not.toContain("Write off")
    })

    it("says when nobody owes anything", async () => {
        expect(reviewCard(await page({ shows: view() }), en.payroll_debts)).toContain(`<p class="ui-card-note">${en.payroll_no_debts}</p>`)
    })
})

describe("Payroll is on the building blocks throughout", () => {
    const PAGE = readFileSync("app/(dashboard)/dashboard/payroll/page.tsx", "utf8")

    it("has no hand-made cards, buttons or styles left", () => {
        expect(PAGE).not.toContain("style={{")
        expect(PAGE).not.toMatch(/const card = |className="card"|className="btn"/)
    })

    it("writes a debt off in the building blocks' dialog, which asks why and stays open while it works", () => {
        expect(PAGE).not.toContain("ConfirmModal")
        expect(PAGE).toMatch(/<Dialog\s+open=\{confirming\?\.kind === 'waive'\}/)
        expect(PAGE).toContain('name="write_off_reason"')
        // Fewer than three characters is no reason: said under the field, as the server would.
        expect(PAGE).toContain("if (writeOffReason.trim().length < 3)")
        expect(PAGE).toContain("t('payroll_debt_waive_needs_reason')")
        expect(PAGE).toContain("action.run('waive'")
    })
})

describe("payday and when payroll closes, on the page (LATER_CHANGES_PLAN.md §7.10, PR 430)", () => {
    const change = '<button type="button" class="ui-btn ui-btn-quiet ui-btn-sm">Change payday</button>'

    it("says when the month's payday was changed for it", async () => {
        const top = header(await page({ shows: view({ payday: { date: "2026-10-29", changed: true } }) }))
        expect(top).toContain("Payday: Thursday 29 October, changed for this month")
        // In Arabic, after an Arabic comma.
        expect(header(await page({ shows: view({ payday: { date: "2026-10-29", changed: true } }), locale: "ar" }))).toContain("يوم الصرف: الخميس، ٢٩ أكتوبر، مُعدَّل لهذا الشهر")
        expect(header(await page({ shows: view() }))).not.toContain("changed for this month")
    })

    it("offers Change payday beside it to whoever may approve payroll, until the month is paid", async () => {
        expect(header(await page({ shows: view(), grants: ["payroll.approve"] }))).toContain(`Payday: Sunday 1 November ${change}`)
        expect(header(await page({ shows: view({ status: "APPROVED" }), grants: ["payroll.approve"] }))).toContain(change)
        expect(header(await page({ shows: view({ status: "PAID" }), grants: ["payroll.approve"] }))).not.toContain("Change payday")
        expect(header(await page({ shows: view(), grants: ["payroll.prepare"] }))).not.toContain("Change payday")
        expect(header(await page({ shows: view(), grants: ["payroll.approve"], locale: "ar" }))).toContain(`>${ar.payday_change}<`)
    })

    it("treats a draft whose next month is approved, or with a contract ending in it settled, as one whose attendance can't change (reviews on PR 430)", () => {
        const PAGE = readFileSync("app/(dashboard)/dashboard/payroll/page.tsx", "utf8")
        expect(PAGE).toContain("draft={view.status === 'DRAFT' && !view.nextApproved && !view.endSettled}")
        expect(PAGE).toContain("nextApproved={view.status === 'DRAFT' && !!view.nextApproved}")
        expect(PAGE).toContain("settled={view.status === 'DRAFT' && !view.nextApproved && !!view.endSettled}")
        const SERVICE = readFileSync("lib/services/payroll-run.service.ts", "utf8")
        expect(SERVICE).toContain("nextApproved: !!next && next.status !== \"DRAFT\",")
        // The view and the change count the month's settlements the same way.
        expect(SERVICE).toContain("endSettled: await this.settledIn(prisma, companyId, year, month, timeZone),")
        expect(SERVICE).toContain("const settled = await this.settledIn(tx, companyId, year, month, timeZone)")
    })

    it("keeps Approve greyed before payroll closes, saying from when, and usable after", async () => {
        const early = header(await page({ shows: view({ periodOver: false, approvableFrom: "2026-11-01" }), grants: ["payroll.approve"] }))
        expect(early).toContain('<button type="button" class="ui-btn ui-btn-primary" aria-disabled="true" aria-describedby="approve-from">Approve</button>')
        expect(early).toContain('<span id="approve-from" class="ui-hint">Can be approved from Sunday 1 November, once payroll closes.</span>')
        const over = header(await page({ shows: view(), grants: ["payroll.approve"] }))
        expect(over).not.toContain('aria-disabled="true"')
        expect(over).toContain('<button type="button" class="ui-btn ui-btn-primary">Approve</button>')
    })
})

/**
 * Each person in the page's language (LATER_CHANGES_PLAN.md §3.1, 8m): the
 * server sends each name in Arabic too, or none, beside the English, and an
 * Arabic page shows the Arabic where there is one. Made-up people.
 */
describe("Payroll names each person in the page's language", () => {
    const named = (name: string, nameAr: string | null) => ({ name, nameAr })
    const totalsOf = { earningsMinor: 0, deductionsMinor: 0, netMinor: 0, carriedMinor: 0 }
    const entries = [
        { userId: "a", ...named("Mona Adel", "منى عادل"), lines: [], totals: totalsOf, daysPaid: 31, wholeMonth: true, undecidedDays: 0, excluded: false },
        { userId: "z", ...named("Zeina Fouad", null), lines: [], totals: totalsOf, daysPaid: 31, wholeMonth: true, undecidedDays: 0, excluded: false },
    ]
    const review = view({
        refused: [{ userId: "c", ...named("Hana Ali", "هناء علي"), reason: "No salary on record" }],
        variance: { previousTotalMinor: 0, currentTotalMinor: 0, deltaMinor: 20000, people: [person({ userId: "d", ...named("Omar Saad", "عمر سعد") })] },
        sinceDraft: { deltaMinor: 20000, people: [person({ userId: "e", ...named("Sara Nabil", "سارة نبيل") })] },
        draftSavedAt: "2026-10-30T10:15:00Z",
        debts: [{ id: "d1", userId: "f", ...named("Laila Hosny", "ليلى حسني"), amount: 3000, originalAmount: 5000, recoveredAmount: 2000, dueDate: "2026-11-24T22:00:00.000Z", dueDay: "2026-11-25", source: "PAYSLIP_CARRY" }],
        attendance: { reachesPayroll: false, from: null, discrepanciesOpen: 0, byPerson: { a: { lateness: 5000, earlyLeave: 0, absence: 0, overtime: 0, missionAllowance: 0 } } },
    }, { entries, pendingDecisions: [{ userId: "b", ...named("Karim Fathy", "كريم فتحي"), undecidedDays: 2 }] })

    it("in Arabic: the people paid, the undecided, the refused, who changed, what's owed and its Write off", async () => {
        const html = await page({ shows: review, locale: "ar", grants: ["payroll.approve", "debts.waive"] })
        for (const name of ["منى عادل", "هناء علي", "عمر سعد", "سارة نبيل", "ليلى حسني", "كريم فتحي"]) expect(html, name).toContain(name)
        for (const name of ["Mona Adel", "Hana Ali", "Omar Saad", "Sara Nabil", "Laila Hosny", "Karim Fathy"]) expect(html, name).not.toContain(name)
        expect(html).toContain(`aria-label="${ar.payroll_debt_waive_title.replace("{name}", "ليلى حسني")}"`)
        // Someone with no Arabic name yet keeps their English one.
        expect(html).toContain("Zeina Fouad")
    })

    it("in Arabic: the person on each day of attendance changed after payroll", async () => {
        const shows = view({ attendance: { reachesPayroll: true, from: "2026-09", discrepanciesOpen: 1, byPerson: {} } })
        const open = [{ id: "d1", userId: "a", ...named("Mona Adel", "منى عادل"), date: "2026-09-14", paidStatus: "ABSENT", nowStatus: "PRESENT", differenceMinor: 12000, resolvedAt: null, resolution: null }]
        const html = await page({ shows, locale: "ar", discrepancies: [{ data: { open, openCount: 1, nextCursor: null } }] })
        expect(html).toContain("<bdi>منى عادل</bdi>")
        expect(html).not.toContain("Mona Adel")
    })

    it("keeps the English on an English page", async () => {
        const html = await page({ shows: review, grants: ["payroll.approve", "debts.waive"] })
        for (const name of ["Mona Adel", "Hana Ali", "Omar Saad", "Sara Nabil", "Laila Hosny", "Karim Fathy"]) expect(html, name).toContain(name)
        expect(html).not.toMatch(/[؀-ۿ]{3} [؀-ۿ]{3}/)
    })
})

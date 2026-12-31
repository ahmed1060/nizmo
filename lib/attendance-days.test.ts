import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * Attendance's Days on the building blocks (UI_PLAN.md §5 step 5, part 3):
 * the month it's about picked under the page header and kept in the address
 * (DESIGN.md §5.3), the month so far as total tiles, and the days as a list,
 * a table on computers and a card per day on phones (§5.4), in the page's
 * language throughout.
 */

const state = {
    locale: "en" as "en" | "ar",
    role: "EMPLOYEE",
    grants: new Set<string>(),
    wide: new Set<string>(),
    keys: [] as (string | null)[],
    days: {} as { data?: unknown; error?: unknown },
    balance: undefined as unknown,
    search: "tab=days",
    /** The company in view, for a Super Admin. */
    company: null as string | null,
}
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: state.role } }, status: "authenticated" }) }))
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: state.locale, t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }),
}))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/useCan", () => ({ useCan: () => ({ can: (p: string) => state.grants.has(p), companyWide: (p: string) => state.wide.has(p) }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: state.company, setSelectedCompanyId: () => {} }) }))
vi.mock("swr", () => ({
    default: (key: string | null) => {
        state.keys.push(key)
        const idle = { data: undefined, error: undefined, isLoading: false, isValidating: false, mutate: async () => {} }
        if (key?.startsWith("/api/attendance/people")) {
            return { ...idle, data: { data: { today: "2026-10-31", people: [{ id: "u1", name: "Hana Saad", teamLeaderId: null }, { id: "u2", name: "Sami Nabil", teamLeaderId: null }] } } }
        }
        if (key?.startsWith("/api/attendance/days")) return { ...idle, ...state.days }
        if (key?.startsWith("/api/attendance/permissions/balance")) return { ...idle, data: state.balance }
        return idle
    },
}))
vi.mock("swr/infinite", () => ({ default: () => ({ data: undefined, mutate: async () => {}, size: 1, setSize: () => {} }) }))
vi.mock("next/navigation", () => ({
    useSearchParams: () => new URLSearchParams(state.search),
    usePathname: () => "/dashboard/attendance",
    useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }),
}))

type Day = Record<string, unknown>
const none = { minutes: 0, days: 0, occurrence: 0, note: null }
const day = (fields: Day = {}): Day => ({
    id: "d1", userId: "u1", name: "Hana Saad", date: "2026-10-15", status: "PRESENT",
    firstIn: "2026-10-15T09:12:00", lastOut: "2026-10-15T17:00:00", workedMinutes: 468,
    lateMinutes: 12, earlyLeaveMinutes: 0, overtimeMinutes: 0, excusedMinutes: 0,
    expectedStartMinutes: 540, expectedEndMinutes: 1020,
    deductionDays: 0.25, deductionMinor: 12500, overtimeStatus: "NONE", overtimeMinor: null,
    breakdown: { lateness: { minutes: 12, days: 0.25, occurrence: 3, note: "CHARGED" }, earlyLeave: none, absenceDays: 0, unpriced: null, holiday: null },
    ...fields,
})
const absent = day({ id: "d2", date: "2026-10-16", status: "ABSENT", firstIn: null, lastOut: null, workedMinutes: 0, lateMinutes: 0, deductionDays: 1, deductionMinor: 50000, breakdown: { lateness: none, earlyLeave: none, absenceDays: 1, unpriced: null, holiday: null } })
const rules = { lateness: { enabled: true, freePerMonth: 2 }, earlyLeave: { enabled: false, freePerMonth: 0 } }

async function page({ shows = [day(), absent] as Day[] | "loading" | "failed", truncated = false, role = "EMPLOYEE", grants = [] as string[], wide = [] as string[], locale = "en" as "en" | "ar", search = "tab=days", balance = undefined as unknown, company = null as string | null } = {}) {
    state.company = company
    state.role = role
    state.grants = new Set(grants)
    state.wide = new Set(wide)
    state.locale = locale
    state.search = search
    state.balance = balance
    state.keys = []
    state.days = shows === "loading" ? {}
        : shows === "failed" ? { error: Object.assign(new Error("Request failed"), { info: { error: "Database unavailable" } }) }
            : { data: { data: { days: shows, truncated, limit: 2000, rules } } }
    const { default: AttendancePage } = await import("@/app/(dashboard)/dashboard/attendance/page")
    return renderToStaticMarkup(h(AttendancePage))
}
const panel = (html: string) => html.slice(html.indexOf('<div role="tabpanel"'))
const period = (html: string) => {
    const at = html.indexOf('class="ui-panel ui-period"')
    if (at < 0) return ""
    const end = html.slice(at).search(/<dl class|<section class|<p class="ui-hint/)
    return html.slice(at, end < 0 ? undefined : at + end)
}
const table = (html: string) => {
    const at = html.indexOf('<table class="ui-table">')
    return at < 0 ? "" : html.slice(at, html.indexOf("</table>", at))
}
const cards = (html: string) => {
    const at = html.indexOf('<ul class="ui-cards"')
    return at < 0 ? "" : html.slice(at, html.indexOf("</ul>", at))
}
const tiles = (html: string) => {
    const at = html.indexOf('<dl class="ui-tiles">')
    return at < 0 ? "" : html.slice(at, html.indexOf("</dl>", at))
}
const daysAsked = () => state.keys.filter(k => k?.startsWith("/api/attendance/days"))

const TEAM = { grants: ["attendance.view_team"], wide: ["attendance.correct"] }

beforeEach(() => {
    // The device is already in November; the company's day is still 31 October.
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-11-01T01:00:00Z"))
})
afterEach(() => { vi.useRealTimers() })

describe("the month Days is about", () => {
    it("is picked under the page header, in a month select and a year select, each labelled", async () => {
        const html = panel(await page())
        expect(html.indexOf('class="ui-panel ui-period"')).toBeGreaterThan(-1)
        const bar = period(html)
        expect(bar).toContain('class="ui-label">Month</label>')
        expect(bar).toContain('class="ui-label">Year</label>')
        expect(bar).toMatch(/<option value="10" selected="">October<\/option>/)
        expect(bar).toMatch(/<option value="2026" selected="">2026<\/option>/)
        expect(html).not.toContain('type="month"')
    })

    it("opens on the company's month, not the device's", async () => {
        await page()
        expect(daysAsked()).toEqual(["/api/attendance/days?from=2026-10-01&to=2026-10-31"])
    })

    it("opens on the month its address names, so a reload or a link keeps it", async () => {
        const bar = period(panel(await page({ search: "tab=days&year=2026&month=9" })))
        expect(bar).toMatch(/<option value="9" selected="">September<\/option>/)
        expect(daysAsked()).toEqual(["/api/attendance/days?from=2026-09-01&to=2026-09-30"])
        // One it couldn't be is the company's.
        await page({ search: "tab=days&year=2026&month=13" })
        expect(daysAsked()).toEqual(["/api/attendance/days?from=2026-10-01&to=2026-10-31"])
    })

    it("names its months and years in the page's language", async () => {
        const bar = period(panel(await page({ locale: "ar" })))
        expect(bar).toContain(`class="ui-label">${ar.day_month}</label>`)
        expect(bar).toMatch(/<option value="10" selected="">أكتوبر<\/option>/)
        expect(bar).toContain("٢٠٢٦</option>")
    })

    it("has whose days beside it, for whoever sees other people's, and nobody else", async () => {
        const bar = period(panel(await page(TEAM)))
        expect(bar).toContain('class="ui-label">Person</label>')
        expect(bar).toContain('<option value="" selected="">Everyone</option>')
        expect(bar).toContain('<option value="u2">Sami Nabil</option>')
        expect(period(panel(await page()))).not.toContain(">Person</label>")
    })

    it("is everyone's again once the Super Admin picks a company without the person picked", async () => {
        const superAdmin = { ...TEAM, role: "SUPER_ADMIN", company: "delta" }
        const bar = period(panel(await page({ ...superAdmin, search: "tab=days&daysOf=elsewhere" })))
        expect(bar).toMatch(/<option value="" selected="">Everyone<\/option>/)
        expect(daysAsked()).toEqual(["/api/attendance/days?companyId=delta&from=2026-10-01&to=2026-10-31"])
        // One of the company's own stays picked.
        await page({ ...superAdmin, search: "tab=days&daysOf=u2" })
        expect(daysAsked()).toEqual(["/api/attendance/days?companyId=delta&from=2026-10-01&to=2026-10-31&userId=u2"])
    })
})

describe("the days", () => {
    it("are a list named for the month, a table on computers and a card for each on phones", async () => {
        const html = panel(await page())
        expect(html).toContain('<h2 class="ui-section-title">Days in October 2026</h2>')
        expect(table(html)).toContain('<caption class="ui-visually-hidden">Days in October 2026</caption>')
        expect(cards(html)).toMatch(/^<ul class="ui-cards" aria-label="Days in October 2026">/)
        expect(html).not.toContain('<table class="table"')
    })

    it("show each day's date, its status as a badge with what explains it, its times and minutes", async () => {
        const rows = table(panel(await page()))
        expect(rows).toContain('<div class="ui-item-title">Thu 15 Oct</div>')
        expect(rows).toContain('<span class="ui-badge ui-badge-good">Present</span>')
        expect(rows).toContain('<span class="ui-badge ui-badge-problem">Absent</span>')
        expect(rows).toContain("<bdi>09:12</bdi>")
        expect(rows).toContain("<bdi>17:00</bdi>")
        expect(rows).toContain(">12 min<")
        // What a day cost, with its days in words (DESIGN.md §7).
        expect(rows).toContain("<bdi>125.00</bdi>")
        expect(rows).toContain("1 day")
        expect(rows).not.toContain("day(s)")
    })

    it("say whose each day is when the list is everyone's", async () => {
        const rows = table(panel(await page({ ...TEAM, shows: [day(), day({ id: "d3", userId: "u2", name: "Sami Nabil" })] })))
        expect(rows).toContain('<div class="ui-item-detail">Sami Nabil</div>')
    })

    it("are dated, timed and counted in Arabic on the Arabic page", async () => {
        const html = panel(await page({ locale: "ar" }))
        expect(html).toContain(`<h2 class="ui-section-title">${ar.day_list_title.replace("{month}", "أكتوبر ٢٠٢٦")}</h2>`)
        const rows = table(html)
        expect(rows).toContain("١٥ أكتوبر")
        expect(rows).toContain("<bdi>٠٩:١٢</bdi>")
        expect(rows).toContain("١٢ دقيقة")
        expect(rows).toContain("١٢٥٫٠٠")
        expect(rows).toContain(`<span class="ui-badge ui-badge-good">${ar.audit_value_PRESENT}</span>`)
    })

    it("offer one's own day what can be asked about it, as the building blocks' buttons", async () => {
        const rows = table(panel(await page({ shows: [day(), day({ id: "d4", date: "2026-10-20", status: "INCOMPLETE", lastOut: null, lateMinutes: 0 })] })))
        expect(rows).toMatch(/<button type="button" class="ui-btn ui-btn-secondary ui-btn-sm">[^<]*Ask for permission<\/button>/)
        expect(rows).toMatch(/<button type="button" class="ui-btn ui-btn-secondary ui-btn-sm">[^<]*Report a missing punch<\/button>/)
        expect(rows).not.toContain('class="btn')
    })

    it("say there are none yet, while they load, and when they didn't, with the server's word and Try again", async () => {
        expect(panel(await page({ shows: [] }))).toContain(`<p class="ui-empty-title">${en.day_none}</p>`)
        expect(panel(await page({ shows: "loading" }))).toContain(`<p class="ui-empty-title">${en.loading}</p>`)
        const failed = panel(await page({ shows: "failed" }))
        expect(failed).toContain(`<p class="ui-empty-title">${en.day_load_failed.replace("'", "&#x27;")}</p>`)
        expect(failed).toContain("Database unavailable")
        expect(failed).toContain(">Try again</button>")
    })

    it("are recalculated from the list's heading, by whoever corrects the company's attendance", async () => {
        const html = panel(await page(TEAM))
        expect(html).toMatch(/<div class="ui-section-head"><h2 class="ui-section-title">Days in October 2026<\/h2><button type="button" class="ui-btn ui-btn-secondary ui-btn-sm">[^<]*Recalculate this month<\/button><\/div>/)
        expect(panel(await page())).not.toContain("Recalculate this month")
    })
})

describe("the month so far", () => {
    it("is one person's, as total tiles above the list, in the page's digits", async () => {
        const html = panel(await page({ balance: { data: { enabled: true, remainingMinutes: 90, allowanceMinutes: 120, carriedMinutes: 0 } } }))
        const top = tiles(html)
        expect(html.indexOf('<dl class="ui-tiles">')).toBeLessThan(html.indexOf('<table class="ui-table">'))
        expect(top).toContain("<dt>Deductions so far</dt><dd>625.00</dd>")
        expect(top).toContain("1.25 days")
        expect(top).toContain("<dt>Late arrivals</dt><dd>1</dd>")
        expect(top).toContain("<dt>Absences</dt><dd>1</dd>")
        expect(top).toContain("<dt>Permission left</dt><dd>90 min</dd>")
        const arTiles = tiles(panel(await page({ locale: "ar" })))
        expect(arTiles).toContain("<dd>٦٢٥٫٠٠</dd>")
    })

    it("has no Permission left while the company hides it (LATER_CHANGES_PLAN.md §7.18)", async () => {
        const top = tiles(panel(await page({ balance: { data: { enabled: true, types: ["LATE_ARRIVAL"], leftShown: false } } })))
        expect(top).toContain("<dt>Deductions so far</dt>")
        expect(top).not.toContain("Permission left")
        expect(top).not.toContain("undefined")
    })

    it("is everyone's deductions in one tile when the list is everyone's", async () => {
        const top = tiles(panel(await page(TEAM)))
        expect(top).toContain("<dt>Total deductions</dt><dd>625.00</dd>")
        expect(top).not.toContain("Late arrivals")
    })

    it("isn't added up from a list cut short, which says so instead", async () => {
        const html = panel(await page({ ...TEAM, truncated: true }))
        expect(tiles(html)).toBe("")
        expect(html).toContain(en.day_truncated.replace("{n}", "2,000"))
    })
})

describe("found in the interface audit (PR 149)", () => {
    it("gives a deduction's days to the eighth, as they're kept, not rounded to two places", async () => {
        // An eighth of a day showed as 0.13, and a month's 1.375 as 1.38.
        const html = panel(await page({ shows: [day({ deductionDays: 0.125, deductionMinor: 6250 }), absent, day({ id: "d5", date: "2026-10-17", deductionDays: 0.25, deductionMinor: 12500 })] }))
        expect(table(html)).toContain("0.125 days")
        expect(tiles(html)).toContain("1.375 days")
    })

    it("spaces the tab's blocks as the page spaces its own", async () => {
        const html = await page()
        expect(html).toContain('<div role="tabpanel" id="attendance-panel" class="ui-tab-panel" aria-labelledby="attendance-tab-days">')
        const css = readFileSync("components/ui/ui.css", "utf8")
        // 16px, as the page's since the owner's answer of 2026-11-20 (PR 342).
        expect(css).toMatch(/\.ui-tab-panel \{\s*display: flex;\s*flex-direction: column;\s*gap: var\(--space-4\);/)
    })

    it("writes a phone card's times as one line, and none for a day with no punch", async () => {
        // Each piece was spaced apart as its own item: "In 09:12 , Out 17:00".
        const list = cards(panel(await page()))
        expect(list).toContain("<span>In <bdi>09:12</bdi>, Out <bdi>17:00</bdi></span>")
        const absentCard = list.slice(list.indexOf("Fri 16 Oct"))
        expect(absentCard.slice(0, absentCard.indexOf("</li>"))).not.toContain("In ")
    })
})

describe("a day's deduction on a phone (review on PR 149)", () => {
    it("gives its days beside its amount, as the table does, so it can be checked against the policy", async () => {
        const list = cards(panel(await page({ shows: [day({ deductionDays: 0.125, deductionMinor: 6250 }), absent] })))
        expect(list).toContain("<span>Deduction: <bdi>62.50</bdi> (0.125 days)</span>")
        expect(list).toContain("<span>Deduction: <bdi>500.00</bdi> (1 day)</span>")
        // With no amount to show, the days alone.
        const daysOnly = cards(panel(await page({ shows: [day({ deductionDays: 0.25, deductionMinor: 0 }), absent] })))
        expect(daysOnly).toContain("<span>Deduction: 0.25 days</span>")
    })
})

describe("Days is on the building blocks", () => {
    const SOURCE = readFileSync("app/(dashboard)/dashboard/attendance/page.tsx", "utf8")
    const days = SOURCE.slice(SOURCE.indexOf("// --- Days"), SOURCE.indexOf("// --- Punches"))

    it("has no hand-made styles, old buttons, old table or spinner left", () => {
        expect(days).not.toContain("style={{")
        expect(days).not.toMatch(/className=\{?['"`](btn|input|label|glass|table)/)
        expect(days).not.toContain("LoadingSpinner")
        expect(days).toContain("<DataList")
        expect(days).toContain("<PeriodBar>")
    })

    it("keeps the month in the address, from the company's date", () => {
        // Shared with Punches and Exceptions since PR 151 (attendance/period.ts).
        const PERIOD = readFileSync("app/(dashboard)/dashboard/attendance/period.ts", "utf8")
        expect(days).toContain("useMonthInAddress(today)")
        expect(PERIOD).toContain("export function useMonthInAddress(today: string, opening: string = today)")
        expect(PERIOD).toContain("periodFromAddress(params, new Date(`${opening}T12:00:00`))")
        expect(PERIOD).toContain("router.replace(addressWithPeriod(pathname, params.toString(), y, m), { scroll: false })")
    })
})

describe("a day's status (DESIGN.md §3.4)", () => {
    it("is written in sentence case", () => {
        expect([en.audit_value_LEAVE, en.audit_value_REST, en.audit_value_WORKED_REST_DAY, en.audit_value_WORKED_HOLIDAY, en.audit_value_NO_SCHEDULE])
            .toEqual(["On leave", "Rest day", "Worked a rest day", "Worked a holiday", "No schedule"])
    })
})

describe("a departure to confirm (ATTENDANCE_PLAN.md §6.9, round 10, decision 13, PR 274)", () => {
    const waiting = day({
        id: "d6", date: "2026-10-20", status: "TO_CONFIRM", firstIn: "2026-10-20T09:12:00", lastOut: "2026-10-20T12:40:00", workedMinutes: 208,
        lateMinutes: 12, earlyLeaveMinutes: 260, deductionDays: 0, deductionMinor: 0,
        breakdown: { lateness: none, earlyLeave: none, absenceDays: 0, unpriced: "TO_CONFIRM", holiday: null },
    })

    it("is a waiting badge on the day, which says nothing is charged yet", async () => {
        const html = panel(await page({ shows: [waiting] }))
        expect(table(html)).toContain(`<span class="ui-badge ui-badge-waiting">${en.audit_value_TO_CONFIRM}</span>`)
        expect(table(html)).toContain(en.day_unpriced_to_confirm)
        expect(cards(html)).toContain(en.day_unpriced_to_confirm)
        const arabic = table(panel(await page({ shows: [waiting], locale: "ar" })))
        expect(arabic).toContain(`<span class="ui-badge ui-badge-waiting">${ar.audit_value_TO_CONFIRM}</span>`)
    })

    it("offers one's own day reporting the missing scan, or asking for permission hours for the early leave", async () => {
        const rows = table(panel(await page({ shows: [waiting] })))
        expect(rows).toMatch(/<button type="button" class="ui-btn ui-btn-secondary ui-btn-sm">[^<]*Ask for permission<\/button>/)
        expect(rows).toMatch(/<button type="button" class="ui-btn ui-btn-secondary ui-btn-sm">[^<]*Report a missing punch<\/button>/)
        // The permission asked is for the early leave, not the lateness: what makes the day wait.
        const SOURCE = readFileSync("app/(dashboard)/dashboard/attendance/page.tsx", "utf8")
        expect(SOURCE).toContain("d.status === 'TO_CONFIRM' ? askEarly(d)")
        expect(SOURCE).toMatch(/const askEarly = [^\n]*\n[^\n]*type: 'EARLY_LEAVE'/)
    })

    it("is written in sentence case, in both languages", () => {
        expect(en.audit_value_TO_CONFIRM).toBe("Departure to confirm")
        expect(ar.audit_value_TO_CONFIRM).toBeTruthy()
    })
})

describe("an incomplete day settled (ATTENDANCE_PLAN.md §6.9, round 10, decision 22, PR 275)", () => {
    const marked = day({
        id: "d7", date: "2026-10-21", status: "ABSENT", firstIn: "2026-10-21T09:40:00", lastOut: null, workedMinutes: 0,
        lateMinutes: 0, earlyLeaveMinutes: 0, deductionDays: 1, deductionMinor: 30000,
        breakdown: { lateness: none, earlyLeave: none, absenceDays: 1, unpriced: null, holiday: null, settled: "ABSENT" },
    })
    const accepted = day({
        id: "d8", date: "2026-10-22", status: "PRESENT", firstIn: "2026-10-22T09:30:00", lastOut: null, workedMinutes: 0,
        lateMinutes: 0, earlyLeaveMinutes: 0, excusedMinutes: 30, deductionDays: 0, deductionMinor: 0,
        breakdown: { lateness: none, earlyLeave: none, absenceDays: 0, unpriced: null, holiday: null, settled: "AS_IT_IS" },
    })

    it("says on one's own day which it was: marked absent, or accepted as it is, with its one scan", async () => {
        const html = panel(await page({ shows: [marked, accepted] }))
        expect(table(html)).toContain(en.day_settled_absent)
        expect(table(html)).toContain(en.day_settled_as_is)
        expect(cards(html)).toContain(en.day_settled_absent)
        expect(table(html)).toContain("<bdi>09:40</bdi>")
        const arabic = table(panel(await page({ shows: [marked, accepted], locale: "ar" })))
        expect(arabic).toContain(ar.day_settled_absent)
        expect(arabic).toContain(ar.day_settled_as_is)
    })

    it("no longer offers reporting the missing scan, once settled", async () => {
        const rows = table(panel(await page({ shows: [marked, accepted] })))
        expect(rows).not.toContain("Report a missing punch")
    })
})

describe("a mission's day (ATTENDANCE_PLAN.md §6.10, round 10, PR 281)", () => {
    const byDays = day({
        id: "d9", date: "2026-10-25", status: "MISSION", firstIn: null, lastOut: null, workedMinutes: 0,
        lateMinutes: 0, earlyLeaveMinutes: 0, deductionDays: 0, deductionMinor: 0,
        breakdown: { lateness: none, earlyLeave: none, absenceDays: 0, unpriced: null, holiday: null, mission: "DAYS" },
    })
    const rest = day({
        id: "d10", date: "2026-10-23", status: "REST", firstIn: null, lastOut: null, workedMinutes: 0, lateMinutes: 0,
        expectedStartMinutes: null, expectedEndMinutes: null, deductionDays: 0, deductionMinor: 0,
        breakdown: { lateness: none, earlyLeave: none, absenceDays: 0, unpriced: null, holiday: null, mission: "DAYS" },
    })
    const toEnd = day({
        id: "d11", date: "2026-10-26", status: "PRESENT", firstIn: "2026-10-26T09:12:00", lastOut: null, workedMinutes: 0,
        breakdown: { lateness: { minutes: 12, days: 0.25, occurrence: 3, note: "CHARGED" }, earlyLeave: none, absenceDays: 0, unpriced: null, holiday: null, mission: "TO_END" },
    })
    const fromStart = day({
        id: "d12", date: "2026-10-27", status: "PRESENT", firstIn: null, lastOut: "2026-10-27T16:00:00", workedMinutes: 0,
        lateMinutes: 0, earlyLeaveMinutes: 60, deductionDays: 0, deductionMinor: 0,
        breakdown: { lateness: none, earlyLeave: none, absenceDays: 0, unpriced: null, holiday: null, mission: "FROM_START" },
    })

    it("shows a working day of a mission by days as Mission, marked good, in both languages", async () => {
        const html = panel(await page({ shows: [byDays] }))
        expect(table(html)).toContain(`<span class="ui-badge ui-badge-good">${en.audit_value_MISSION}</span>`)
        expect(cards(html)).toContain(`<span class="ui-badge ui-badge-good">${en.audit_value_MISSION}</span>`)
        // Its badge says it all.
        expect(table(html)).not.toContain(en.day_mission_days)
        const arabic = table(panel(await page({ shows: [byDays], locale: "ar" })))
        expect(arabic).toContain(`<span class="ui-badge ui-badge-good">${ar.audit_value_MISSION}</span>`)
    })

    it("says so on a rest day inside one, and which kind on a day of a mission by hours", async () => {
        const rows = table(panel(await page({ shows: [rest, toEnd, fromStart] })))
        // As the page writes it: "isn't" with its apostrophe escaped.
        const html = (text: string) => text.replace(/'/g, "&#x27;")
        expect(rows).toContain(en.day_mission_days)
        expect(rows).toContain(html(en.day_mission_to_end))
        expect(rows).toContain(html(en.day_mission_from_start))
        const arabic = table(panel(await page({ shows: [rest, toEnd, fromStart], locale: "ar" })))
        for (const key of ["day_mission_days", "day_mission_to_end", "day_mission_from_start"] as const) expect(arabic).toContain(ar[key])
    })

    it("offers nothing to ask about on a mission day by days", async () => {
        const rows = table(panel(await page({ shows: [byDays] })))
        expect(rows).not.toContain("Ask for permission")
        expect(rows).not.toContain("Report a missing punch")
    })

    it("is written in sentence case, in both languages", () => {
        expect(en.audit_value_MISSION).toBe("Mission")
        expect([en.day_mission_days, en.day_mission_to_end, en.day_mission_from_start]).toEqual([
            "on a mission",
            "a mission until the end of the day, so early leave isn't counted",
            "a mission from the start of the day, so lateness isn't counted",
        ])
        for (const key of ["audit_value_MISSION", "day_mission_days", "day_mission_to_end", "day_mission_from_start"] as const) expect(ar[key]).toBeTruthy()
    })
})

describe("a day whose overtime was approved in part (ATTENDANCE_PLAN.md §13.1)", () => {
    const worked = (overtimeApprovedMinutes: number | null) => day({ id: "d9", overtimeMinutes: 120, overtimeStatus: "APPROVED", overtimeApprovedMinutes })

    it("says how much of it was, in both languages", async () => {
        expect(panel(await page({ shows: [worked(60)] }))).toContain("60 of 120 min of overtime approved")
        expect(panel(await page({ shows: [worked(60)], locale: "ar" }))).toContain("اعتُمدت ٦٠ دقيقة من ١٢٠ من العمل الإضافي")
    })

    it("says nothing where all of it was, or where it's paid without approval", async () => {
        for (const n of [120, 180, null]) expect(panel(await page({ shows: [worked(n)] }))).not.toContain("of overtime approved")
    })
})

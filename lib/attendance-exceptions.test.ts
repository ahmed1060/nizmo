import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * Attendance's Exceptions on the building blocks (UI_PLAN.md §5 step 5, part
 * 5): the month Days and Punches are about, and a day of it, under the page
 * header (DESIGN.md §5.3); what waits elsewhere as tiles that open it; the
 * kinds as the building blocks' tabs, kept in the address; each kind as a
 * list (§5.4); and excusing, or turning down overtime, in their dialog.
 */

const state = {
    locale: "en" as "en" | "ar",
    keys: [] as (string | null)[],
    exceptions: {} as { data?: unknown; error?: unknown },
    search: "tab=exceptions",
}
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: "ADMIN" } }, status: "authenticated" }) }))
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: state.locale, t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }),
}))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
const TEAM = new Set(["attendance.view_team", "attendance.correct", "attendance.approve_overtime", "dayoff.approve"])
vi.mock("@/lib/useCan", () => ({ useCan: () => ({ can: (p: string) => TEAM.has(p), companyWide: (p: string) => TEAM.has(p), canFor: (p: string) => TEAM.has(p), scope: (p: string) => (TEAM.has(p) ? "COMPANY" : null) }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null, setSelectedCompanyId: () => {} }) }))
vi.mock("swr", () => ({
    default: (key: string | null) => {
        state.keys.push(key)
        const idle = { data: undefined, error: undefined, isLoading: false, isValidating: false, mutate: async () => {} }
        if (key?.startsWith("/api/attendance/people")) {
            return { ...idle, data: { data: { today: "2026-10-31", people: [{ id: "u1", name: "Hana Saad", teamLeaderId: null }, { id: "u2", name: "Sami Nabil", teamLeaderId: null }] } } }
        }
        if (key?.startsWith("/api/attendance/exceptions")) return { ...idle, ...state.exceptions }
        return idle
    },
}))
vi.mock("swr/infinite", () => ({ default: () => ({ data: undefined, mutate: async () => {}, size: 1, setSize: () => {} }) }))
vi.mock("next/navigation", () => ({
    useSearchParams: () => new URLSearchParams(state.search),
    usePathname: () => "/dashboard/attendance",
    useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }),
}))

type Row = Record<string, unknown>
const none = { minutes: 0, days: 0, occurrence: 0, note: null }
const row = (fields: Row = {}): Row => ({
    id: "d1", userId: "u2", name: "Sami Nabil", teamLeaderId: null, date: "2026-10-15", status: "PRESENT",
    firstIn: "2026-10-15T09:12:00", lastOut: "2026-10-15T17:00:00", lateMinutes: 12, earlyLeaveMinutes: 0, overtimeMinutes: 0,
    deductionMinor: 12500, breakdown: { lateness: { minutes: 12, days: 0.25, occurrence: 3, note: "ESCALATED" }, earlyLeave: none, absenceDays: 0 },
    expectedStartMinutes: 540, expectedEndMinutes: 1020,
    ...fields,
})
const own = row({ id: "d9", userId: "u1", name: "Hana Saad", date: "2026-10-12" })
const DATA = {
    late: [row(), own], early: [], absent: [row({ id: "d2", date: "2026-10-16", status: "ABSENT", firstIn: null, lastOut: null, lateMinutes: 0, deductionMinor: 50000, breakdown: { lateness: none, earlyLeave: none, absenceDays: 1 } })],
    incomplete: [row({ id: "d3", date: "2026-10-19", status: "INCOMPLETE", lastOut: null, lateMinutes: 0 })],
    departure: [row({ id: "d6", date: "2026-10-20", status: "TO_CONFIRM", firstIn: "2026-10-20T09:00:00", lastOut: "2026-10-20T12:40:00", lateMinutes: 0, earlyLeaveMinutes: 260, deductionMinor: 0, breakdown: { lateness: none, earlyLeave: none, absenceDays: 0 } })],
    overtime: [row({ id: "d4", date: "2026-10-22", overtimeMinutes: 60, lateMinutes: 0, firstIn: "2026-10-22T10:00:00", lastOut: "2026-10-22T18:00:00" })],
    decided: [{ id: "x1", userId: "u2", name: "Sami Nabil", teamLeaderId: null, date: "2026-10-14", subject: "LATENESS", outcome: "EXCUSED", reason: "Bus strike" }],
    counts: { late: 2, early: 0, absent: 1, incomplete: 1, departure: 1, overtime: 1, permissions: 2, missing: 1, unmatched: 2, faceOverdue: 0 },
    capped: { absent: true },
}

async function page({ shows = DATA as typeof DATA | "loading" | "failed", locale = "en" as "en" | "ar", search = "tab=exceptions" } = {}) {
    state.locale = locale
    state.search = search
    state.keys = []
    state.exceptions = shows === "loading" ? {}
        : shows === "failed" ? { error: Object.assign(new Error("Request failed"), { info: { error: "Database unavailable" } }) }
            : { data: { data: shows } }
    const { default: AttendancePage } = await import("@/app/(dashboard)/dashboard/attendance/page")
    return renderToStaticMarkup(h(AttendancePage))
}
const panel = (html: string) => html.slice(html.indexOf('<div role="tabpanel" id="attendance-panel"'))
const period = (html: string) => {
    const at = html.indexOf('class="ui-panel ui-period"')
    return at < 0 ? "" : html.slice(at, html.indexOf("</div></div>", html.lastIndexOf("</select>")) )
}
const kinds = (html: string) => {
    // The kinds' tablist, inside the page's own.
    const at = html.indexOf('aria-label=', html.indexOf('role="tablist"'))
    return at < 0 ? "" : html.slice(at, html.indexOf("</div>", at))
}
const tiles = (html: string) => {
    const at = html.indexOf('<dl class="ui-tiles">')
    return at < 0 ? "" : html.slice(at, html.indexOf("</dl>", at))
}
const table = (html: string) => {
    const at = html.indexOf('<table class="ui-table">')
    return at < 0 ? "" : html.slice(at, html.indexOf("</table>", at))
}
const row_ = (html: string, key: string) => {
    const at = table(html).indexOf(`data-key="${key}"`)
    return at < 0 ? "" : table(html).slice(at, table(html).indexOf("</tr>", at))
}
const asked = () => state.keys.filter(k => k?.startsWith("/api/attendance/exceptions"))

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-11-01T01:00:00Z"))
})
afterEach(() => { vi.useRealTimers() })

describe("the exceptions' period", () => {
    it("is the month the other tabs are about, picked under the page header, and yesterday's with none, up to yesterday", async () => {
        // The company's today is 31 October, so yesterday is the 30th: only days that are over have exceptions.
        const bar = period(panel(await page()))
        expect(bar).toContain('class="ui-label">Month</label>')
        expect(bar).toMatch(/<option value="10" selected="">October<\/option>/)
        expect(asked()).toEqual(["/api/attendance/exceptions?from=2026-10-01&to=2026-10-30"])
        await page({ search: "tab=exceptions&year=2026&month=9" })
        expect(asked()).toEqual(["/api/attendance/exceptions?from=2026-09-01&to=2026-09-30"])
        expect(panel(await page())).not.toContain('type="date"')
    })

    it("can be one day of it, the days not over yet listed but not picked", async () => {
        const bar = period(panel(await page({ search: "tab=exceptions&year=2026&month=10&day=15" })))
        expect(bar).toMatch(/<option value="15" selected="">Thu 15<\/option>/)
        expect(bar).toContain('<option value="31" disabled="">Sat 31</option>')
        expect(asked()).toEqual(["/api/attendance/exceptions?from=2026-10-15&to=2026-10-15"])
    })

    it("asks nothing for a month or a day not over yet, and says so", async () => {
        const html = panel(await page({ search: "tab=exceptions&year=2026&month=11" }))
        expect(asked()).toEqual([])
        expect(html).toContain(`<p class="ui-empty-title">${en.exc_not_over}</p>`)
        await page({ search: "tab=exceptions&year=2026&month=10&day=31" })
        expect(asked()).toEqual([])
    })
})

describe("one person's exceptions", () => {
    const SEARCH = "tab=exceptions&year=2026&month=10"
    const whose = (html: string) => {
        const at = html.indexOf('class="ui-label">Person</label>')
        return at < 0 ? "" : html.slice(at, html.indexOf("</select>", at))
    }

    it("are picked beside the month and the day, everyone's until then, by the same list as Days", async () => {
        const field = whose(period(panel(await page())))
        expect(field).toMatch(/<option value="" selected="">Everyone<\/option>/)
        expect(field).toContain('<option value="u2">Sami Nabil</option>')
        expect(period(panel(await page({ locale: "ar" })))).toContain('class="ui-label">الموظف</label>')
    })

    it("are asked of the server, whichever the kind and the day, and kept in the address", async () => {
        const html = panel(await page({ search: `${SEARCH}&exceptionsOf=u2&kind=decided` }))
        expect(whose(html)).toMatch(/<option value="u2" selected="">Sami Nabil<\/option>/)
        expect(asked()).toEqual(["/api/attendance/exceptions?from=2026-10-01&to=2026-10-30&userId=u2"])
        await page({ search: `${SEARCH}&day=15&exceptionsOf=u2` })
        expect(asked()).toEqual(["/api/attendance/exceptions?from=2026-10-15&to=2026-10-15&userId=u2"])
    })

    it("are everyone's again for somebody the list doesn't have, as the field then says", async () => {
        const html = panel(await page({ search: `${SEARCH}&exceptionsOf=elsewhere` }))
        expect(whose(html)).toMatch(/<option value="" selected="">Everyone<\/option>/)
        expect(asked()).toEqual(["/api/attendance/exceptions?from=2026-10-01&to=2026-10-30"])
    })
})

describe("what waits elsewhere", () => {
    it("is a tile for each that waits, opening where it's decided, the month kept", async () => {
        const top = tiles(panel(await page({ search: "tab=exceptions&year=2026&month=10" })))
        expect(top).toContain('<a class="ui-tile-link" href="/dashboard/requests?tab=review">Requests to decide</a></dt><dd>3</dd>')
        expect(top).toContain('<a class="ui-tile-link" href="/dashboard/attendance?tab=numbers&amp;year=2026&amp;month=10">Punches with no person</a></dt><dd>2</dd>')
        // Nothing overdue, no tile.
        expect(top).not.toContain("Face checks overdue")
        expect(panel(await page())).not.toMatch(/<button[^>]*>[^<]*(Requests waiting|Punches with no person)/)
    })

    it("has no tile where the server counted none of it, as for one person", async () => {
        const one = { ...DATA, counts: { ...DATA.counts, permissions: null, missing: null, unmatched: null, faceOverdue: null } }
        expect(tiles(panel(await page({ shows: one as unknown as typeof DATA, search: "tab=exceptions&exceptionsOf=u2" })))).toBe("")
    })
})

describe("the kinds", () => {
    it("are the building blocks' tabs, each with how many, a plus where there are more than shown", async () => {
        const list = kinds(panel(await page()))
        expect(list).toMatch(/^aria-label="What needs a decision" class="ui-tabs">/)
        expect(list).toContain(">Late / left early (2)</button>")
        expect(list).toContain(">Absent (1+)</button>")
        expect(list).toContain(">Decided (1)</button>")
        expect(list).toMatch(/aria-selected="true"[^>]*>Late \/ left early/)
    })

    it("count in the page's digits on the Arabic page", async () => {
        expect(kinds(panel(await page({ locale: "ar" })))).toContain(`>${ar.exc_tab_late} (٢)</button>`)
    })

    it("open on the one the address names, so a reload or a link keeps it", async () => {
        expect(kinds(panel(await page({ search: "tab=exceptions&kind=overtime" })))).toMatch(/aria-selected="true"[^>]*>Overtime/)
        expect(kinds(panel(await page({ search: "tab=exceptions&kind=nonsense" })))).toMatch(/aria-selected="true"[^>]*>Late \/ left early/)
    })
})

describe("deducting all of it per policy (LATER_CHANGES_PLAN.md §7.85)", () => {
    const asks = (html: string) => html.includes(`>${en.exc_accept_all}</button>`)
    const given = (deductible: unknown) => ({ ...DATA, deductible }) as unknown as typeof DATA

    it("is offered beside the list while any waits, over every kind", async () => {
        const some = given({ lateness: 1, earlyLeave: 0, absence: 1, asked: false, own: true })
        expect(asks(panel(await page({ shows: some })))).toBe(true)
        expect(asks(panel(await page({ shows: some, search: "tab=exceptions&kind=overtime" })))).toBe(true)
    })

    it("isn't with none to take, for whoever corrects nobody, or from a server still on the code before it", async () => {
        expect(asks(panel(await page({ shows: given({ lateness: 0, earlyLeave: 0, absence: 0, asked: true, own: true }) })))).toBe(false)
        expect(asks(panel(await page({ shows: given(null) })))).toBe(false)
        expect(asks(panel(await page()))).toBe(false)
    })

    it("asks first, saying how many of each and what it leaves, then takes the dates and the person shown", () => {
        const source = readFileSync("app/(dashboard)/dashboard/attendance/ExceptionsTab.tsx", "utf8")
        expect(source).toContain("open={mayDeductAll && deductingAll === listUrl}")
        expect(source).toContain("act('deductAll', '/api/attendance/decisions/all', json('POST', { ...companyField, from, to, userId: personId || null }), 'exc_accepted')")
        for (const key of ["late", "early", "absent", "msg", "asked", "own", "undo"]) expect(source, key).toContain(`t('exc_accept_all_${key}')`)
    })
})

describe("each kind's list", () => {
    it("is a list of the days, a table on computers and a card for each on phones, each day dated and whose", async () => {
        const html = panel(await page())
        expect(table(html)).toContain('<caption class="ui-visually-hidden">Late / left early</caption>')
        expect(html).toContain('<ul class="ui-cards" aria-label="Late / left early">')
        const one = row_(html, "d1:LATENESS")
        expect(one).toContain('<div class="ui-item-title">Thu 15 Oct</div><div class="ui-item-detail">Sami Nabil</div>')
        expect(one).toContain("12 min late")
        expect(one).toContain("<bdi>09:12–17:00</bdi>")
        expect(one).toContain("repeated, charged more (3)")
        expect(one).toContain("0.25 days")
    })

    it("offers Don't deduct and Deduct per policy on another's day to whoever corrects it, and nothing on one's own", async () => {
        const html = panel(await page())
        expect(row_(html, "d1:LATENESS")).toMatch(/<button type="button" class="ui-btn ui-btn-primary ui-btn-sm">Don&#x27;t deduct<\/button><button type="button" class="ui-btn ui-btn-secondary ui-btn-sm">Deduct per policy<\/button>/)
        expect(row_(html, "d9:LATENESS")).not.toContain("<button")
    })

    it("for absences gives what the day costs", async () => {
        const one = row_(panel(await page({ search: "tab=exceptions&kind=absent" })), "d2")
        expect(one).toContain("<bdi>500.00</bdi>")
        expect(one).toContain(">Don&#x27;t deduct</button>")
    })

    it("for a missing punch gives the one there is, and Add a punch", async () => {
        const one = row_(panel(await page({ search: "tab=exceptions&kind=incomplete" })), "d3")
        expect(one).toContain("<bdi>09:12</bdi>")
        expect(one).toContain(en.day_unpriced_incomplete)
        expect(one).toContain(">Add a punch</button>")
    })

    it("for overtime gives the minutes, with Approve, Approve part and Reject", async () => {
        const one = row_(panel(await page({ search: "tab=exceptions&kind=overtime" })), "d4")
        expect(one).toContain("60 min")
        expect(one).toMatch(/>Approve<\/button><button type="button" class="ui-btn ui-btn-secondary ui-btn-sm">Approve part<\/button><button type="button" class="ui-btn ui-btn-secondary ui-btn-sm">Reject<\/button>/)
    })

    it("for the decided gives the decision as a badge, its reason, and Undo", async () => {
        const one = row_(panel(await page({ search: "tab=exceptions&kind=decided" })), "x1")
        expect(one).toContain('<span class="ui-badge ui-badge-good">Not deducted</span>')
        expect(one).toContain("Bus strike")
        expect(one).toContain(">Undo</button>")
    })

    describe("an absence turned into leave (§13.1, mark-leave)", () => {
        const absent = (leave: unknown) => ({ ...DATA, absent: [{ ...DATA.absent[0], leave }] })
        const one = async (leave: unknown, locale: "en" | "ar" = "en") => row_(panel(await page({ shows: absent(leave), locale, search: "tab=exceptions&kind=absent" })), "d2")
        const asked = { id: "r1", type: "SICK", from: "2026-10-16", to: "2026-10-16", reason: null }

        it("is a third choice beside the two, only where the server offers it", async () => {
            expect(await one({ credit: 4, asked: null })).toMatch(/>Deduct per policy<\/button><button type="button" class="ui-btn ui-btn-secondary ui-btn-sm">Turn into leave<\/button>/)
            expect(await one({ credit: 4, asked: null }, "ar")).toContain(">تحويل إلى إجازة</button>")
            expect(await one(null)).not.toContain("Turn into leave")
            expect(panel(await page())).not.toContain("Turn into leave")
        })

        it("is a review of their own request where one waits, said under the name", async () => {
            const html = await one({ credit: 4, asked })
            expect(html).toContain(">Review the leave request</button>")
            expect(html).toContain("Sick day off request, waiting for a decision")
            expect(html).not.toContain("Turn into leave")
        })

        it("is under Decided as leave, with its type and what its days came out of", async () => {
            const decided = (leave: unknown) => ({ ...DATA, decided: [{ ...DATA.decided[0], subject: "ABSENCE", reason: "Sent a note", leave }] })
            const row = async (leave: unknown) => row_(panel(await page({ shows: decided(leave), search: "tab=exceptions&kind=decided" })), "x1")
            const html = await row({ type: "SICK", days: 1, from: "CREDIT" })
            expect(html).toContain('<span class="ui-badge ui-badge-good">Turned into leave</span>')
            expect(html).toContain("Sick day off, 1 day from the day off credit")
            expect(html).toContain(">Undo</button>")
            expect(await row({ type: "SICK", days: 0, from: "CREDIT" })).toContain("Sick day off, no days deducted")
            // For whoever doesn't see their leave: that it's leave, and no more.
            const hidden = await row({})
            expect(hidden).toContain("Turned into leave")
            expect(hidden).not.toContain("Sick")
        })
    })

    describe("its window", () => {
        const dialog = async (offer: unknown, locale: "en" | "ar" = "en") => {
            state.locale = locale
            const { AbsenceLeaveForm } = await import("@/app/(dashboard)/dashboard/attendance/AbsenceLeaveDialog")
            return renderToStaticMarkup(h(AbsenceLeaveForm, { name: "Sami Nabil", day: "2026-10-16", offer, busy: false, onClose: () => {}, onSave: () => {} } as never))
        }

        it("asks for the type, the days, where they come from and why", async () => {
            const html = await dialog({ credit: 4, asked: null })
            for (const words of [en.exc_leave_hint.split(";")[0].slice(0, 40), en.exc_leave_type, "Regular day off", "Casual day off", "Sick day off", en.days_to_deduct_label, en.deduct_from_label, en.punch_reason]) expect(html).toContain(words)
            expect(html).toContain("Sami Nabil has 4 days of day off credit.")
            expect(html).toMatch(/<input[^>]*value="CREDIT"[^>]*checked=""|<input[^>]*checked=""[^>]*value="CREDIT"/)
        })

        it("takes the days out of the salary where the balance doesn't cover them", async () => {
            const html = await dialog({ credit: 0, asked: null })
            expect(html).toContain(en.insufficient_credit)
            expect(html).toMatch(/<input[^>]*value="SALARY"[^>]*checked=""|<input[^>]*checked=""[^>]*value="SALARY"/)
        })

        it("shows what they asked for, all its days, and asks for no type or reason", async () => {
            const html = await dialog({ credit: 9, asked: { id: "r1", type: "REGULAR", from: "2026-10-15", to: "2026-10-18", reason: "Wedding" } })
            expect(html).toContain("Wedding")
            expect(html).toContain("15 Oct")
            expect(html).toContain("18 Oct")
            // 15 to 18 October but for the Friday, as approving on Requests counts them.
            expect(html).toMatch(/<input[^>]*type="number"[^>]*value="3"/)
            expect(html).not.toContain("<select")
            expect(html).not.toContain("<textarea")
        })
    })

    it("says there's nothing to decide, while it loads, and when it didn't, with the server's word and Try again", async () => {
        expect(panel(await page({ shows: { ...DATA, late: [], early: [] } }))).toContain(`<p class="ui-empty-title">${en.exc_none}</p>`)
        expect(panel(await page({ shows: "loading" }))).toContain(`<p class="ui-empty-title">${en.loading}</p>`)
        const failed = panel(await page({ shows: "failed" }))
        expect(failed).toContain(`<p class="ui-empty-title">${en.exc_load_failed.replace("'", "&#x27;")}</p>`)
        expect(failed).toContain("Database unavailable")
        expect(failed).toContain(">Try again</button>")
    })
})

describe("a departure to confirm (ATTENDANCE_PLAN.md §6.9, §13.1, round 10, decisions 13 and 26, PR 274)", () => {
    it("is a kind of its own, between a punch missing and overtime, with how many", async () => {
        const list = kinds(panel(await page()))
        expect(list).toContain(">Departure to confirm (1)</button>")
        expect(list.indexOf(">Punch missing (1)")).toBeLessThan(list.indexOf(">Departure to confirm (1)"))
        expect(list.indexOf(">Departure to confirm (1)")).toBeLessThan(list.indexOf(">Overtime (1)"))
        expect(kinds(panel(await page({ locale: "ar" })))).toContain(`>${ar.exc_tab_departure} (١)</button>`)
    })

    it("gives the day's scans, the early leave, and that nothing is charged while it waits", async () => {
        const one = row_(panel(await page({ search: "tab=exceptions&kind=departure" })), "d6")
        expect(one).toContain('<div class="ui-item-title">Tue 20 Oct</div><div class="ui-item-detail">Sami Nabil</div>')
        expect(one).toContain("<bdi>09:00–12:40</bdi>")
        expect(one).toContain("Left 260 min early")
        expect(one).toContain(en.day_unpriced_to_confirm)
    })

    it("offers adding the departure first, then accepting or excusing the early leave, to whoever corrects it", async () => {
        const one = row_(panel(await page({ search: "tab=exceptions&kind=departure" })), "d6")
        expect(one).toMatch(/<button type="button" class="ui-btn ui-btn-primary ui-btn-sm">Add the departure<\/button><button type="button" class="ui-btn ui-btn-secondary ui-btn-sm">Deduct per policy<\/button><button type="button" class="ui-btn ui-btn-secondary ui-btn-sm">Don&#x27;t deduct<\/button>/)
        // One's own waiting day is somebody else's to settle.
        const mine = { ...DATA, departure: [row({ id: "d7", userId: "u1", name: "Hana Saad", status: "TO_CONFIRM", earlyLeaveMinutes: 200 })] }
        expect(row_(panel(await page({ shows: mine, search: "tab=exceptions&kind=departure" })), "d7")).not.toContain("<button")
    })

    it("lets a card's three actions go on to a second line on a phone, not past the card (found in the browser check)", () => {
        const css = readFileSync("components/ui/ui.css", "utf8")
        expect(css).toMatch(/\.ui-list-card-foot > \.ui-row-actions \{[^}]*flex-wrap: wrap;/)
    })

    it("settles the day as a decision on its early leave, adding the departure as a punch out", () => {
        const SOURCE = readFileSync("app/(dashboard)/dashboard/attendance/ExceptionsTab.tsx", "utf8")
        expect(SOURCE).toMatch(/kind === 'departure'[\s\S]*?decide\(r, 'EARLY_LEAVE', 'ACCEPTED'\)/)
        expect(SOURCE).toMatch(/kind === 'departure'[\s\S]*?openExcuse\(r, 'EARLY_LEAVE'\)/)
        expect(SOURCE).toContain("direction: 'OUT'")
    })
})

describe("settling a day with a punch missing (ATTENDANCE_PLAN.md §6.9, §13.1, round 10, decision 22, PR 275)", () => {
    const SOURCE = readFileSync("app/(dashboard)/dashboard/attendance/ExceptionsTab.tsx", "utf8")

    it("offers adding the punch first, then marking the day absent or accepting it as it is, to whoever corrects it", async () => {
        const one = row_(panel(await page({ search: "tab=exceptions&kind=incomplete" })), "d3")
        expect(one).toMatch(/<button type="button" class="ui-btn ui-btn-primary ui-btn-sm">Add a punch<\/button><button type="button" class="ui-btn ui-btn-secondary ui-btn-sm">Mark absent<\/button><button type="button" class="ui-btn ui-btn-secondary ui-btn-sm">Present, no deduction<\/button>/)
        // One's own day is somebody else's to settle.
        const mine = { ...DATA, incomplete: [row({ id: "d8", userId: "u1", name: "Hana Saad", status: "INCOMPLETE", lastOut: null })] }
        expect(row_(panel(await page({ shows: mine, search: "tab=exceptions&kind=incomplete" })), "d8")).not.toContain("<button")
        const arabic = row_(panel(await page({ locale: "ar", search: "tab=exceptions&kind=incomplete" })), "d3")
        expect(arabic).toContain(`>${ar.exc_mark_absent}</button>`)
        expect(arabic).toContain(`>${ar.exc_accept_as_is}</button>`)
    })

    it("can't mark a rest day or a holiday absent, where nobody was expected, only accept it", async () => {
        const rest = { ...DATA, incomplete: [row({ id: "d5", status: "INCOMPLETE", lastOut: null, expectedStartMinutes: null, expectedEndMinutes: null })] }
        const one = row_(panel(await page({ shows: rest, search: "tab=exceptions&kind=incomplete" })), "d5")
        expect(one).toContain(">Present, no deduction</button>")
        expect(one).not.toContain(">Mark absent</button>")
    })

    it("asks a reason for either in the excuse's dialog, saying what each does, as a decision on the day", () => {
        expect(SOURCE).toMatch(/kind === 'incomplete'[\s\S]*?openExcuse\(r, 'INCOMPLETE', 'ACCEPTED'\)/)
        expect(SOURCE).toMatch(/kind === 'incomplete'[\s\S]*?openExcuse\(r, 'INCOMPLETE', 'EXCUSED'\)/)
        // The same dialog, its reason asked under the field when it's missing.
        expect(SOURCE).toContain("void decide(excusing.row, excusing.subject, excusing.outcome, reason.trim())")
        for (const words of [en, ar]) {
            expect(words.exc_mark_absent_hint).toBeTruthy()
            expect(words.exc_accept_as_is_hint).toBeTruthy()
        }
        expect(en.exc_mark_absent_hint).toContain("charged as an absence")
        expect(en.exc_accept_as_is_hint).toContain("nothing of the day is deducted")
    })

    it("lists what was decided as the punch missing, marked absent or accepted as it is, with its reason and Undo", async () => {
        const decided = { ...DATA, decided: [
            { id: "x2", userId: "u2", name: "Sami Nabil", teamLeaderId: null, date: "2026-10-19", subject: "INCOMPLETE", outcome: "ACCEPTED", reason: "Went home ill" },
            { id: "x3", userId: "u2", name: "Sami Nabil", teamLeaderId: null, date: "2026-10-21", subject: "INCOMPLETE", outcome: "EXCUSED", reason: "At a client" },
        ] }
        const html = panel(await page({ shows: decided, search: "tab=exceptions&kind=decided" }))
        expect(row_(html, "x2")).toContain(`>${en.exc_tab_incomplete}<`)
        expect(row_(html, "x2")).toContain('<span class="ui-badge ui-badge-neutral">Marked absent</span>')
        expect(row_(html, "x2")).toContain("Went home ill")
        expect(row_(html, "x3")).toContain('<span class="ui-badge ui-badge-good">Present, no deduction</span>')
        expect(row_(html, "x3")).toContain(">Undo</button>")
    })
})

describe("found in the interface audit (PR 151)", () => {
    it("gives no times for a day with no punch, where it said —–—", async () => {
        const noPunch = { ...DATA, overtime: [row({ id: "d5", date: "2026-10-29", overtimeMinutes: 45, lateMinutes: 0, firstIn: null, lastOut: null })] }
        const one = row_(panel(await page({ shows: noPunch, search: "tab=exceptions&kind=overtime" })), "d5")
        expect(one).toContain("45 min")
        expect(one).not.toContain("—–—")
        expect(one).not.toContain("<bdi>")
    })

    it("names one day's list as on that day, not in it", async () => {
        expect(panel(await page({ search: "tab=exceptions&year=2026&month=10&day=15" }))).toContain('<h2 class="ui-section-title">To decide on Thursday 15 October</h2>')
        expect(panel(await page())).toContain('<h2 class="ui-section-title">To decide in October 2026</h2>')
    })
})

describe("Exceptions is on the building blocks", () => {
    const SOURCE = readFileSync("app/(dashboard)/dashboard/attendance/ExceptionsTab.tsx", "utf8")

    it("has no hand-made styles, old buttons, old tables, spinner or old modal left", () => {
        expect(SOURCE).not.toContain("style={")
        expect(SOURCE).not.toMatch(/className=\{?['"`](btn|input|label|glass|table)/)
        expect(SOURCE).not.toContain("LoadingSpinner")
        expect(SOURCE).not.toContain("ConfirmModal")
        expect(SOURCE).toContain("<DataList")
        expect(SOURCE).toContain("<PeriodBar>")
    })

    it("excuses in the building blocks' dialog: why, said under its field when it's missing", () => {
        expect(SOURCE).toMatch(/<Dialog\s+open=\{excusing !== null\}/)
        expect(SOURCE).toContain("t('punch_reason_required')")
    })

    it("turns overtime down in the building blocks' dialog, the reason its own choice, the danger button its confirm", () => {
        expect(SOURCE).toMatch(/<Dialog\s+open=\{rejecting !== null\}/)
        expect(SOURCE).toMatch(/<Button variant="danger"[\s\S]*?>\s*\{t\('req_reject'\)\}\s*<\/Button>/)
    })

    it("approves part of a day's overtime in a dialog of its own, which closes once it's saved", () => {
        expect(SOURCE).toContain("<OvertimePartDialog key={parting.id}")
        expect(SOURCE).toContain("void overtime(parting, 'APPROVED', why, part).then(ok => { if (ok) setParting(null) })")
        expect(SOURCE).toContain("...(part ? { minutes: part } : {})")
    })

    it("takes the month and day from the address, and the kind too", () => {
        expect(SOURCE).toContain("useMonthInAddress(today, yesterday)")
        expect(SOURCE).toContain("useDayInAddress(period, yesterday)")
        expect(SOURCE).toContain("params.get('kind')")
    })
})

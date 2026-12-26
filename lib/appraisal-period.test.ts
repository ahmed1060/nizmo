import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { APPRAISAL_PERIODS, customPeriod, isNamedPeriod, isPeriod, periodDays, periodRange, withPeriod } from "@/lib/appraisal-period"
import { periodText } from "@/lib/calendar-text"
import { ar } from "@/lib/translations/ar"
import { en } from "@/lib/translations/en"

/** The period performance is worked out over (LATER_CHANGES_PLAN.md §7.72). */

const CAIRO = "Africa/Cairo"
const range = (period: string, now: string, zone = CAIRO) => {
    const found = periodRange(period, new Date(now), zone)
    return found && [found.gte.toISOString(), found.lt.toISOString()]
}

describe("the period performance is over", () => {
    it("is a name or two days in order, and nothing else", () => {
        expect(APPRAISAL_PERIODS.every(isPeriod)).toBe(true)
        expect(isPeriod("2026-12-01..2026-12-20")).toBe(true)
        expect(isPeriod("2026-12-01..2026-12-01")).toBe(true)
        for (const other of ["", null, undefined, "week", "2026-12-01", "2026-12-20..2026-12-01", "2026-02-30..2026-03-01", "2026-12-01..", "2026-12-01..2026-12-02..2026-12-03"]) expect(isPeriod(other), String(other)).toBe(false)
        // Home has the named ones only.
        expect(isNamedPeriod("2026-12-01..2026-12-20")).toBe(false)
        expect(customPeriod("2026-12-20", "2026-12-01")).toBe("2026-12-01..2026-12-20")
    })

    it("is whole months and years of the calendar", () => {
        const december = { year: 2026, month: 12 }
        expect(periodDays("month", december)).toEqual({ from: "2026-12-01", to: "2026-12-31" })
        expect(periodDays("last_month", december)).toEqual({ from: "2026-11-01", to: "2026-11-30" })
        expect(periodDays("year", december)).toEqual({ from: "2026-01-01", to: "2026-12-31" })
        expect(periodDays("last_year", december)).toEqual({ from: "2025-01-01", to: "2025-12-31" })
        expect(periodDays("all", december)).toBeNull()
        // In January, last month is last year's; and February has its leap day.
        expect(periodDays("last_month", { year: 2027, month: 1 })).toEqual({ from: "2026-12-01", to: "2026-12-31" })
        expect(periodDays("last_month", { year: 2028, month: 3 })).toEqual({ from: "2028-02-01", to: "2028-02-29" })
    })

    it("starts and ends on the company's own calendar", () => {
        // 00:30 on 1 December in Cairo is still November in UTC.
        expect(range("month", "2026-11-30T22:30:00Z")).toEqual(["2026-11-30T22:00:00.000Z", "2026-12-31T22:00:00.000Z"])
        expect(range("last_month", "2026-11-30T22:30:00Z")).toEqual(["2026-10-31T22:00:00.000Z", "2026-11-30T22:00:00.000Z"])
        expect(range("year", "2026-12-15T12:00:00Z")).toEqual(["2025-12-31T22:00:00.000Z", "2026-12-31T22:00:00.000Z"])
        expect(range("all", "2026-12-15T12:00:00Z")).toBeNull()
    })

    it("has both days of a custom one whole, the day the clocks go forward too", () => {
        expect(range("2026-12-01..2026-12-20", "2026-12-24T12:00:00Z")).toEqual(["2026-11-30T22:00:00.000Z", "2026-12-20T22:00:00.000Z"])
        // Cairo skips midnight on 24 April 2026: the day starts at 01:00, which is 22:00 UTC.
        expect(range("2026-04-24..2026-04-24", "2026-12-24T12:00:00Z")).toEqual(["2026-04-23T22:00:00.000Z", "2026-04-24T21:00:00.000Z"])
    })

    it("goes with a link, but for the one every screen opens on", () => {
        expect(withPeriod("/dashboard/employees/e1?mode=view", "month")).toBe("/dashboard/employees/e1?mode=view")
        expect(withPeriod("/dashboard/employees/e1?mode=view", "last_year")).toBe("/dashboard/employees/e1?mode=view&period=last_year")
        expect(withPeriod("/dashboard/employees/e1", "2026-12-01..2026-12-20")).toBe("/dashboard/employees/e1?period=2026-12-01..2026-12-20")
    })

    it("is said by its days, and its year where it isn't all in this one", () => {
        const today = "2026-12-24"
        expect(periodText("2026-12-01", "2026-12-20", "en", today)).toMatch(/^1\s?–\s?20 December$/)
        expect(periodText("2026-12-05", "2026-12-05", "en", today)).toBe("5 December")
        expect(periodText("2025-12-20", "2026-01-05", "en", today)).toContain("2025")
    })
})

describe("picking it", () => {
    const PICKER = readFileSync("components/appraisal/PeriodPicker.tsx", "utf8")
    const HOME = readFileSync("components/appraisal/TopPerformers.tsx", "utf8")
    const CARD = readFileSync("components/appraisal/AppraisalCard.tsx", "utf8")

    it("offers a custom one first, then the rest in the owner's order (24 December)", () => {
        expect(APPRAISAL_PERIODS).toEqual(["last_month", "month", "last_year", "year", "all"])
        expect(PICKER.indexOf("label={t('appraisal_custom')} picked")).toBeLessThan(PICKER.indexOf("APPRAISAL_PERIODS.map("))
        expect([ar.appraisal_custom, ar.appraisal_last_month, ar.appraisal_month, ar.appraisal_last_year, ar.appraisal_year, ar.appraisal_all])
            .toEqual(["فترة مخصصة", "الشهر الماضي", "هذا الشهر", "العام الماضي", "هذا العام", "كل الفترات"])
        expect(en.appraisal_all).toBe("All time")
    })

    it("opens on this month everywhere, and has no custom one on Home", () => {
        expect(HOME).toContain("<PeriodPicker value={picked} onChange={pick} custom={false} />")
        expect(CARD).toContain("useAddressState<string>('period', OPENING_PERIOD, isPeriod)")
        expect(readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8")).toContain("isNamedPeriod(searchParams.period) ? searchParams.period : OPENING_PERIOD")
    })

    it("stays the one picked from a person's page to its edit and back", () => {
        const form = readFileSync("components/EmployeeProfileForm.tsx", "utf8")
        expect(form).toContain("href={withPeriod(`/dashboard/employees/${userId}`, period)}")
        expect(form).toContain("cancelHref={withPeriod(`/dashboard/employees/${userId}?mode=view`, period)}")
    })

    it("changes nothing until a custom one has both its days", () => {
        expect(PICKER).toContain("if (first === null) return setFirst(iso)")
    })

    it("asks the server for a person's performance as the page asks for the person: one's own, or with See employees", () => {
        const route = readFileSync("app/api/users/[id]/appraisal/route.ts", "utf8")
        expect(route).toContain('session.user.id !== userId && (!can(session.user, "employees.view") || !await verifyResourceAccess(session, userId, "USER"))')
        expect(route).toContain("AppraisalService.profile(session.user, person,")
    })
})

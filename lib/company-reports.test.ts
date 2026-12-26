import { beforeEach, describe, expect, it, vi } from "vitest"
import { firstWorkday, lastMonth, lastWeek, reportsDue, weekStart } from "@/lib/company-reports"
import { weekdayOf } from "@/lib/attendance/calendar"

/**
 * Which day a company's reports go out, and who gets them
 * (LATER_CHANGES_PLAN.md §7.73, PR 2).
 */

const SUN = 0, MON = 1, TUE = 2, WED = 3, THU = 4, FRI = 5, SAT = 6
const SUN_TO_THU = [SUN, MON, TUE, WED, THU]
const SAT_TO_THU = [SAT, SUN, MON, TUE, WED, THU]

/** What's due on a date for a company working these days, less these holidays. */
const due = (today: string, week: readonly number[] = SUN_TO_THU, holidays: string[] = []) =>
    reportsDue(today, () => week, d => holidays.includes(d) || !week.includes(weekdayOf(d)))
const kinds = (...args: Parameters<typeof due>) => due(...args).map(r => r.kind)

describe("the first work day after the days off", () => {
    it.each([
        ["Friday and Saturday off", SUN_TO_THU, SUN],
        ["Friday off", SAT_TO_THU, SAT],
        ["Saturday and Sunday off", [MON, TUE, WED, THU, FRI], MON],
        ["none off: the day after Friday", [0, 1, 2, 3, 4, 5, 6], SAT],
        ["two days apart: the one after Friday", [SAT, MON, TUE, WED, THU], SAT],
        ["one day and then two: after the two", [SAT, SUN, WED, THU], WED],
        ["two days apart, neither Friday: the first after it", [SAT, SUN, TUE, WED, FRI], TUE],
        ["one work day a week", [WED], WED],
    ])("%s", (_, week, first) => expect(firstWorkday(week)).toBe(first))
})

describe("the weekly report", () => {
    // 27 December 2026 is a Sunday.
    it("is due on the week's first work day, for the seven days before it", () => {
        expect(due("2026-12-27")).toEqual([{ kind: "WEEKLY", period: { from: "2026-12-20", to: "2026-12-26" } }])
        expect(due("2026-12-26", SAT_TO_THU)).toEqual([{ kind: "WEEKLY", period: { from: "2026-12-19", to: "2026-12-25" } }])
    })

    it("has a second chance the next work day, as the same report, and none after", () => {
        expect(due("2026-12-28")).toEqual(due("2026-12-27"))
        for (const day of ["2026-12-29", "2026-12-30", "2026-12-31"]) expect(kinds(day)).toEqual([])
    })

    it("isn't due on a day off", () => {
        for (const day of ["2026-12-25", "2026-12-26"]) expect(kinds(day)).toEqual([])
    })

    it("waits for the first work day after a holiday, still for the week before", () => {
        const holidays = ["2026-12-27", "2026-12-28"]
        expect(kinds("2026-12-27", SUN_TO_THU, holidays)).toEqual([])
        expect(due("2026-12-29", SUN_TO_THU, holidays)).toEqual([{ kind: "WEEKLY", period: { from: "2026-12-20", to: "2026-12-26" } }])
        expect(kinds("2026-12-30", SUN_TO_THU, holidays)).toEqual(["WEEKLY"])
        expect(kinds("2026-12-31", SUN_TO_THU, holidays)).toEqual([])
    })

    it("isn't due at all in a week that's all holidays", () => {
        const holidays = ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"]
        for (let d = 13; d < 20; d++) expect(kinds(`2026-12-${d}`, SUN_TO_THU, holidays)).toEqual([])
        expect(due("2026-12-20", SUN_TO_THU, holidays)[0].period).toEqual({ from: "2026-12-13", to: "2026-12-19" })
    })

    it("follows the work week in force on each day, where it changes partway", () => {
        // Sunday to Thursday, then Saturday to Thursday from Wednesday the 16th.
        const weekOn = (d: string) => d < "2026-12-16" ? SUN_TO_THU : SAT_TO_THU
        const off = (d: string) => !weekOn(d).includes(weekdayOf(d))
        const on = (d: string) => reportsDue(d, weekOn, off).map(r => r.period.from)
        expect(on("2026-12-13")).toEqual(["2026-12-06"])
        expect(on("2026-12-16")).toEqual([])
        expect(on("2026-12-19")).toEqual(["2026-12-12"])
        // The other way, a week is a day longer: nothing's due on its last day.
        const back = (d: string) => d < "2026-12-16" ? SAT_TO_THU : SUN_TO_THU
        expect(weekStart("2026-12-19", back)).toBeNull()
        expect(weekStart("2026-12-20", back)).toBe("2026-12-20")
    })
})

describe("the week the report is about", () => {
    it("is the one the report that went out covers, on every day until the next", () => {
        const [{ period }] = due("2026-12-27")
        for (const day of ["2026-12-27", "2026-12-30", "2027-01-01", "2027-01-02"]) expect(lastWeek(day, () => SUN_TO_THU)).toEqual(period)
        expect(lastWeek("2027-01-03", () => SUN_TO_THU)).toEqual({ from: "2026-12-27", to: "2027-01-02" })
        expect(lastWeek("2026-12-26", () => SAT_TO_THU)).toEqual({ from: "2026-12-19", to: "2026-12-25" })
    })

    it("is always seven days, on a day a change of the work week leaves outside any week too", () => {
        // Saturday to Thursday until 29 December, then Monday to Friday.
        const week = (d: string) => d < "2026-12-29" ? SAT_TO_THU : [MON, TUE, WED, THU, FRI]
        expect(weekStart("2027-01-02", week)).toBeNull()
        expect(lastWeek("2027-01-02", week)).toEqual({ from: "2026-12-19", to: "2026-12-25" })
    })
})

describe("the monthly report", () => {
    it("is due on the month's first work day and the next, for the month before", () => {
        // 1 January 2027 is a Friday.
        expect(kinds("2027-01-01", SAT_TO_THU)).toEqual([])
        expect(due("2027-01-02", SAT_TO_THU)).toEqual([
            { kind: "WEEKLY", period: { from: "2026-12-26", to: "2027-01-01" } },
            { kind: "MONTHLY", period: { from: "2026-12-01", to: "2026-12-31" } },
        ])
        expect(kinds("2027-01-03", SAT_TO_THU)).toEqual(["WEEKLY", "MONTHLY"])
        expect(kinds("2027-01-04", SAT_TO_THU)).toEqual([])
    })

    it("waits out a holiday however long, and covers a short month whole", () => {
        const holidays = Array.from({ length: 9 }, (_, i) => `2027-03-0${i + 1}`)
        for (const day of holidays) expect(kinds(day, SUN_TO_THU, holidays)).toEqual([])
        expect(due("2027-03-10", SUN_TO_THU, holidays)).toContainEqual({ kind: "MONTHLY", period: { from: "2027-02-01", to: "2027-02-28" } })
    })
})

const state = vi.hoisted(() => ({ people: [] as { id: string; actingUntil: Date | null; ownerPeriods: { id: string }[] }[], where: null as unknown, timezone: "Africa/Cairo", asked: [] as string[] }))
vi.mock("@/lib/prisma", () => ({
    prisma: {
        user: { findMany: async ({ where }: { where: unknown }) => { state.where = where; return state.people } },
        company: { findUniqueOrThrow: async () => ({ timezone: state.timezone }) },
    },
}))
vi.mock("@/lib/services/attendance-policy.service", () => ({ AttendancePolicyService: { versions: async () => [] } }))
vi.mock("@/lib/services/payroll-period.service", () => ({
    PayrollPeriodService: { dayOff: async (_db: unknown, _company: string, from: string, to: string) => { state.asked = [from, to]; return (d: string) => [5, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) } },
}))

describe("a company's reports", () => {
    beforeEach(() => { state.timezone = "Africa/Cairo" })
    const service = async () => (await import("@/lib/services/company-report.service")).CompanyReportService
    const admin = (id: string, owner = false, actingUntil: Date | null = null) => ({ id, actingUntil, ownerPeriods: owner ? [{ id: `o-${id}` }] : [] })

    it("go to every owner, and to no other Admin", async () => {
        state.people = [admin("a1"), admin("o1", true), admin("o2", true)]
        expect(await (await service()).readers("c1")).toEqual(["o1", "o2"])
    })

    it("go to its Admins while it has no owner, less one only acting", async () => {
        state.people = [admin("a1"), admin("a2"), admin("a3", false, new Date("2027-01-10"))]
        expect(await (await service()).readers("c1")).toEqual(["a1", "a2"])
    })

    it("ask only for this company's, with its switch on, who can sign in", async () => {
        await (await service()).readers("c1")
        expect(state.where).toEqual({
            companyId: "c1", company: { companyReportsOn: true }, role: "ADMIN", status: { notIn: ["SUSPENDED", "DELETED", "ARCHIVED"] },
        })
    })

    it("are read by those it goes to alone, never by a Super Admin or another role", async () => {
        const Reports = await service()
        state.people = [admin("a1"), admin("o1", true)]
        expect(await Reports.reads({ id: "o1", role: "ADMIN", companyId: "c1" })).toBe(true)
        expect(await Reports.reads({ id: "a1", role: "ADMIN", companyId: "c1" })).toBe(false)
        state.where = null
        for (const role of ["SUPER_ADMIN", "TEAM_LEADER", "EMPLOYEE"]) expect(await Reports.reads({ id: "o1", role, companyId: "c1" })).toBe(false)
        expect(await Reports.reads({ id: "o1", role: "ADMIN", companyId: null })).toBe(false)
        expect(state.where).toBeNull()
    })

    it("are due by the company's own date, Sunday to Thursday without a policy", async () => {
        const Reports = await service()
        // Saturday evening in UTC, Sunday already in Cairo.
        const at = new Date("2026-12-26T22:30:00Z")
        expect((await Reports.due("c1", at)).map(r => r.kind)).toEqual(["WEEKLY"])
        expect(state.asked).toEqual(["2026-12-01", "2026-12-27"])
        state.timezone = "UTC"
        expect(await Reports.due("c1", at)).toEqual([])
        // Early in a month, the days off are read from the week's start.
        await Reports.due("c1", new Date("2027-01-03T05:00:00Z"))
        expect(state.asked).toEqual(["2026-12-28", "2027-01-03"])
    })
})

describe("the month the monthly report is about", () => {
    it.each([
        ["any day of a month", "2026-12-24", "2026-11-01", "2026-11-30"],
        ["the first of a year", "2027-01-01", "2026-12-01", "2026-12-31"],
        ["March, after a leap year's February", "2028-03-31", "2028-02-01", "2028-02-29"],
    ])("on %s is the one before", (_, today, from, to) => expect(lastMonth(today)).toEqual({ from, to }))
})

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * Leave taken out of salary, by the months its days fall in
 * (LATER_CHANGES_PLAN.md §7.68). The services run as they are, against a
 * database held in memory with just the tables they read and write.
 *
 * 25 December 2026 and 1 January 2027 are Fridays, which leave doesn't
 * count: from 25 December to 4 January it's six work days in December and
 * three in January.
 */

type Row = Record<string, any>
const tables: Record<string, Row[]> = {}
const locks: string[] = []

const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, want]) => {
    if (want === undefined) return true
    if (key === "OR") return (want as Row[]).some(w => matches(row, w))
    if (key.includes("_") && want && typeof want === "object" && !(key in row)) return matches(row, want)
    const has = row[key]
    if (want && typeof want === "object" && !(want instanceof Date)) {
        if ("in" in want) return want.in.includes(has)
        if ("gt" in want) return has > want.gt
        if ("not" in want) return has !== want.not
        return !!has && matches(has, want)
    }
    return has === want
})
const sorted = (rows: Row[], orderBy: Row | Row[] = []) => [...rows].sort((a, b) => {
    for (const rule of [orderBy].flat()) {
        const [[key, way]] = Object.entries(rule)
        if (a[key] !== b[key]) return (a[key] < b[key] ? -1 : 1) * (way === "desc" ? -1 : 1)
    }
    return 0
})
const write = (row: Row, data: Row) => {
    for (const [key, value] of Object.entries(data)) {
        row[key] = value && typeof value === "object" && "increment" in value ? Number(row[key]) + Number(value.increment) : value
    }
}
let ids = 0
const model = (name: string) => {
    const rows = () => (tables[name] ??= [])
    const all = async ({ where, orderBy }: Row = {}) => sorted(rows().filter(r => matches(r, where)), orderBy).map(r => ({ ...r }))
    const first = async (args: Row) => (await all(args))[0] ?? null
    return {
        findMany: all, findFirst: first, findUnique: first,
        create: async ({ data }: Row) => { const row = { id: `${name}-${++ids}`, createdAt: new Date(), ...data }; rows().push(row); return { ...row } },
        update: async ({ where, data }: Row) => { const row = rows().find(r => matches(r, where))!; write(row, data); return { ...row } },
        updateMany: async ({ where, data }: Row) => { const hit = rows().filter(r => matches(r, where)); hit.forEach(r => write(r, data)); return { count: hit.length } },
        upsert: async ({ where, create }: Row) => {
            const found = rows().find(r => matches(r, where))
            if (found) return { ...found }
            const row = { id: `${name}-${++ids}`, createdAt: new Date(), ...create }
            rows().push(row)
            return { ...row }
        },
    }
}
const db: any = new Proxy({}, {
    get(_t, prop: string) {
        if (prop === "$queryRaw") return async (_sql: unknown, key: string) => { locks.push(key); return [] }
        if (prop === "$transaction") return async (run: any) => run(db)
        if (prop === "then") return undefined
        return model(prop)
    },
})
vi.mock("@/lib/prisma", () => ({ prisma: db }))

const COMPANY = { id: "c1", timezone: "Africa/Cairo", payrollCloseDay: null as number | null, payrollDay: 1, paydayLastDay: false, paydayNextMonth: true, paydayMove: "BEFORE" }
const leaveOf = (from: string, to: string | null, id = "r1") => ({
    id, userId: "e1", date: new Date(`${from}T00:00:00Z`), endDate: to ? new Date(`${to}T00:00:00Z`) : null, user: { companyId: "c1" as string | null },
})
const CROSSING = leaveOf("2026-12-25", "2027-01-04")

const deductions = () => sorted(tables.salaryAdjustment ?? [], [{ year: "asc" }, { month: "asc" }])
    .filter(a => a.status === "ACTIVE").map(a => [`${a.year}-${String(a.month).padStart(2, "0")}`, Number(a.amount)])
const totals = () => sorted(tables.salaryRecord ?? [], [{ year: "asc" }, { month: "asc" }]).map(r => [`${r.year}-${String(r.month).padStart(2, "0")}`, Number(r.deductions)])
const run = (year: number, month: number, status: string) => (tables.payrollRun ??= []).push({ companyId: "c1", year, month, status, periodStart: null, periodEnd: null })
const deducted = (year: number, month: number, amount: number, more: Row = {}) => {
    (tables.salaryAdjustment ??= []).push({ id: `a${++ids}`, userId: "e1", source: "DAY_OFF", sourceId: "r1", type: "DEDUCTION", unit: "DAYS", status: "ACTIVE", year, month, amount, createdAt: new Date(ids), ...more })
    if (!more.status) (tables.salaryRecord ??= []).push({ id: `s${++ids}`, userId: "e1", year, month, totalDays: 31, deductions: amount, bonusDays: 0, createdAt: new Date() })
}

const service = () => import("./services/day-off-salary")

beforeEach(() => {
    for (const name of Object.keys(tables)) delete tables[name]
    tables.company = [{ ...COMPANY }]
    tables.user = [{ id: "e1", companyId: "c1", salary: 3000 }]
    tables.dayOffRequest = [CROSSING]
    locks.length = 0
    ids = 0
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T10:00:00Z") })
})
afterEach(() => { vi.useRealTimers() })

describe("days shared over months", () => {
    it("add up to what was typed, in halves where it is", async () => {
        const { splitDays } = await import("./day-off-months")
        expect(splitDays(9, [6, 3])).toEqual([6, 3])
        expect(splitDays(5, [7, 3])).toEqual([3.5, 1.5])
        expect(splitDays(20, [7, 3])).toEqual([14, 6])
        expect(splitDays(0.5, [7, 3])).toEqual([0.5, 0])
        expect(splitDays(1, [1, 1, 1])).toEqual([0.5, 0.5, 0])
        // Not a half: in hundredths, as they're kept.
        expect(splitDays(1.25, [1, 1])).toEqual([0.63, 0.62])
        for (const amount of [0.5, 1, 2.5, 7, 9.5, 13, 0.01, 3.33]) for (const weights of [[6, 3], [1, 22, 4], [5]]) {
            expect(Math.round(splitDays(amount, weights).reduce((a, b) => a + b, 0) * 100) / 100).toBe(amount)
        }
    })

    it("are counted by the leave's work days, or every day of leave that has none", async () => {
        const { countedDates } = await import("./day-off-months")
        expect(countedDates("2026-12-25", "2027-01-04")).toEqual(["2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-02", "2027-01-03", "2027-01-04"])
        expect(countedDates("2026-12-25", null)).toEqual(["2026-12-25"])
    })
})

describe("approving leave taken out of salary", () => {
    it("takes each day out of its own month, and each month's total with it", async () => {
        await (await service()).deductLeave(db, CROSSING, 9)
        expect(deductions()).toEqual([["2026-12", 6], ["2027-01", 3]])
        expect(totals()).toEqual([["2026-12", 6], ["2027-01", 3]])
        // One request's, and its id kept where it belongs, not in the words.
        expect(tables.salaryAdjustment.map(a => [a.source, a.sourceId, a.reason])).toEqual([["DAY_OFF", "r1", "Day off deduction"], ["DAY_OFF", "r1", "Day off deduction"]])
    })

    it("takes leave in one month out of that month, not the one it's approved in", async () => {
        await (await service()).deductLeave(db, leaveOf("2027-02-07", "2027-02-08"), 2)
        expect(deductions()).toEqual([["2027-02", 2]])
    })

    it("shares days typed that aren't the leave's work days the same way", async () => {
        await (await service()).deductLeave(db, CROSSING, 5)
        expect(deductions()).toEqual([["2026-12", 3.5], ["2027-01", 1.5]])
    })

    it("goes by when the company's payroll closes", async () => {
        tables.company[0].payrollCloseDay = 25
        // Thursday the 24th is December's; Saturday the 26th to Monday the 28th, January's.
        await (await service()).deductLeave(db, leaveOf("2026-12-24", "2026-12-28"), 4)
        expect(deductions()).toEqual([["2026-12", 1], ["2027-01", 3]])
    })

    it("takes an approved month's days out of the first month still open", async () => {
        run(2026, 12, "APPROVED")
        await (await service()).deductLeave(db, CROSSING, 9)
        expect(deductions()).toEqual([["2027-01", 9]])
        tables.salaryAdjustment = []
        run(2027, 1, "PAID")
        locks.length = 0
        await (await service()).deductLeave(db, CROSSING, 9)
        expect(deductions()).toEqual([["2027-02", 9]])
        // Held before it's written, and in month order.
        expect(locks.slice(0, 4)).toEqual(["2026-12", "2027-01", "2027-02", "2027-02"].map(m => `attendance-month:c1:${m}`))
    })

    it("leaves a draft month its own days", async () => {
        run(2026, 11, "PAID")
        run(2026, 12, "DRAFT")
        await (await service()).deductLeave(db, CROSSING, 9)
        expect(deductions()).toEqual([["2026-12", 6], ["2027-01", 3]])
    })

    it("goes by the calendar for someone with no company", async () => {
        tables.user[0].companyId = null
        await (await service()).deductLeave(db, { ...CROSSING, user: { companyId: null } }, 9)
        expect(deductions()).toEqual([["2026-12", 6], ["2027-01", 3]])
        expect(locks).toEqual([])
    })

    it("makes a coming month's record at that month's salary, not today's (Codex review on PR 590)", async () => {
        tables.salaryChange = [
            { userId: "e1", monthlyAmount: 3000, effectiveFrom: new Date("2026-01-01T00:00:00Z"), createdAt: new Date("2026-01-01T00:00:00Z") },
            { userId: "e1", monthlyAmount: 6000, effectiveFrom: new Date("2026-12-31T22:00:00Z"), createdAt: new Date("2026-12-10T00:00:00Z") },
        ]
        await (await service()).deductLeave(db, CROSSING, 9)
        expect(sorted(tables.salaryRecord, { year: "asc" }).map(r => Number(r.baseSalary))).toEqual([3000, 6000])
    })

    it("refuses no days, fewer, or too many, and writes nothing", async () => {
        const { deductLeave } = await service()
        for (const days of [0, -1, 1001, Number.NaN]) await expect(deductLeave(db, CROSSING, days)).rejects.toThrow("INVALID_ADJUSTMENT_AMOUNT")
        expect(tables.salaryAdjustment ?? []).toEqual([])
    })
})

describe("changing the days afterwards", () => {
    const change = async (days: number) => (await service()).changeLeaveDeduction(db, CROSSING, days)

    it("shares the new days over both months, their totals too", async () => {
        deducted(2026, 12, 6); deducted(2027, 1, 3)
        await change(6)
        expect(deductions()).toEqual([["2026-12", 4], ["2027-01", 2]])
        expect(totals()).toEqual([["2026-12", 4], ["2027-01", 2]])
        await change(0)
        expect(totals()).toEqual([["2026-12", 0], ["2027-01", 0]])
        await change(9)
        expect(deductions()).toEqual([["2026-12", 6], ["2027-01", 3]])
        expect(totals()).toEqual([["2026-12", 6], ["2027-01", 3]])
        expect(tables.salaryAdjustment).toHaveLength(2)
    })

    it("splits one deducted whole in one month before this", async () => {
        deducted(2026, 12, 9)
        await change(9)
        expect(deductions()).toEqual([["2026-12", 6], ["2027-01", 3]])
        expect(totals()).toEqual([["2026-12", 6], ["2027-01", 3]])
    })

    it("leaves what an approved month took, the rest being the open month's", async () => {
        deducted(2026, 12, 6); deducted(2027, 1, 3)
        run(2026, 12, "APPROVED")
        await change(8)
        expect(deductions()).toEqual([["2026-12", 6], ["2027-01", 2]])
        await change(12)
        expect(deductions()).toEqual([["2026-12", 6], ["2027-01", 6]])
        expect(totals()).toEqual([["2026-12", 6], ["2027-01", 6]])
        // Fewer than it took can't be given back to it.
        await expect(change(5)).rejects.toThrow("MONTH_CLOSED")
        expect(deductions()).toEqual([["2026-12", 6], ["2027-01", 6]])
    })

    it("takes more days out of the next open month once all its months are approved", async () => {
        deducted(2026, 12, 6); deducted(2027, 1, 3)
        run(2026, 12, "PAID"); run(2027, 1, "APPROVED")
        await change(10)
        expect(deductions()).toEqual([["2026-12", 6], ["2027-01", 3], ["2027-02", 1]])
        await change(11)
        expect(deductions()).toEqual([["2026-12", 6], ["2027-01", 3], ["2027-02", 2]])
    })

    it("leaves a month's part undone by hand undone", async () => {
        deducted(2026, 12, 6, { status: "REVERSED" }); deducted(2027, 1, 3)
        await change(8)
        expect(deductions()).toEqual([["2027-01", 2]])
        tables.salaryAdjustment.forEach(a => { a.status = "ROLLED_BACK" })
        await change(9)
        expect(deductions()).toEqual([])
    })

    it("refuses a number of days that isn't one", async () => {
        deducted(2026, 12, 6)
        await expect(change(-1)).rejects.toThrow("INVALID_ADJUSTMENT_AMOUNT")
        await expect(change(Number.NaN)).rejects.toThrow("INVALID_ADJUSTMENT_AMOUNT")
    })
})

describe("which days a month's deduction is for", () => {
    const spans = async () => {
        const { leaveSpans } = await service()
        const of = await leaveSpans(db, ["r1"])
        return (year: number, month: number) => of("r1", year, month)
    }

    it("is that month's part of the leave", async () => {
        deducted(2026, 12, 6); deducted(2027, 1, 3)
        const of = await spans()
        expect(of(2026, 12)).toEqual({ from: "2026-12-25", to: "2026-12-31" })
        expect(of(2027, 1)).toEqual({ from: "2027-01-01", to: "2027-01-04" })
        expect(of(2027, 2)).toBeNull()
    })

    it("is all of it for one deducted whole, in its month, before it or after it", async () => {
        for (const [year, month] of [[2026, 12], [2026, 11], [2027, 2]]) {
            tables.salaryAdjustment = []
            deducted(year, month, 9)
            expect((await spans())(year, month)).toEqual({ from: "2026-12-25", to: "2027-01-04" })
        }
    })

    it("is all of it for days added after its months were approved (Codex review on PR 590)", async () => {
        deducted(2026, 12, 6); deducted(2027, 1, 3); deducted(2027, 2, 1)
        const of = await spans()
        expect(of(2027, 1)).toEqual({ from: "2027-01-01", to: "2027-01-04" })
        expect(of(2027, 2)).toEqual({ from: "2026-12-25", to: "2027-01-04" })
        run(2026, 12, "PAID"); run(2027, 1, "APPROVED")
        // So a settlement in January takes it.
        const later = await (await service()).leaveDeductedLater(db, "e1", 2027, 1, "2027-01-31")
        expect(later.map(l => l.days)).toEqual([1])
    })

    it("asks nothing where there's none, and has none for a request that's gone", async () => {
        const { leaveSpans, leaveRefs } = await service()
        expect(leaveRefs([{ source: "MANUAL", sourceId: "x" }, { source: "DAY_OFF", sourceId: null }, { source: "DAY_OFF", sourceId: "r1" }, { source: "DAY_OFF", sourceId: "r1" }])).toEqual(["r1"])
        expect((await leaveSpans({} as never, []))("r1", 2026, 12)).toBeNull()
        expect((await leaveSpans(db, ["gone"]))("gone", 2026, 12)).toBeNull()
    })

    it("comes with the Salary tab's list, whose reasons never say the request's id", async () => {
        deducted(2026, 12, 6, { reason: "Day off deduction for request #0f1e2d" })
        tables.salaryAdjustment.push({ ...tables.salaryAdjustment[0], id: "m1", source: "MANUAL", sourceId: null, reason: "Broken laptop" })
        const { SalaryService } = await import("./services/salary.service")
        const list = await SalaryService.getAdjustments("e1")
        expect(list.map(a => [a.reason, a.leave])).toEqual([["Day off deduction", { from: "2026-12-25", to: "2027-01-04" }], ["Broken laptop", null]])
    })
})

describe("a final settlement, of leave deducted after the leaving month", () => {
    const taken = async (lastDay: string) => (await (await service()).leaveDeductedLater(db, "e1", 2026, 12, lastDay)).map(({ days, leave }) => ({ days, leave }))

    beforeEach(() => {
        // Payroll closes on the 25th: from the 26th on, the days are January's.
        tables.company[0].payrollCloseDay = 25
        deducted(2027, 1, 9)
    })

    it("takes the days up to the last working day", async () => {
        // The 26th to the 28th, of nine.
        expect(await taken("2026-12-28")).toEqual([{ days: 3, leave: { from: "2026-12-25", to: "2026-12-28" } }])
        expect(await taken("2026-12-31")).toEqual([{ days: 6, leave: { from: "2026-12-25", to: "2026-12-31" } }])
    })

    it("takes none of leave after it, nor what a payslip paid already took", async () => {
        expect(await taken("2026-12-20")).toEqual([])
        tables.payslip = [{ userId: "e1", excluded: false, payrollRun: { status: "PAID", year: 2027, month: 1 } }]
        expect(await taken("2026-12-28")).toEqual([])
    })
})

describe("once the settlement took it (Codex review on PR 590)", () => {
    const end = async (lastDay: string) => (await service()).moveLeaveDeductedLater(db, "c1", "e1", 2026, 12, lastDay)

    beforeEach(() => {
        tables.company[0].payrollCloseDay = 25
        deducted(2027, 1, 9)
    })

    it("is the leaving month's, so someone taken back on doesn't have it deducted again", async () => {
        await end("2026-12-28")
        expect(deductions()).toEqual([["2026-12", 3], ["2027-01", 6]])
        expect(totals()).toEqual([["2026-12", 3], ["2027-01", 6]])
        expect(locks).toContain("attendance-month:c1:2027-01")
    })

    it("moves whole when all of it was up to the last working day, as the one row it is", async () => {
        await end("2027-01-04")
        expect(deductions()).toEqual([["2026-12", 9]])
        expect(totals()).toEqual([["2026-12", 9], ["2027-01", 0]])
        expect(tables.salaryAdjustment).toHaveLength(1)
    })

    it("stays the leaving month's when the days are changed afterwards", async () => {
        await end("2026-12-28")
        tables.finalSettlement = [{ userId: "e1", companyId: "c1", lastWorkingDay: new Date("2026-12-28T21:59:59.999Z"), createdAt: new Date() }]
        const change = async (days: number) => (await service()).changeLeaveDeduction(db, CROSSING, days)
        await change(10)
        expect(deductions()).toEqual([["2026-12", 3], ["2027-01", 7]])
        expect(totals()).toEqual([["2026-12", 3], ["2027-01", 7]])
        await change(3)
        expect(totals()).toEqual([["2026-12", 3], ["2027-01", 0]])
        await expect(change(2)).rejects.toThrow("MONTH_CLOSED")
    })

    it("days added once it took all of them are the month after's", async () => {
        await end("2027-01-04")
        tables.finalSettlement = [{ userId: "e1", companyId: "c1", lastWorkingDay: new Date("2026-12-31T21:59:59.999Z"), createdAt: new Date() }]
        await (await service()).changeLeaveDeduction(db, leaveOf("2026-12-25", "2026-12-31"), 10)
        expect(deductions()).toEqual([["2026-12", 9], ["2027-01", 1]])
        expect(totals()).toEqual([["2026-12", 9], ["2027-01", 1]])
    })

    it("leave begun after someone's taken back on that month is shared as any other", async () => {
        tables.salaryAdjustment = []; tables.salaryRecord = []
        tables.finalSettlement = [{ userId: "e1", companyId: "c1", lastWorkingDay: new Date("2026-12-10T21:59:59.999Z"), createdAt: new Date(0) }]
        const leave = leaveOf("2026-12-19", "2026-12-22")
        await (await service()).deductLeave(db, leave, 4)
        await (await service()).changeLeaveDeduction(db, leave, 2)
        expect(deductions()).toEqual([["2026-12", 2]])
    })

    it("and leaving again takes only the days since", async () => {
        await end("2026-12-28")
        tables.finalSettlement = [{ userId: "e1", companyId: "c1", lastWorkingDay: new Date("2026-12-28T21:59:59.999Z"), createdAt: new Date() }]
        // The 29th and the 30th, of the six days left.
        expect((await (await service()).leaveDeductedLater(db, "e1", 2026, 12, "2026-12-30")).map(({ days, leave }) => ({ days, leave })))
            .toEqual([{ days: 2, leave: { from: "2026-12-29", to: "2026-12-30" } }])
    })

    it("and nothing moves of leave after it", async () => {
        await end("2026-12-20")
        expect(deductions()).toEqual([["2027-01", 9]])
    })
})

describe("a month's record made before the month comes", () => {
    const record = (year: number, month: number, createdAt: string) => (tables.salaryRecord ??= []).push({ id: `s${++ids}`, userId: "e1", year, month, totalDays: 30, deductions: 0, bonusDays: 0, createdAt: new Date(createdAt) })
    const months = async () => {
        const { SalaryService } = await import("./services/salary.service")
        await SalaryService.ensureRecordsThrough("e1")
        return totals().map(([month]) => month)
    }

    it("doesn't stand for the months before it in the history", async () => {
        record(2026, 10, "2026-10-01T02:00:00Z"); record(2027, 1, "2026-12-20T09:00:00Z")
        expect(await months()).toEqual(["2026-10", "2026-11", "2026-12", "2027-01"])
    })

    it("nor for this month, when it's the only one", async () => {
        record(2027, 1, "2026-12-20T09:00:00Z")
        expect(await months()).toEqual(["2026-12", "2027-01"])
    })

    it("nor once it has come", async () => {
        record(2026, 11, "2026-11-01T02:00:00Z"); record(2027, 1, "2026-12-20T09:00:00Z")
        vi.setSystemTime(new Date("2027-01-10T10:00:00Z"))
        expect(await months()).toEqual(["2026-11", "2026-12", "2027-01"])
    })

    it("and nothing else changes: the walk still starts from the latest", async () => {
        record(2026, 8, "2026-08-01T02:00:00Z"); record(2026, 10, "2026-10-01T02:00:00Z")
        expect(await months()).toEqual(["2026-08", "2026-10", "2026-11", "2026-12"])
    })
})

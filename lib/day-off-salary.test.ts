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
    if (key === "NOT") return !matches(row, want as Row)
    if (key === "OR") return (want as Row[]).some(w => matches(row, w))
    if (key.includes("_") && want && typeof want === "object" && !(key in row)) return matches(row, want)
    const has = row[key]
    if (want && typeof want === "object" && !(want instanceof Date)) {
        if ("in" in want) return want.in.includes(has)
        if ("some" in want) return (has ?? []).some((h: Row) => matches(h, want.some))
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
    (tables.salaryAdjustment ??= []).push({ id: `a${++ids}`, userId: "e1", source: "DAY_OFF", sourceId: "r1", type: "DEDUCTION", unit: "DAYS", reason: "Day off deduction", status: "ACTIVE", year, month, amount, createdAt: new Date(ids), ...more })
    if (!more.status) (tables.salaryRecord ??= []).push({ id: `s${++ids}`, userId: "e1", year, month, totalDays: 31, deductions: amount, bonusDays: 0, createdAt: new Date() })
}

const service = () => import("./services/day-off-salary")

beforeEach(() => {
    for (const name of Object.keys(tables)) delete tables[name]
    tables.company = [{ ...COMPANY }]
    tables.user = [{ id: "e1", companyId: "c1", salary: 3000, firstName: "Made", lastName: "Up", status: "ACTIVE", role: "EMPLOYEE" }]
    tables.employmentEvent = [{ id: "hired", userId: "e1", type: "HIRED", effectiveFrom: new Date(0), createdAt: new Date(0) }]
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

    it("hands back what each month took, and by which deductions, for the audit log (LATER_CHANGES_PLAN.md §7.66, PR 5)", async () => {
        const taken = await (await service()).deductLeave(db, CROSSING, 9)
        expect(taken).toEqual({ salaryDays: { "2026-12": 6, "2027-01": 3 }, links: tables.salaryAdjustment.map(a => ({ type: "SALARY_ADJUSTMENT", id: a.id })) })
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

    it("hands back each month's days before and after, and only those that changed", async () => {
        deducted(2026, 12, 9)
        const [first] = tables.salaryAdjustment
        const moved = await change(9)
        expect(moved.salaryDays).toEqual({ "2026-12": { from: 9, to: 6 }, "2027-01": { from: 0, to: 3 } })
        expect(new Set(moved.links.map(l => l.id))).toEqual(new Set(tables.salaryAdjustment.map(a => a.id)))
        expect(moved.links.some(l => l.id === first.id)).toBe(true)
        expect(await change(9)).toEqual({ salaryDays: {}, links: [] })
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
        const later = await (await service()).leaveDeductedLater(db, "e1", 2027, 1, after("2027-01-31"))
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

/** The end of a last working day in Cairo, two hours ahead of UTC in winter: the first instant they're no longer employed. */
const after = (lastDay: string) => new Date(`${lastDay}T22:00:00Z`)
const event = (type: string, effectiveFrom: Date, createdAt = new Date()) => tables.employmentEvent.push({ id: `ev${++ids}`, userId: "e1", type, effectiveFrom, createdAt })
/** Ends the contract as a settlement does: the event, and its statement. */
const end = (lastDay: string, createdAt = new Date()) => {
    event("CONTRACT_ENDED", after(lastDay), createdAt)
    ;(tables.finalSettlement ??= []).push({ id: `f${++ids}`, userId: "e1", companyId: "c1", lastWorkingDay: new Date(after(lastDay).getTime() - 1), createdAt })
}
const back = (day: string) => event("REINSTATED", new Date(`${day}T08:00:00Z`))
const settled = async (lastDay: string) => {
    const { SettlementService } = await import("./services/settlement.service")
    const [year, month] = lastDay.split("-").map(Number)
    return (await (SettlementService as any).adjustmentsFor("e1", year, month, after(lastDay), db)).map((a: Row) => ({ days: a.days, leave: a.leave, ...("payslipDays" in a ? { payslipDays: a.payslipDays } : {}) }))
}
/** What a month's payslip takes for leave: its line, in days of 100.00. */
const onPayslip = async (year: number, month: number) => {
    const days = new Date(year, month, 0).getDate()
    tables.salaryChange = [{ id: "rate", userId: "e1", monthlyAmount: days * 100, effectiveFrom: new Date(0), createdAt: new Date(0) }]
    const { PayrollRunService } = await import("./services/payroll-run.service")
    const { register } = await (PayrollRunService as any).compute("c1", year, month, db, false, [], new Map(), new Map(), new Map())
    return register.entries.flatMap((e: Row) => e.lines).filter((l: Row) => l.source === "DAY_OFF").map((l: Row) => ({ days: l.amountMinor / 10_000, leave: l.leave }))
}

describe("a contract that ends during leave (LATER_CHANGES_PLAN.md §7.70)", () => {
    // 20 to 31 December: eleven work days, the 25th a Friday.
    const LEAVE = leaveOf("2026-12-20", "2026-12-31")
    beforeEach(() => { tables.dayOffRequest = [LEAVE]; deducted(2026, 12, 11) })

    it("settles only the leave up to the last working day", async () => {
        expect(await settled("2026-12-22")).toEqual([{ days: 3, leave: { from: "2026-12-20", to: "2026-12-22" }, payslipDays: 11 }])
        // Gone on to its end, or past it: all of it.
        expect(await settled("2026-12-31")).toEqual([{ days: 11, leave: { from: "2026-12-20", to: "2026-12-31" } }])
        // Before it: none.
        expect((await settled("2026-12-19")).map((a: Row) => a.days)).toEqual([0])
    })

    it("and so does the month's payslip, whichever way the contract ended", async () => {
        expect(await onPayslip(2026, 12)).toEqual([{ days: 11, leave: { from: "2026-12-20", to: "2026-12-31" } }])
        end("2026-12-22")
        expect(await onPayslip(2026, 12)).toEqual([{ days: 3, leave: { from: "2026-12-20", to: "2026-12-22" } }])
        // By their status alone, with no settlement, in the middle of the 24th, a day they're paid for.
        tables.finalSettlement = []; tables.employmentEvent.pop()
        event("CONTRACT_ENDED", new Date("2026-12-24T09:00:00Z"))
        expect(await onPayslip(2026, 12)).toEqual([{ days: 5, leave: { from: "2026-12-20", to: "2026-12-24" } }])
    })

    it("takes the leave again from the day they're taken back on, and none of the days between", async () => {
        end("2026-12-22"); back("2026-12-29")
        // The 20th to the 22nd, and the 29th to the 31st.
        expect(await onPayslip(2026, 12)).toEqual([{ days: 6, leave: { from: "2026-12-20", to: "2026-12-31" } }])
    })

    it("has all of it once the end is undone the same day", async () => {
        event("CONTRACT_ENDED", new Date("2026-12-22T07:00:00Z")); back("2026-12-22")
        expect(await onPayslip(2026, 12)).toEqual([{ days: 11, leave: { from: "2026-12-20", to: "2026-12-31" } }])
    })

    it("changes nothing that was approved, so nothing has to be put back", async () => {
        end("2026-12-22")
        await settled("2026-12-22"); await onPayslip(2026, 12)
        expect(deductions()).toEqual([["2026-12", 11]])
        expect(totals()).toEqual([["2026-12", 11]])
    })
})

describe("a contract that ends during leave over two months", () => {
    beforeEach(() => { deducted(2026, 12, 6); deducted(2027, 1, 3) })

    it("takes December's days worked, and none of January's from someone who's gone", async () => {
        expect(await settled("2026-12-28")).toEqual([{ days: 3, leave: { from: "2026-12-25", to: "2026-12-28" }, payslipDays: 6 }])
        end("2026-12-28")
        expect(await onPayslip(2027, 1)).toEqual([])
    })

    it("takes January's only from the day they're back", async () => {
        end("2026-12-28"); back("2027-01-03")
        expect(await onPayslip(2027, 1)).toEqual([{ days: 2, leave: { from: "2027-01-03", to: "2027-01-04" } }])
        tables.employmentEvent.pop(); back("2027-01-10")
        expect(await onPayslip(2027, 1)).toEqual([])
    })
})

describe("a final settlement, of leave deducted after the leaving month", () => {
    beforeEach(() => {
        // Payroll closes on the 25th: from the 26th on, the days are January's.
        tables.company[0].payrollCloseDay = 25
        deducted(2027, 1, 9)
    })

    it("takes the days up to the last working day", async () => {
        // The 26th to the 28th, of nine.
        expect(await settled("2026-12-28")).toEqual([{ days: 3, leave: { from: "2026-12-25", to: "2026-12-28" } }])
        expect(await settled("2026-12-31")).toEqual([{ days: 6, leave: { from: "2026-12-25", to: "2026-12-31" } }])
    })

    it("takes none of leave after it, nor what a payslip paid already took", async () => {
        expect(await settled("2026-12-20")).toEqual([])
        tables.payslip = [{ userId: "e1", excluded: false, payrollRun: { status: "PAID", year: 2027, month: 1 } }]
        expect(await settled("2026-12-28")).toEqual([])
    })

    it("leaves January only the days since, for someone taken back on", async () => {
        end("2026-12-28"); back("2026-12-30")
        // The 30th to the 4th, less Friday: not the three it took, nor the 29th.
        expect(await onPayslip(2027, 1)).toEqual([{ days: 5, leave: { from: "2026-12-30", to: "2027-01-04" } }])
        // Leaving again in December takes only the two since.
        expect(await settled("2026-12-31")).toEqual([{ days: 2, leave: { from: "2026-12-30", to: "2026-12-31" } }])
    })

    it("settles none of the leave after an end dated back before they were taken back on (Codex review on PR 592)", async () => {
        event("CONTRACT_ENDED", after("2026-12-27")); back("2026-12-29")
        // The 26th and the 27th only, though they're employed again from the 29th.
        expect(await settled("2026-12-27")).toEqual([{ days: 2, leave: { from: "2026-12-25", to: "2026-12-27" } }])
        expect(await settled("2026-12-28")).toEqual([{ days: 2, leave: { from: "2026-12-25", to: "2026-12-27" } }])
    })

    it("took nothing of leave approved after it, which January takes", async () => {
        end("2026-12-28", new Date(0)); back("2026-12-29")
        expect((await onPayslip(2027, 1)).map((l: Row) => l.days)).toEqual([9])
    })

    it("and what each takes adds up to the leave, however it's divided", async () => {
        for (const amount of [0.5, 1, 2.5, 5, 9, 3.33, 13]) for (const last of ["2026-12-26", "2026-12-28", "2026-12-31", "2027-01-02"]) {
            tables.salaryAdjustment[0].amount = amount
            tables.finalSettlement = []; tables.employmentEvent = tables.employmentEvent.slice(0, 1)
            const reader = await (await service()).leaveTaken(db, ["r1"])
            const row = { sourceId: "r1", year: 2027, month: 1, amount }
            const took = reader(row, after(last)).days
            end(last); event("REINSTATED", after(last))
            const rest = (await (await service()).leaveTaken(db, ["r1"]))(row).days
            // In December it's a month before January, whose payslip takes the rest; in January it's January's own.
            expect(Math.round((last < "2027" ? took + rest : rest) * 100) / 100).toBe(amount)
        }
    })
})

describe("changing the days of leave a final settlement took", () => {
    const change = async (days: number) => (await service()).changeLeaveDeduction(db, CROSSING, days)

    it("is refused, as its statement has them", async () => {
        deducted(2026, 12, 6); deducted(2027, 1, 3)
        end("2026-12-28")
        await expect(change(8)).rejects.toThrow("LEAVE_SETTLED")
        expect(deductions()).toEqual([["2026-12", 6], ["2027-01", 3]])
    })

    it("isn't for leave after the last working day, or approved since", async () => {
        deducted(2026, 12, 6); deducted(2027, 1, 3)
        end("2026-12-20")
        await change(6)
        expect(deductions()).toEqual([["2026-12", 4], ["2027-01", 2]])
        tables.finalSettlement = []; end("2026-12-28", new Date(0))
        await change(9)
        expect(deductions()).toEqual([["2026-12", 6], ["2027-01", 3]])
    })
})

describe("the dates someone's employed on", () => {
    it("are the company's own, however far east it is (Codex review on PR 592)", async () => {
        const { employedDateReader } = await import("./employment")
        const at = (type: string, iso: string) => ({ type: type as "HIRED", effectiveFrom: new Date(iso), createdAt: new Date(iso) })
        // Auckland is thirteen hours ahead: hired as the 10th begins, and gone as the 23rd does.
        const auckland = employedDateReader([at("HIRED", "2026-12-09T11:00:00Z"), at("CONTRACT_ENDED", "2026-12-22T11:00:00Z")], "Pacific/Auckland")
        expect(["2026-12-09", "2026-12-10", "2026-12-22", "2026-12-23"].map(auckland)).toEqual([false, true, true, false])
        const honolulu = employedDateReader([at("HIRED", "2026-12-10T10:00:00Z"), at("CONTRACT_ENDED", "2026-12-23T10:00:00Z")], "Pacific/Honolulu")
        expect(["2026-12-09", "2026-12-10", "2026-12-22", "2026-12-23"].map(honolulu)).toEqual([false, true, true, false])
    })
})

describe("a payslip already approved", () => {
    it("says the days it took, whatever happened to the contract since", async () => {
        deducted(2026, 12, 6)
        const approvedAt = new Date("2026-12-20T09:00:00Z")
        end("2026-12-28")
        const row = { sourceId: "r1", year: 2026, month: 12, amount: 0 }
        expect((await (await service()).leaveTaken(db, ["r1"], approvedAt))(row).leave).toEqual({ from: "2026-12-25", to: "2027-01-04" })
        expect((await (await service()).leaveTaken(db, ["r1"]))(row).leave).toEqual({ from: "2026-12-25", to: "2026-12-28" })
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

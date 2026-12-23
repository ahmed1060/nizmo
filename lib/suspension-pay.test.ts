import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"

/**
 * Whether the days someone was suspended come out of their pay, asked as the
 * suspension is lifted (LATER_CHANGES_PLAN.md §7.69). The services run as
 * they are, against a database held in memory.
 *
 * The suspension here begins on 22 December 2026 at 16:30 in Cairo, so its
 * first whole day is the 23rd. 25 December is a Friday, which leave doesn't
 * count.
 */

type Row = Record<string, any>
const tables: Record<string, Row[]> = {}
const locks: string[] = []
/** What somebody else commits while a lock is waited for. */
let meanwhile: (() => void) | null = null

const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, want]) => {
    if (want === undefined) return true
    if (key === "OR") return (want as Row[]).some(w => matches(row, w))
    if (key === "AND") return [want].flat().every((w: Row) => matches(row, w))
    if (key === "NOT") return !matches(row, want as Row)
    if (key.includes("_") && want && typeof want === "object" && !(key in row)) return matches(row, want)
    const has = row[key]
    // By what they hold: with the clock held, one Date isn't an instance of the other.
    if (typeof want?.getTime === "function") return has?.getTime() === want.getTime()
    if (want && typeof want === "object") {
        if ("in" in want) return want.in.includes(has)
        if ("not" in want) return has !== want.not
        if ("gt" in want) return has > want.gt
        if ("gte" in want) return has >= want.gte && (!("lt" in want) || has < want.lt)
        return !!has && matches(has, want)
    }
    return has === want
})
const sorted = (rows: Row[], orderBy: Row | Row[] = []) => [...rows].sort((a, b) => {
    for (const rule of [orderBy].flat()) {
        const [[key, way]] = Object.entries(rule)
        const [x, y] = [a[key], b[key]].map(v => (v instanceof Date ? v.getTime() : v))
        if (x !== y) return (x < y ? -1 : 1) * (way === "desc" ? -1 : 1)
    }
    return 0
})
let ids = 0
const model = (name: string) => {
    const rows = () => (tables[name] ??= [])
    const all = async ({ where, orderBy }: Row = {}) => sorted(rows().filter(r => matches(r, where)), orderBy).map(r => ({ ...r }))
    const first = async (args: Row) => (await all(args))[0] ?? null
    return {
        findMany: all, findFirst: first, findUnique: first,
        create: async ({ data }: Row) => { const row = { id: `${name}-${++ids}`, createdAt: new Date(), ...data }; rows().push(row); return { ...row } },
        updateMany: async ({ where, data }: Row) => { const its = rows().filter(r => matches(r, where)); its.forEach(r => Object.assign(r, data)); return { count: its.length } },
        update: async ({ where, data }: Row) => { const row = rows().find(r => matches(r, where))!; Object.assign(row, data); return { ...row } },
        count: async ({ where }: Row = {}) => rows().filter(r => matches(r, where)).length,
    }
}
const db: any = new Proxy({}, {
    get(_t, prop: string) {
        if (prop === "$queryRaw") return async (_sql: unknown, key: string) => { locks.push(key); meanwhile?.(); meanwhile = null; return [] }
        if (prop === "$transaction") return async (run: any) => run(db)
        if (prop === "then") return undefined
        return model(prop)
    },
})
vi.mock("@/lib/prisma", () => ({ prisma: db }))
vi.mock("@/lib/security", () => ({ personTarget: async () => ({ id: "e1", companyId: "c1", role: "EMPLOYEE", teamLeaderId: null }) }))
const logged: Row[] = []
/** What each entry kept as changed (lib/audit-changes.ts). */
const changes: Row[] = []
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async (action: string, _type: string, _id: string, entry: Row) => { logged.push({ action, ...entry.details }); changes.push([entry.before, entry.after]) } } }))

const cairo = (text: string) => new Date(`${text}+02:00`)
const BEGAN = cairo("2026-12-22T16:30:00")
const at = (text: string) => vi.setSystemTime(cairo(text))
const events = () => sorted(tables.employmentEvent, [{ effectiveFrom: "asc" }, { createdAt: "asc" }]) as any[]
const approve = (year: number, month: number, status = "APPROVED") => (tables.payrollRun ??= []).push({ id: `run${++ids}`, companyId: "c1", year, month, status, periodStart: null, periodEnd: null })
const owner = { user: { id: "sa1", role: "SUPER_ADMIN", companyId: null } } as any

beforeEach(() => {
    for (const name of Object.keys(tables)) delete tables[name]
    tables.company = [{ id: "c1", timezone: "Africa/Cairo", package: null }]
    tables.user = [{ id: "e1", companyId: "c1", role: "EMPLOYEE", status: "SUSPENDED", company: { timezone: "Africa/Cairo" } }]
    tables.employmentEvent = [
        { id: "ev1", userId: "e1", type: "HIRED", effectiveFrom: new Date("2020-01-01T00:00:00Z"), createdAt: new Date(1), deductSuspension: null, reason: null },
        { id: "ev2", userId: "e1", type: "SUSPENDED", effectiveFrom: BEGAN, createdAt: BEGAN, deductSuspension: null, reason: null },
    ]
    logged.length = 0
    changes.length = 0
    locks.length = 0
    meanwhile = null
    ids = 0
    vi.useFakeTimers({ toFake: ["Date"], now: cairo("2026-12-28T10:00:00") })
})
afterEach(() => { vi.useRealTimers() })

const lift = async (answer: { deduct: boolean; days: number } | null) => {
    const { EmploymentService } = await import("./services/employment.service")
    return EmploymentService.liftSuspension({ userId: "e1", answer, createdById: "a1" }, db)
}
const asks = async (run: Promise<unknown>) => run.then(() => null, (e: any) => (e.message === "SUSPENSION_PAY_UNANSWERED" ? e.suspension : Promise.reject(e)))
const month = async (year: number, m: number) => {
    const { timelineForMonth, deductedDays, undecidedDays, payableWindows } = await import("./employment")
    const timeline = timelineForMonth(events(), year, m, "Africa/Cairo")
    return { deducted: deductedDays(timeline), undecided: undecidedDays(timeline), paid: payableWindows(timeline) }
}

describe("what lifting a suspension asks", () => {
    it("asks about its whole days, as payroll counts them, and lifts nothing until it's answered", async () => {
        expect(await asks(lift(null))).toEqual({ from: "2026-12-22", days: 5, paidDays: 0, decidedDays: 0 })
        expect(events()).toHaveLength(2)
    })

    it("asks nothing where no whole day passed, and records it as before", async () => {
        at("2026-12-23T09:00:00")
        expect(await lift(null)).toBeNull()
        expect(events().at(-1)).toMatchObject({ type: "UNSUSPENDED", deductSuspension: null, createdById: "a1" })
    })

    it("asks nothing where the company's package has no Payroll", async () => {
        tables.company[0].package = { hasCompanyManagement: true, hasHR: false, hasAttendanceTerminals: false, hasAttendanceMobile: false, hasClientPortal: false }
        expect(await lift(null)).toBeNull()
        expect(events().at(-1)).toMatchObject({ type: "UNSUSPENDED", deductSuspension: null })
    })

    it("asks again where the answer was for another number of days", async () => {
        at("2026-12-29T00:30:00")
        expect(await asks(lift({ deduct: true, days: 5 }))).toEqual({ from: "2026-12-22", days: 6, paidDays: 0, decidedDays: 0 })
        expect(events()).toHaveLength(2)
    })

    it("holds the months it touches, as approving their payroll does", async () => {
        at("2027-02-02T10:00:00")
        await lift({ deduct: false, days: 9 + 31 + 1 })
        expect(locks).toEqual(["attendance-month:c1:2026-12", "attendance-month:c1:2027-01", "attendance-month:c1:2027-02"])
    })
})

describe("the answer", () => {
    it("deducted, takes those days out of the month's pay and leaves nothing undecided", async () => {
        expect(await lift({ deduct: true, days: 5 })).toEqual({ deduct: true, days: 5 })
        expect(await month(2026, 12)).toEqual({ deducted: 5, undecided: 0, paid: [{ fromDay: 1, toDay: 22 }, { fromDay: 28, toDay: 31 }] })
    })

    it("paid, pays the month in full and leaves nothing undecided", async () => {
        await lift({ deduct: false, days: 5 })
        expect(await month(2026, 12)).toEqual({ deducted: 0, undecided: 0, paid: [{ fromDay: 1, toDay: 31 }] })
    })

    it("deducted, never changes a month whose payroll is approved: its days stay paid", async () => {
        approve(2026, 12)
        at("2027-01-05T10:00:00")
        expect(await asks(lift(null))).toEqual({ from: "2026-12-22", days: 4, paidDays: 9, decidedDays: 0 })
        await lift({ deduct: true, days: 4 })
        expect(await month(2026, 12)).toEqual({ deducted: 0, undecided: 0, paid: [{ fromDay: 1, toDay: 31 }] })
        expect(await month(2027, 1)).toEqual({ deducted: 4, undecided: 0, paid: [{ fromDay: 5, toDay: 31 }] })
        const { impliedStatusAt } = await import("./employment")
        expect(impliedStatusAt(events(), cairo("2027-01-05T10:00:01"))).toBe("ACTIVE")
        expect(impliedStatusAt(events(), cairo("2027-01-03T10:00:00"))).toBe("SUSPENDED")
    })

    it("asks nothing where every day of it is in an approved month", async () => {
        approve(2026, 12, "PAID")
        at("2027-01-01T09:00:00")
        expect(await lift(null)).toBeNull()
    })

    it("counts only the suspension being lifted, not one answered before in the same month", async () => {
        tables.employmentEvent.splice(1, 0,
            { id: "x1", userId: "e1", type: "SUSPENDED", effectiveFrom: cairo("2026-12-02T00:00:00"), createdAt: new Date(2), deductSuspension: null },
            { id: "x2", userId: "e1", type: "UNSUSPENDED", effectiveFrom: cairo("2026-12-05T00:00:00"), createdAt: new Date(3), deductSuspension: true })
        expect(await asks(lift(null))).toEqual({ from: "2026-12-22", days: 5, paidDays: 0, decidedDays: 0 })
    })
})

describe("the status route's service", () => {
    it("lifts it with the answer, and keeps both in the audit log", async () => {
        const { UserService } = await import("./services/user.service")
        await expect(UserService.updateStatus("e1", "ACTIVE", owner)).rejects.toThrow("SUSPENSION_PAY_UNANSWERED")
        expect(tables.user[0].status).toBe("SUSPENDED")
        await UserService.updateStatus("e1", "ACTIVE", owner, { deduct: true, days: 5 })
        expect(tables.user[0].status).toBe("ACTIVE")
        expect(events().filter(e => e.type === "UNSUSPENDED")).toHaveLength(1)
        expect(events().at(-1)).toMatchObject({ type: "UNSUSPENDED", deductSuspension: true })
        expect(logged).toEqual([{ action: "UPDATE_USER_STATUS", status: { old: "SUSPENDED", new: "ACTIVE" }, deductSuspension: true, suspendedDays: 5 }])
    })

    it("suspends without asking anything", async () => {
        tables.user[0].status = "ACTIVE"
        tables.employmentEvent.pop()
        const { UserService } = await import("./services/user.service")
        await UserService.updateStatus("e1", "SUSPENDED", owner)
        expect(events().at(-1)).toMatchObject({ type: "SUSPENDED", deductSuspension: null })
    })
})

describe("a month decided on the Payroll page, the suspension still on", () => {
    const decide = async (year: number, m: number, deduct: boolean, days: number, userId = "e1") => {
        const { EmploymentService } = await import("./services/employment.service")
        return EmploymentService.decideMonth({ companyId: "c1", userId, year, month: m, answer: { deduct, days } }, owner)
    }
    const status = async (text: string) => (await import("./employment")).impliedStatusAt(events(), cairo(text))

    it("takes that month's days out of pay, and leaves them suspended", async () => {
        at("2026-12-23T16:00:00")
        expect(await month(2026, 12)).toMatchObject({ deducted: 0, undecided: 9 })
        expect(await decide(2026, 12, true, 9)).toEqual({ days: 9, deduct: true })
        expect(await month(2026, 12)).toEqual({ deducted: 9, undecided: 0, paid: [{ fromDay: 1, toDay: 22 }] })
        expect(tables.user[0].status).toBe("SUSPENDED")
        expect(await status("2026-12-30T00:00:00")).toBe("SUSPENDED")
        expect(logged).toEqual([{ action: "DECIDE_SUSPENDED_DAYS", companyId: "c1", month: 12, year: 2026, deductSuspension: true, suspendedDays: 9 }])
        expect(locks).toEqual(["attendance-month:c1:2026-12"])
    })

    it("keeps how its days stood before in the audit log, decided or not (LATER_CHANGES_PLAN.md §7.66, PR 5)", async () => {
        await decide(2026, 12, true, 9)
        await decide(2026, 12, false, 9)
        expect(changes).toEqual([
            [{ daysDeducted: 0, daysUndecided: 9 }, { daysDeducted: 9, daysUndecided: 0 }],
            [{ daysDeducted: 9, daysPaid: 0 }, { daysDeducted: 0, daysPaid: 9 }],
        ])
    })

    it("is for that month only: the next is undecided until it's decided on its own", async () => {
        await decide(2026, 12, true, 9)
        expect(await month(2027, 1)).toMatchObject({ deducted: 0, undecided: 31 })
        at("2027-01-04T10:00:00")
        await decide(2027, 1, false, 31)
        expect(await month(2027, 1)).toMatchObject({ deducted: 0, undecided: 0 })
        expect(await month(2026, 12)).toMatchObject({ deducted: 9 })
        expect(await month(2027, 2)).toMatchObject({ undecided: 28 })
    })

    it("is changed while the month is a draft, and never once it's approved or paid", async () => {
        await decide(2026, 12, true, 9)
        await decide(2026, 12, false, 9)
        expect(events()).toHaveLength(3)
        expect(await month(2026, 12)).toMatchObject({ deducted: 0, undecided: 0 })
        for (const done of ["APPROVED", "PAID"]) {
            tables.payrollRun = []
            approve(2026, 12, done)
            await expect(decide(2026, 12, true, 9)).rejects.toThrow("PAYROLL_MONTH_LOCKED")
        }
        expect(await month(2026, 12)).toMatchObject({ deducted: 0 })
    })

    it("counts only the days it lasted, where it's lifted sooner, and lifting it asks nothing decided", async () => {
        await decide(2026, 12, true, 9)
        expect(await lift(null)).toBeNull()
        // The 23rd to the 27th: lifted on the 28th.
        expect(await month(2026, 12)).toMatchObject({ deducted: 5, undecided: 0 })
        expect(await status("2027-01-01T12:00:00")).toBe("ACTIVE")
    })

    it("lifted in a later month, is asked about that one's days alone, and keeps what was decided", async () => {
        await decide(2026, 12, true, 9)
        approve(2026, 12)
        at("2027-01-05T10:00:00")
        expect(await asks(lift(null))).toEqual({ from: "2026-12-22", days: 4, paidDays: 0, decidedDays: 9 })
        await lift({ deduct: false, days: 4 })
        expect(await month(2026, 12)).toMatchObject({ deducted: 9, undecided: 0 })
        expect(await month(2027, 1)).toMatchObject({ deducted: 0, undecided: 0 })
    })

    it("keeps each month as it was decided, where a later one is deducted as it's lifted", async () => {
        approve(2026, 12)
        at("2027-02-03T10:00:00")
        await decide(2027, 1, false, 31)
        await lift({ deduct: true, days: 2 })
        expect(await month(2026, 12)).toMatchObject({ deducted: 0, undecided: 0 })
        expect(await month(2027, 1)).toMatchObject({ deducted: 0, undecided: 0 })
        expect(await month(2027, 2)).toMatchObject({ deducted: 2, undecided: 0 })
    })

    it("decides one lifted before with no answer, and one a contract's end closed", async () => {
        const later = (type: string) => ({ id: type, userId: "e1", type, effectiveFrom: cairo("2026-12-26T00:00:00"), createdAt: new Date(9), deductSuspension: null, reason: null })
        for (const type of ["UNSUSPENDED", "CONTRACT_ENDED"]) {
            tables.employmentEvent = [...tables.employmentEvent.slice(0, 2), later(type)]
            expect(await month(2026, 12)).toMatchObject({ undecided: 3 })
            await decide(2026, 12, true, 3)
            expect(await month(2026, 12)).toMatchObject({ deducted: 3, undecided: 0 })
        }
    })

    it("decides those nobody did, leaving one answered as it was lifted", async () => {
        tables.employmentEvent.splice(1, 0,
            { id: "x1", userId: "e1", type: "SUSPENDED", effectiveFrom: cairo("2026-12-02T00:00:00"), createdAt: new Date(2), deductSuspension: null },
            { id: "x2", userId: "e1", type: "UNSUSPENDED", effectiveFrom: cairo("2026-12-05T00:00:00"), createdAt: new Date(3), deductSuspension: true })
        await decide(2026, 12, false, 9)
        expect(await month(2026, 12)).toMatchObject({ deducted: 3, undecided: 0 })
    })

    it("refuses another number of days, a month that hasn't begun, and somebody of another company", async () => {
        const refusal = (run: Promise<unknown>) => run.then(() => null, (e: any) => [e.message, e.days])
        expect(await refusal(decide(2026, 12, true, 5))).toEqual(["SUSPENDED_DAYS_CHANGED", 9])
        expect(await refusal(decide(2026, 11, true, 5))).toEqual(["SUSPENDED_DAYS_CHANGED", 0])
        await expect(decide(2027, 1, true, 31)).rejects.toThrow("MONTH_NOT_BEGUN")
        await expect(decide(2026, 12, true, 9, "e2")).rejects.toThrow("USER_NOT_FOUND")
        expect(events()).toHaveLength(2)
    })

    it("never suspends anybody, even left behind by a contract's end dated before it", async () => {
        at("2027-01-04T10:00:00")
        await decide(2027, 1, true, 31)
        tables.employmentEvent.push(
            { id: "end", userId: "e1", type: "CONTRACT_ENDED", effectiveFrom: cairo("2026-12-29T00:00:00"), createdAt: new Date(), deductSuspension: null, reason: null },
            { id: "back", userId: "e1", type: "REINSTATED", effectiveFrom: cairo("2027-01-10T00:00:00"), createdAt: new Date(), deductSuspension: null, reason: null })
        expect(await status("2027-01-12T00:00:00")).toBe("ACTIVE")
        expect(await month(2027, 1)).toMatchObject({ deducted: 0, undecided: 0 })
        // Whoever reads who's suspended reads the answer that tells it apart.
        for (const file of ["attendance-engine", "attendance-check-in"]) {
            expect(readFileSync(`lib/services/${file}.service.ts`, "utf8")).toContain("effectiveFrom: true, deductSuspension: true")
        }
    })

    it("waits on the register until it's decided, and leaves a settled contract's days as settled", async () => {
        tables.company[0] = { ...tables.company[0], payrollDay: 1, paydayLastDay: false, paydayNextMonth: true, paydayMove: "BEFORE", payrollCloseDay: null, debtRecoveryPercent: 100, attendancePayrollFrom: null }
        Object.assign(tables.user[0], { firstName: "Nour", lastName: "One", salary: 3100 })
        tables.salaryChange = [{ id: "sc1", userId: "e1", monthlyAmount: 3100, effectiveFrom: new Date("2020-01-01T00:00:00Z"), createdAt: new Date(1), reason: null }]
        const { PayrollRunService } = await import("./services/payroll-run.service")
        const read = async () => (await PayrollRunService.compute("c1", 2026, 12)).register
        expect(await read()).toMatchObject({ pendingDecisions: [{ userId: "e1", undecidedDays: 9 }], decidedSuspensions: [] })
        await decide(2026, 12, true, 9)
        const decided = await read()
        expect(decided).toMatchObject({ pendingDecisions: [], decidedSuspensions: [{ userId: "e1", deducted: 9, paid: 0 }] })
        expect(decided.entries[0].totals.netMinor).toBe(220_000)

        tables.employmentEvent = [...tables.employmentEvent.slice(0, 2), { id: "end", userId: "e1", type: "CONTRACT_ENDED", effectiveFrom: cairo("2026-12-27T00:00:00"), createdAt: new Date(), deductSuspension: null, reason: null }]
        expect((await read()).pendingDecisions).toHaveLength(1)
        tables.finalSettlement = [{ id: "fs1", userId: "e1", companyId: "c1", lastWorkingDay: cairo("2026-12-26T00:00:00") }]
        expect(await read()).toMatchObject({ pendingDecisions: [], decidedSuspensions: [] })
        await expect(decide(2026, 12, true, 4)).rejects.toThrow("SUSPENDED_DAYS_CHANGED")
    })
})

describe("two people lifting it at once", () => {
    const somebodyElseLifts = (deduct: boolean) => {
        tables.employmentEvent.push({ id: "other", userId: "e1", type: "UNSUSPENDED", effectiveFrom: new Date(), createdAt: new Date(), deductSuspension: deduct, reason: null })
        tables.user[0].status = "ACTIVE"
    }

    it("keeps the first one's answer, and refuses the second who waited for the locks", async () => {
        const { UserService } = await import("./services/user.service")
        meanwhile = () => somebodyElseLifts(false)
        await expect(UserService.updateStatus("e1", "ACTIVE", owner, { deduct: true, days: 5 })).rejects.toThrow("SUSPENSION_OVER")
        expect(events().filter(e => e.type === "UNSUSPENDED")).toEqual([expect.objectContaining({ id: "other", deductSuspension: false })])
        expect((await month(2026, 12)).deducted).toBe(0)
        expect(logged).toEqual([])
    })

    it("refuses an answer to one lifted before it was sent", async () => {
        const { UserService } = await import("./services/user.service")
        somebodyElseLifts(false)
        await expect(UserService.updateStatus("e1", "ACTIVE", owner, { deduct: true, days: 5 })).rejects.toThrow("SUSPENSION_OVER")
        expect(logged).toEqual([])
    })

    it("asks about the suspension there is now, where they lifted it and suspended them again", async () => {
        meanwhile = () => {
            tables.employmentEvent.push(
                { id: "o1", userId: "e1", type: "UNSUSPENDED", effectiveFrom: cairo("2026-12-24T12:00:00"), createdAt: new Date(5), deductSuspension: false, reason: null },
                { id: "o2", userId: "e1", type: "SUSPENDED", effectiveFrom: cairo("2026-12-25T12:00:00"), createdAt: new Date(6), deductSuspension: null, reason: null })
        }
        expect(await asks(lift({ deduct: true, days: 5 }))).toEqual({ from: "2026-12-25", days: 2, paidDays: 0, decidedDays: 0 })
    })

    it("is lifted as of when the locks were held, not when it began to wait for them", async () => {
        meanwhile = () => at("2026-12-28T10:00:40")
        await lift({ deduct: true, days: 5 })
        expect(events().at(-1)).toMatchObject({ type: "UNSUSPENDED", effectiveFrom: cairo("2026-12-28T10:00:40"), deductSuspension: true })
    })

    it("is said by both routes and both screens", async () => {
        const { suspensionRefusal } = await import("./suspension-response")
        const { SuspensionOver } = await import("./services/employment.service")
        const answer = suspensionRefusal(new SuspensionOver())!
        expect([answer.status, (await answer.json()).code]).toEqual([409, "SUSPENSION_OVER"])
        expect(readFileSync("lib/services/user.service.ts", "utf8").match(/throw new SuspensionOver\(\)/g)).toHaveLength(2)
        expect(readFileSync("app/(dashboard)/dashboard/employees/page.tsx", "utf8")).toContain("refused?.code === 'SUSPENSION_OVER'")
    })
})

describe("leave taken out of salary in a deducted suspension", () => {
    /** What December takes of leave from the 26th to the 31st. */
    const takes = async (amount: number) => {
        tables.dayOffRequest = [{ id: "r1", userId: "e1", date: new Date("2026-12-26T00:00:00Z"), endDate: new Date("2026-12-31T00:00:00Z"), user: { companyId: "c1" } }]
        tables.salaryAdjustment = [{ id: "a1", userId: "e1", source: "DAY_OFF", sourceId: "r1", type: "DEDUCTION", unit: "DAYS", status: "ACTIVE", year: 2026, month: 12, amount, createdAt: new Date(2) }]
        const { leaveTaken } = await import("./services/day-off-salary")
        const { prisma } = await import("./prisma")
        return (await leaveTaken(prisma, ["r1"]))({ sourceId: "r1", year: 2026, month: 12, amount })
    }


    it("isn't taken for a day decided for its month, them still suspended", async () => {
        const { EmploymentService } = await import("./services/employment.service")
        const decide = (deduct: boolean) => EmploymentService.decideMonth({ companyId: "c1", userId: "e1", year: 2026, month: 12, answer: { deduct, days: 9 } }, owner)
        await decide(true)
        expect(await takes(6)).toEqual({ days: 0, leave: null })
        await decide(false)
        expect(await takes(6)).toMatchObject({ days: 6 })
    })

    it("isn't taken for a day the suspension took already", async () => {
        const { deductedDateReader } = await import("./suspension-pay")
        await lift({ deduct: true, days: 5 })
        const deducted = deductedDateReader(events(), "Africa/Cairo")
        expect(["2026-12-22", "2026-12-23", "2026-12-27", "2026-12-28"].map(deducted)).toEqual([false, true, true, false])
        expect(await takes(6)).toEqual({ days: 4, leave: { from: "2026-12-28", to: "2026-12-31" } })
        // Typed as fewer days than the leave's, they're shared the same way.
        expect(await takes(3)).toEqual({ days: 2, leave: { from: "2026-12-28", to: "2026-12-31" } })
    })

    it("is taken in full where the suspended days are paid, or nobody decided", async () => {
        expect(await takes(6)).toEqual({ days: 6, leave: { from: "2026-12-26", to: "2026-12-31" } })
        await lift({ deduct: false, days: 5 })
        expect(await takes(6)).toEqual({ days: 6, leave: { from: "2026-12-26", to: "2026-12-31" } })
    })

    it("comes out once on the payslip itself", async () => {
        tables.company[0] = { ...tables.company[0], payrollDay: 1, paydayLastDay: false, paydayNextMonth: true, paydayMove: "BEFORE", payrollCloseDay: null, debtRecoveryPercent: 100, attendancePayrollFrom: null }
        Object.assign(tables.user[0], { firstName: "Nour", lastName: "One", salary: 3100 })
        tables.salaryChange = [{ id: "sc1", userId: "e1", monthlyAmount: 3100, effectiveFrom: new Date("2020-01-01T00:00:00Z"), createdAt: new Date(1), reason: null }]
        tables.dayOffRequest = [{ id: "r1", userId: "e1", date: new Date("2026-12-26T00:00:00Z"), endDate: new Date("2026-12-31T00:00:00Z"), user: { companyId: "c1" } }]
        tables.salaryAdjustment = [{ id: "a1", userId: "e1", source: "DAY_OFF", sourceId: "r1", type: "DEDUCTION", unit: "DAYS", status: "ACTIVE", year: 2026, month: 12, amount: 6, reason: "Day off deduction", createdAt: new Date(2) }]
        const { PayrollRunService } = await import("./services/payroll-run.service")
        const net = async () => {
            const { register, refused } = await PayrollRunService.compute("c1", 2026, 12)
            expect(refused).toEqual([])
            return register.entries[0].lines.map(l => [l.source, l.amountMinor / 100])
        }
        // 100 a day: still suspended, only the leave's six days come out.
        expect(await net()).toEqual([["SALARY", 3100], ["DAY_OFF", 600]])
        await lift({ deduct: true, days: 5 })
        // The 23rd to the 27th by the suspension, and the 28th to the 31st by the leave.
        expect(await net()).toEqual([["SALARY", 2200], ["SALARY", 400], ["DAY_OFF", 400]])
    })

    it("comes out once in each month of leave deducted by its months", async () => {
        tables.company[0] = { ...tables.company[0], payrollDay: 1, paydayLastDay: false, paydayNextMonth: true, paydayMove: "BEFORE", payrollCloseDay: null, debtRecoveryPercent: 100, attendancePayrollFrom: null }
        Object.assign(tables.user[0], { firstName: "Nour", lastName: "One", salary: 3100 })
        tables.salaryChange = [{ id: "sc1", userId: "e1", monthlyAmount: 3100, effectiveFrom: new Date("2020-01-01T00:00:00Z"), createdAt: new Date(1), reason: null }]
        // The 29th to the 31st in December, and the 2nd to the 7th in January: both Fridays aren't counted.
        tables.dayOffRequest = [{ id: "r1", userId: "e1", date: new Date("2026-12-29T00:00:00Z"), endDate: new Date("2027-01-08T00:00:00Z"), user: { companyId: "c1" } }]
        const part = { userId: "e1", source: "DAY_OFF", sourceId: "r1", type: "DEDUCTION", unit: "DAYS", status: "ACTIVE", reason: "Day off deduction", createdAt: new Date(2) }
        tables.salaryAdjustment = [{ ...part, id: "a1", year: 2026, month: 12, amount: 3 }, { ...part, id: "a2", year: 2027, month: 1, amount: 6 }]
        const { PayrollRunService } = await import("./services/payroll-run.service")
        const net = async (year: number, m: number) => {
            const { register, refused } = await PayrollRunService.compute("c1", year, m)
            expect(refused).toEqual([])
            return register.entries[0].lines.map(l => [l.source, l.amountMinor / 100])
        }
        at("2027-01-05T10:00:00")
        expect(await net(2026, 12)).toEqual([["SALARY", 3100], ["DAY_OFF", 300]])
        expect(await net(2027, 1)).toEqual([["SALARY", 3100], ["DAY_OFF", 600]])
        // The suspension takes the 23rd to the 4th, so the leave is left the 5th to the 7th.
        await lift({ deduct: true, days: 9 + 4 })
        expect(await net(2026, 12)).toEqual([["SALARY", 2200]])
        expect(await net(2027, 1)).toEqual([["SALARY", 2700], ["DAY_OFF", 300]])
    })

    it("on the payslip and in a final settlement alike", () => {
        for (const file of ["payroll-run", "settlement"]) {
            expect(readFileSync(`lib/services/${file}.service.ts`, "utf8")).toMatch(/await leaveTaken\(db, leaveRefs\(/)
        }
    })
})

describe("the question on the screens", () => {
    const FORM = readFileSync("components/EmployeeProfileForm.tsx", "utf8")
    const LIST = readFileSync("app/(dashboard)/dashboard/employees/page.tsx", "utf8")
    const DIALOG = readFileSync("components/profile/SuspensionPayDialog.tsx", "utf8")

    it("is read from the refusal both routes answer with", async () => {
        const { suspensionRefusal } = await import("./suspension-response")
        const { askedSuspension } = await import("./suspension-pay")
        const { SuspensionPayUnanswered } = await import("./services/employment.service")
        const asked = { from: "2026-12-22", days: 5, paidDays: 0, decidedDays: 0 }
        const answer = suspensionRefusal(new SuspensionPayUnanswered(asked))!
        expect(answer.status).toBe(409)
        expect(askedSuspension(await answer.json())).toEqual(asked)
        expect(suspensionRefusal(new Error("LAST_ADMIN"))).toBeNull()
        for (const body of [null, {}, { code: "LAST_ADMIN" }, { code: "SUSPENSION_PAY_UNANSWERED" }]) expect(askedSuspension(body)).toBeNull()
        for (const route of ["app/api/users/route.ts", "app/api/users/[id]/status/route.ts"]) expect(readFileSync(route, "utf8")).toContain("suspensionRefusal(error)")
    })

    it("is asked from the profile's form and the Employees list, with the one dialog", () => {
        for (const screen of [FORM, LIST]) {
            expect(screen).toContain("<SuspensionPayDialog")
            expect(screen).toContain("suspensionPay ? t('suspension_pay_changed') : null")
        }
        // Each save asks from nothing, and an answer goes with where their team goes.
        expect(FORM.slice(FORM.indexOf("const handleSubmit"), FORM.indexOf("const executeSubmit"))).toContain("answers.current = {}")
        expect(FORM).toContain("return executeSubmit(answers.current.reassignTo)")
    })

    it("picks neither answer for them", () => {
        expect(DIALOG).toContain("useState<'' | 'DEDUCT' | 'PAY'>('')")
        expect(DIALOG).toContain("setError(t('suspension_pay_required'))")
    })

    it("has every word in both languages", async () => {
        const { en } = await import("./translations/en")
        const { ar } = await import("./translations/ar")
        const payroll = ["page", "SuspendedDaysDialog"].map(f => readFileSync(`app/(dashboard)/dashboard/payroll/${f}.tsx`, "utf8")).join("")
        const keys = [...new Set((DIALOG + FORM + payroll).match(/(suspension_pay|suspended_days)_\w+/g))]
        expect(keys.length).toBeGreaterThanOrEqual(20)
        for (const key of keys) for (const words of [en, ar] as Record<string, string>[]) expect([key, !!words[key]]).toEqual([key, true])
    })
})

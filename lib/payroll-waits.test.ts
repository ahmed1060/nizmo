import { readFileSync } from "node:fs"
import { describe, it, expect, vi } from "vitest"
import { requestsWaiting, unreviewedIn, waitingInAll, WAITING_REQUESTS } from "./payroll-waits"
import { unreviewedDays } from "./services/attendance-unreviewed"

/**
 * What a month's payroll waits on (LATER_CHANGES_PLAN.md §7.85), and, from a
 * stand-in database, what's read for it: against a real one in
 * payroll-waits.db.test.ts.
 */

const modules = vi.hoisted(() => ({ on: new Set(["DAY_OFF", "COSTS"]) }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("./services/company-package", () => ({ companyHasModule: async (_id: string, name: string) => modules.on.has(name) }))

describe("everything an approval waits on, in all", () => {
    it("is each kind once, none of them missing", () => {
        expect(waitingInAll({})).toBe(0)
        for (const kind of WAITING_REQUESTS) expect(waitingInAll({ requests: { [kind]: 2 } }), kind).toBe(2)
        expect(waitingInAll({
            count: 1, requests: { overtime: 1, leave: 1 }, nizmoCheckIns: 1, expenses: 1,
            unreviewed: [{ year: 2026, month: 9, lateEarly: 1, absent: 0 }, { year: 2026, month: 10, lateEarly: 1, absent: 1 }],
        })).toBe(8)
        expect(requestsWaiting(undefined)).toBe(0)
        expect(unreviewedIn(undefined)).toBe(0)
    })

    it("never the scans with no employee, which are only a warning", () => {
        expect(waitingInAll({ unmatched: 9 })).toBe(0)
    })
})

describe("the days nobody reviewed", () => {
    const at = (date: string) => new Date(`${date}T00:00:00Z`)

    it("are those with no decision of their own kind, by date", async () => {
        const asked: any[] = []
        const db = {
            attendanceDay: {
                findMany: async ({ where }: any) => {
                    asked.push(where)
                    if (where.status === "ABSENT") return [{ userId: "e1", date: at("2026-10-05") }]
                    return where.lateMinutes ? [{ userId: "e1", date: at("2026-10-07") }, { userId: "e2", date: at("2026-10-04") }] : [{ userId: "e1", date: at("2026-10-07") }]
                },
            },
            // The 7th's lateness decided: its early leave still isn't.
            attendanceDayDecision: { findMany: async () => [{ userId: "e1", date: at("2026-10-07"), subject: "LATENESS" }] },
        }
        expect(await unreviewedDays(db as never, "c1", { from: "2026-10-01", to: "2026-10-31" })).toEqual([
            { subject: "LATENESS", userId: "e2", date: "2026-10-04" },
            { subject: "ABSENCE", userId: "e1", date: "2026-10-05" },
            { subject: "EARLY_LEAVE", userId: "e1", date: "2026-10-07" },
        ])
        // Never a day already paid, which nothing decides any more.
        for (const where of asked) expect(where).toMatchObject({ companyId: "c1", lockedByPayrollRunId: null, lockedBySettlementId: null })
    })
})

describe("a month attendance doesn't reach", () => {
    const month = { year: 2026, month: 12, period: { from: "2026-12-01", to: "2026-12-30" }, reaches: false }
    const read = async (ways: string[], approved: { year: number; month: number } | null = null) => {
        const asked: Record<string, any> = {}
        const count = (name: string, n: number) => ({ count: async ({ where }: any) => { asked[name] = where; return n } })
        const db = {
            dayOffRequest: count("leave", 1), salaryAdvance: count("advances", 2), expense: count("expenses", 3),
            company: { findUnique: async () => ({ reimbursementMethods: ways }) },
            payrollRun: { findFirst: async () => approved },
        }
        const { payrollWaits } = await import("./services/payroll-waits")
        return { asked, waits: await payrollWaits(db as never, "c1", month, ["e1"]) }
    }

    it("still waits for what reaches payroll without it: leave, salary advances and expenses", async () => {
        const { waits, asked } = await read([])
        expect(waits).toMatchObject({ count: 0, unreviewed: [], expenses: 3, requests: { overtime: 0, missing: 0, leave: 1, advances: 2 } })
        // An expense by the day it was spent, so the 31st's never stops a month that ends on the 30th.
        expect(asked.expenses).toMatchObject({ status: "WAITING", spentOn: { lte: new Date("2026-12-30T00:00:00Z") } })
        expect(asked.advances.OR).toEqual([{ firstYear: { lt: 2026 } }, { firstYear: 2026, firstMonth: { lte: 12 } }])
    })

    it("waits for leave of months already approved only in the first month still open, which takes their days (Codex on PR 682)", async () => {
        const from = new Date("2026-12-01T00:00:00Z"), before = { lt: new Date("2026-12-31T00:00:00Z") }
        const overlapping = { status: "PENDING", date: before, OR: [{ endDate: { gte: from } }, { endDate: null, date: { gte: from } }] }
        expect((await read([])).asked.leave).toMatchObject(overlapping)
        expect((await read([], { year: 2026, month: 10 })).asked.leave).toMatchObject(overlapping)
        const open = (await read([], { year: 2026, month: 11 })).asked.leave
        expect(open).toMatchObject({ status: "PENDING", date: before })
        expect(open).not.toHaveProperty("OR")
    })

    it("waits for no expense where the company never pays them back on a payslip", async () => {
        expect((await read(["CUSTODY"])).waits.expenses).toBe(0)
        expect((await read(["CASH", "CUSTODY"])).waits.expenses).toBe(0)
        expect((await read(["CASH", "PAYSLIP"])).waits.expenses).toBe(3)
    })
})

describe("an expense that waits, as a month is approved", () => {
    const source = (file: string) => readFileSync(`lib/services/${file}.ts`, "utf8")

    it("is held before what waits is read, and by whoever adds one or changes its date (Codex on PR 682)", () => {
        const run = source("payroll-run.service")
        const held = run.indexOf("ExpensePayslipService.hold(tx, companyId)")
        expect(held).toBeGreaterThan(0)
        expect(run.indexOf("const still = await payrollWaits(tx")).toBeGreaterThan(held)
        const expenses = source("expense.service")
        for (const [from, to, write] of [["static async add(", "private static async approversOf", "tx.expense.create("], ["static async change(", "private static async whyNot", "tx.expense.updateMany("]]) {
            const body = expenses.slice(expenses.indexOf(from), expenses.indexOf(to))
            expect(body.indexOf("ExpensePayslipService.lock(tx"), from).toBeGreaterThan(0)
            expect(body.indexOf(write), from).toBeGreaterThan(body.indexOf("ExpensePayslipService.lock(tx"))
        }
    })
})

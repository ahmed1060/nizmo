import { describe, expect, it, vi } from "vitest"

/**
 * What "Deduct all per policy" leaves out (LATER_CHANGES_PLAN.md §7.85), for
 * a scan that waits near midnight: the day its shift is on, not only its own
 * date's (Codex on PR 682). Against a stand-in database; the rest is
 * payroll-waits.db.test.ts's.
 */

const at = (local: string) => new Date(`${local}Z`)
const day = (d: string) => at(`${d}T00:00:00`)
const state = { missing: [] as any[], held: [] as any[], asked: {} as Record<string, any> }
const db: any = {
    attendanceDay: { findMany: async ({ where }: any) => (where.earlyLeaveMinutes ? [{ userId: "e1", date: day("2026-10-05") }, { userId: "e1", date: day("2026-10-03") }] : []) },
    attendanceDayDecision: { findMany: async () => [] },
    dayOffRequest: { findMany: async () => [] }, missionRequest: { findMany: async () => [] }, permissionRequest: { findMany: async () => [] },
    missingPunchRequest: { findMany: async ({ where }: any) => { state.asked.missing = where; return state.missing } },
    attendancePunch: { findMany: async ({ where }: any) => { state.asked.held = where; return state.held } },
}
vi.mock("@/lib/prisma", () => ({ prisma: db }))
// A night shift, 16:00 to midnight, every day.
vi.mock("@/lib/services/attendance-engine.service", () => ({ AttendanceEngineService: {
    plansFor: async (_company: string, users: string[], dates: string[]) => ({ plans: new Map(users.map(u => [u, new Map(dates.map(d => [d, { kind: "WORK", hours: { startMinutes: 960, endMinutes: 1440 } }]))])) }),
} }))

const deductible = async () => {
    const { AttendanceExceptionService } = await import("./services/attendance-exception.service")
    return AttendanceExceptionService.deductible("c1", { from: "2026-10-01", to: "2026-10-05" }, { kind: "COMPANY" }, "a1")
}

describe("a scan that waits after midnight", () => {
    it("leaves out the night it ends, though its date is the day after the dates shown", async () => {
        Object.assign(state, { missing: [{ userId: "e1", date: day("2026-10-06"), claimedAt: at("2026-10-06T00:00:00") }], held: [] })
        expect(await deductible()).toEqual({ lateness: 0, earlyLeave: 1, absence: 0, asked: true, own: false })
        // Read a day either side of the days it could take.
        const around = { gte: day("2026-10-02"), lt: day("2026-10-07") }
        expect(state.asked.missing.OR).toEqual([{ date: { gte: day("2026-10-03"), lte: day("2026-10-05") } }, { claimedAt: around }])
        expect(state.asked.held.punchAtLocal).toEqual(around)
    })

    it("does for a check-in held for review too, and for nobody else's", async () => {
        Object.assign(state, { missing: [], held: [{ userId: "e1", punchAtLocal: at("2026-10-06T00:10:00") }] })
        expect(await deductible()).toMatchObject({ earlyLeave: 1, asked: true })
        state.held = [{ userId: "e2", punchAtLocal: at("2026-10-06T00:10:00") }]
        expect(await deductible()).toMatchObject({ earlyLeave: 2, asked: false })
    })
})

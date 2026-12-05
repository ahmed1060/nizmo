import { describe, it, expect, vi } from "vitest"

/**
 * The overnight obligations run (LATER_CHANGES_PLAN.md §7.34, 34c): it makes
 * the repeats, then reminds whatever is due within a day, so a repeat just made
 * is reminded too; its result names how many.
 */

const calls: string[] = []
vi.mock("next-auth", () => ({ getServerSession: async () => null }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/cron-auth", () => ({ isValidCronRequest: () => true }))
vi.mock("@/lib/services/job-heartbeat.service", () => ({ JobHeartbeatService: { run: async (_: string, work: () => Promise<unknown>) => work() } }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))
vi.mock("@/lib/services/obligation.service", () => ({
    ObligationService: {
        processRecurrentObligations: async () => { calls.push("repeats"); return [{ originalId: "o1", nextId: "o2" }] },
        remindDue: async () => { calls.push("reminders"); return 3 },
    },
}))

describe("the overnight obligations run", () => {
    it("makes the repeats, then reminds, and says how many of each", async () => {
        const { GET } = await import("@/app/api/cron/obligations/route")
        const res = await GET(new Request("http://localhost/api/cron/obligations"))
        expect(res.status).toBe(200)
        expect(calls).toEqual(["repeats", "reminders"])
        const body = await res.json()
        const data = body.data ?? body
        expect(data.created).toEqual([{ originalId: "o1", nextId: "o2" }])
        expect(data.reminded).toBe(3)
    })
})

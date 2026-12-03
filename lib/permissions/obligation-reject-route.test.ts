import { describe, it, expect, vi } from "vitest"
import { state, prismaMock, obligationState, withBody } from "./obligation-access.harness"
import { encodeGrants } from "./grants"
import { grantsFromRows } from "./grant-rules"
import { stepUpConfirmed } from "./test-actors"

vi.setConfig({ testTimeout: 60_000 })

/**
 * Rejecting an obligation says why (LATER_CHANGES_PLAN.md §7.33, 33c-2): the
 * route refuses one without a reason as a bad request, in the page's
 * language, and takes one with it.
 */

vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))
vi.mock("@/lib/supabase", () => ({ supabase: { storage: { from: () => ({ remove: async () => ({}) }) } } }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {}, logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notify: async () => {}, notifyMany: async () => {} } }))

const reject = async (body: Record<string, unknown>, locale = "en") => {
    obligationState.status = "PENDING_CONFIRMATION"
    state.session = { user: stepUpConfirmed({ id: "tl", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants(grantsFromRows([
        { permission: "obligations.view", scope: "COMPANY" }, { permission: "obligations.approve", scope: "COMPANY" },
    ])) }) }
    const req = withBody("PUT", "/api/obligations/o-loner", { status: "REJECTED", ...body })
    req.headers.set("cookie", `NEXT_LOCALE=${locale}`)
    return (await import("@/app/api/obligations/[id]/route")).PUT(req, { params: { id: "o-loner" } } as any)
}

describe("rejecting an obligation, at the route", () => {
    it("without a reason, is a bad request that says what's needed", async () => {
        const res = await reject({})
        expect(res.status).toBe(400)
        expect((await res.json()).error).toBe("A reason of up to 300 characters is needed to reject an obligation")
    })

    it("in Arabic on an Arabic page", async () => {
        const res = await reject({ rejectionReason: " " }, "ar")
        expect(res.status).toBe(400)
        expect((await res.json()).error).toBe("يُرجى كتابة سبب الرفض، بحد أقصى ٣٠٠ حرف.")
    })

    it("with one, is taken", async () => {
        expect((await reject({ rejectionReason: "The totals don't match." })).status).toBe(200)
    })
})

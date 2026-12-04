import { describe, it, expect, vi } from "vitest"
import { SENTENCES_AR } from "./api-sentences-ar"

/**
 * The route extending an obligation's deadline (LATER_CHANGES_PLAN.md §7.34,
 * 34a-1): the days and reason sent go to the service; each refusal it gives
 * is answered with its status and sentence, which lib/api-sentences-ar.ts
 * says in Arabic; anything else isn't swallowed.
 */

const service = { error: null as string | null, got: null as unknown }
vi.mock("next-auth", () => ({ getServerSession: async () => ({ user: { id: "u1", role: "ADMIN", companyId: "c1", name: "U One" } }) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/services/obligation.service", () => ({
    ObligationService: {
        extend: async (id: string, input: unknown) => {
            service.got = { id, input }
            if (service.error) throw new Error(service.error)
            return { id, extendedTo: "2026-11-02T08:00:00.000Z" }
        },
    },
}))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {}, logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))

const ctx = { params: Promise.resolve({ id: "o1" }) }
const post = (body: object) => new Request("http://localhost/api/obligations/o1/extend", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

async function answered(code: string | null, body: object = { days: 3 }) {
    service.error = code
    const { POST } = await import("@/app/api/obligations/[id]/extend/route")
    const res = await POST(post(body), ctx as never)
    return { status: res.status, body: await res.json().catch(() => ({})) }
}

describe("the extend route", () => {
    it("sends the days and reason to the service", async () => {
        expect((await answered(null, { days: 3, reason: "Waiting on the bank" })).status).toBe(200)
        expect(service.got).toEqual({ id: "o1", input: { days: 3, reason: "Waiting on the bank" } })
    })

    it("says each refusal with its status, in Arabic too", async () => {
        const said: [string, number][] = [
            ["OBLIGATION_NOT_FOUND", 404], ["ACCESS_DENIED", 403],
            ["EXTEND_DAYS_INVALID", 400], ["EXTEND_REASON_TOO_LONG", 400],
            ["NOT_PAST_DEADLINE", 409], ["NOT_EXTENDABLE", 409], ["OBLIGATION_CHANGED", 409],
        ]
        for (const [code, status] of said) {
            const { status: got, body } = await answered(code)
            expect(got, code).toBe(status)
            expect(SENTENCES_AR[body.error], code).toBeTruthy()
        }
    })

    it("lets anything else through, as an error", async () => {
        expect((await answered("SOMETHING_ELSE")).status).toBe(500)
    })
})

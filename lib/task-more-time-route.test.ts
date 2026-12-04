import { describe, it, expect, vi } from "vitest"
import { SENTENCES_AR } from "./api-sentences-ar"

/**
 * The routes asking for more time on a task, and deciding it
 * (LATER_CHANGES_PLAN.md §7.34, 34b-2): the days and reason sent go to the
 * service's own step for a task; each refusal it gives is answered with its
 * status and sentence, which lib/api-sentences-ar.ts says in Arabic; anything
 * else isn't swallowed.
 */

const service = { error: null as string | null, got: null as unknown, code: undefined as string | undefined }
vi.mock("next-auth", () => ({ getServerSession: async () => ({ user: { id: "u1", role: "EMPLOYEE", companyId: "c1", name: "U One" } }) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
const fail = () => {
    if (!service.error) return
    const e: any = new Error(service.error)
    if (service.code) e.code = service.code
    throw e
}
vi.mock("@/lib/services/deadline-request.service", () => ({
    DeadlineRequestService: {
        askTask: async (id: string, input: unknown) => { service.got = { id, input }; fail(); return { id: "dr1" } },
        ask: async () => { throw new Error("the obligation's step") },
        decide: async () => { fail(); return { id: "dr1", extendedTo: null } },
        withdraw: async () => { fail(); return { id: "dr1" } },
    },
}))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {}, logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))

const ctx = { params: Promise.resolve({ id: "t1" }) }
const send = (method: string, path: string, body: object) =>
    new Request(`http://localhost${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

async function asked(error: string | null, body: object = { days: 3, reason: "Waiting" }, code?: string) {
    service.error = error
    service.code = code
    const { POST } = await import("@/app/api/tasks/[id]/more-time/route")
    const res = await POST(send("POST", "/api/tasks/t1/more-time", body), ctx as never)
    return { status: res.status, body: await res.json().catch(() => ({})) }
}
async function decided(error: string | null) {
    service.error = error
    service.code = undefined
    const { PATCH } = await import("@/app/api/deadline-requests/[id]/route")
    const res = await PATCH(send("PATCH", "/api/deadline-requests/dr1", { decision: "APPROVE" }), { params: Promise.resolve({ id: "dr1" }) } as never)
    return { status: res.status, body: await res.json().catch(() => ({})) }
}

describe("asking for more time on a task", () => {
    it("sends the days and reason to the task's own step", async () => {
        expect((await asked(null, { days: 4, reason: "Waiting on the parts" })).status).toBe(200)
        expect(service.got).toEqual({ id: "t1", input: { days: 4, reason: "Waiting on the parts" } })
    })

    it("says each refusal with its status, in Arabic too", async () => {
        const said: [string, number][] = [
            ["TASK_NOT_FOUND", 404], ["ACCESS_DENIED", 403], ["EXTEND_DAYS_INVALID", 400], ["MORE_TIME_REASON_NEEDED", 400],
            ["NOT_PAST_DEADLINE", 409], ["NOT_EXTENDABLE", 409], ["MORE_TIME_ALREADY_ASKED", 409],
        ]
        for (const [code, status] of said) {
            const { status: got, body } = await asked(code)
            expect(got, code).toBe(status)
            expect(SENTENCES_AR[body.error], code).toBeTruthy()
        }
        // Asked twice at once: the one-waiting index refuses the second.
        const twin = await asked("unique", undefined, "P2002")
        expect(twin.status).toBe(409)
        expect(twin.body.code).toBe("MORE_TIME_ALREADY_ASKED")
    })

    it("lets anything else through, as an error", async () => {
        expect((await asked("SOMETHING_ELSE")).status).toBe(500)
    })
})

describe("deciding one on a task", () => {
    it("says a task's refusals too, in Arabic as well", async () => {
        for (const [code, status] of [["TASK_NOT_FOUND", 404], ["TASK_CHANGED", 409], ["NOT_EXTENDABLE", 409]] as const) {
            const { status: got, body } = await decided(code)
            expect(got, code).toBe(status)
            expect(SENTENCES_AR[body.error], code).toBeTruthy()
        }
    })
})

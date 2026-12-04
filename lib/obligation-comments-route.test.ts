import { describe, it, expect, vi } from "vitest"

/**
 * An obligation's comment routes (LATER_CHANGES_PLAN.md §7.33, 33d-1): each
 * refusal the service gives is answered with its status and sentence, which
 * lib/api-sentences-ar.ts says in Arabic; anything else isn't swallowed.
 */

const service = { error: null as string | null }
vi.mock("next-auth", () => ({ getServerSession: async () => ({ user: { id: "u1", role: "EMPLOYEE", companyId: "c1", name: "U One" } }) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/services/obligation-comment.service", () => ({
    ObligationCommentService: {
        list: async () => { if (service.error) throw new Error(service.error); return [] },
        add: async () => { if (service.error) throw new Error(service.error); return { id: "c1" } },
        remove: async () => { if (service.error) throw new Error(service.error) },
    },
}))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {}, logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))

const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) })
const post = () => new Request("http://localhost/api/obligations/o1/comments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Hi" }) })

async function answered(code: string | null, run: () => Promise<Response>) {
    service.error = code
    const res = await run()
    return { status: res.status, body: await res.json().catch(() => ({})) }
}

describe("the comment routes", () => {
    it("list and add for whoever the service lets", async () => {
        const { GET, POST } = await import("@/app/api/obligations/[id]/comments/route")
        expect((await answered(null, () => GET(new Request("http://localhost/api/obligations/o1/comments"), ctx({ id: "o1" }) as never))).status).toBe(200)
        expect((await answered(null, () => POST(post(), ctx({ id: "o1" }) as never))).status).toBe(201)
    })

    it("say each refusal with its status", async () => {
        const { POST } = await import("@/app/api/obligations/[id]/comments/route")
        const { DELETE } = await import("@/app/api/obligations/[id]/comments/[commentId]/route")
        const del = () => DELETE(new Request("http://localhost/api/obligations/o1/comments/c1", { method: "DELETE" }), ctx({ id: "o1", commentId: "c1" }) as never)
        expect(await answered("COMMENT_TEXT_NEEDED", () => POST(post(), ctx({ id: "o1" }) as never))).toMatchObject({ status: 400, body: { code: "COMMENT_TEXT_NEEDED", error: "A comment needs words, up to 1000 characters" } })
        expect((await answered("ACCESS_DENIED", () => POST(post(), ctx({ id: "o1" }) as never))).status).toBe(403)
        expect((await answered("OBLIGATION_NOT_FOUND", () => POST(post(), ctx({ id: "o1" }) as never))).status).toBe(404)
        expect(await answered("NOT_YOUR_COMMENT", del)).toMatchObject({ status: 403, body: { code: "NOT_YOUR_COMMENT" } })
        expect(await answered("COMMENT_NOT_FOUND", del)).toMatchObject({ status: 404, body: { code: "COMMENT_NOT_FOUND" } })
        expect((await answered(null, del)).status).toBe(200)
    })

    it("let anything else through, as an error", async () => {
        const { POST } = await import("@/app/api/obligations/[id]/comments/route")
        expect((await answered("SOMETHING_ELSE", () => POST(post(), ctx({ id: "o1" }) as never))).status).toBe(500)
    })
})

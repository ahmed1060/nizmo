import { describe, it, expect, vi, afterEach } from "vitest"
import { state, prismaMock, obligationState, OBLIGATIONS, withBody } from "./obligation-access.harness"
import { encodeGrants } from "./grants"
import { grantsFromRows } from "./grant-rules"
import { stepUpConfirmed } from "./test-actors"
import { PERMISSIONS } from "./catalogue"
import { BUILT_IN_GRANTS } from "./built-in"

vi.setConfig({ testTimeout: 60_000 })

/**
 * Reassign obligations and Move obligations along, two permissions where there
 * was one (LATER_CHANGES_PLAN.md §7.33, 33c-1): reassigning hands it to other
 * people; moving it along sets a status its person can't (back to Pending,
 * archived, completed for someone deleted), and takes off files someone else
 * added. Each held for a team reaches the team's obligations only.
 */

vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))
vi.mock("@/lib/supabase", () => ({ supabase: { storage: { from: () => ({ remove: async () => ({}) }) } } }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {}, logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notify: async () => {}, notifyMany: async () => {} } }))

const P = (id: string) => ({ params: { id } })
const put = async (o: string, body: Record<string, unknown>, from = "IN_PROGRESS") => {
    obligationState.status = from
    return (await import("@/app/api/obligations/[id]/route")).PUT(withBody("PUT", `/api/obligations/${o}`, body), P(o) as any)
}
/** Someone holding these, on top of seeing the company's obligations. */
const holding = (...rows: { permission: string; scope: string }[]) => {
    const all = [{ permission: "obligations.view", scope: "COMPANY" }, { permission: "employees.view", scope: "COMPANY" }, ...rows]
    state.session = { user: stepUpConfirmed({ id: "tl", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants(grantsFromRows(all)) }) }
}
const reassigns = (scope = "COMPANY") => ({ permission: "obligations.edit", scope })
const moves = (scope = "COMPANY") => ({ permission: "obligations.move", scope })

describe("Move obligations along, a permission of its own", () => {
    it("is in the catalogue, with its own code, for the team or the company", () => {
        expect(PERMISSIONS["obligations.move"]).toMatchObject({ code: 104, module: "OBLIGATIONS", implies: ["obligations.view"] })
    })

    it("is held with Reassign obligations by the built-in Admin and Team Leader, at the same scope", () => {
        for (const role of Object.keys(BUILT_IN_GRANTS) as (keyof typeof BUILT_IN_GRANTS)[]) {
            const grants = BUILT_IN_GRANTS[role] as Record<string, string>
            expect(grants["obligations.move"], role).toBe(grants["obligations.edit"])
        }
    })

    it("moves one along: back to Pending, archived, completed", async () => {
        holding(moves())
        expect((await put("o-loner", { status: "ARCHIVED" })).status).toBe(200)
        expect((await put("o-loner", { status: "PENDING" })).status).toBe(200)
        expect((await put("o-loner", { status: "COMPLETED" })).status).toBe(200)
    })

    it("but doesn't reassign it", async () => {
        holding(moves())
        expect((await put("o-loner", { assigneeIds: ["emp"] })).status).toBe(403)
    })

    it("held for a team, only the team's", async () => {
        holding({ ...moves("TEAM") })
        expect((await put("o-emp", { status: "ARCHIVED" })).status).toBe(200)
        expect((await put("o-loner", { status: "ARCHIVED" })).status).toBe(403)
    })
})

describe("Reassign obligations, without moving them along", () => {
    it("reassigns one", async () => {
        holding(reassigns())
        expect((await put("o-loner", { assigneeIds: ["emp"] })).status).toBe(200)
    })

    it("doesn't move it along", async () => {
        holding(reassigns())
        expect((await put("o-loner", { status: "ARCHIVED" })).status).toBe(403)
        expect((await put("o-loner", { status: "PENDING" })).status).toBe(403)
        expect((await put("o-loner", { status: "COMPLETED" })).status).toBe(403)
    })
})

describe("taking off a file someone else added", () => {
    const files = [{ name: "a.pdf", url: "https://x/a.pdf", uploadedById: "loner" }]
    afterEach(() => { delete OBLIGATIONS["o-loner"].attachments })

    it("is moving it along, for the whole company", async () => {
        OBLIGATIONS["o-loner"].attachments = JSON.stringify(files)
        holding(moves())
        expect((await put("o-loner", { attachments: [] })).status).toBe(200)
    })

    it("not reassigning it", async () => {
        OBLIGATIONS["o-loner"].attachments = JSON.stringify(files)
        holding(reassigns(), moves("TEAM"))
        expect((await put("o-loner", { attachments: [] })).status).toBe(403)
    })
})

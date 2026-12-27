import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "fs"
import { encodeGrants } from "./permissions/grants"
import { seenAt } from "./permissions/home"
import { feesWaiting, type ClientFeeRow } from "./client-fees"

/**
 * A number on Home opens the list of exactly what it counted
 * (LATER_CHANGES_PLAN.md §7.74): Task requests' and the recurring fees' opened
 * their pages with no filter on (the owner, 26 December).
 */

const asked = vi.hoisted(() => ({ wheres: [] as any[] }))
vi.mock("@/lib/prisma", () => ({ prisma: { taskRequest: {
    count: async ({ where }: { where: unknown }) => { asked.wheres.push(where); return 2 },
    findMany: async ({ where }: { where: unknown }) => { asked.wheres.push(where); return [] },
} } }))

const { TaskRequestService } = await import("./services/task-request.service")

const holding = (grants: Record<string, string>) => ({ id: "u1", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants(grants as any) })
beforeEach(() => { asked.wheres = [] })

/** The conditions Home's number counts by, and the ones the list it opens has beside what the viewer may see. */
async function both(viewer: any, companyId?: string) {
    await TaskRequestService.waitingCount(viewer, companyId ?? null)
    const counted = asked.wheres[0]?.AND
    asked.wheres = []
    const list = await TaskRequestService.list(viewer, { state: "on_me" }, 1, 20, companyId)
    return { counted, listed: asked.wheres[0]?.AND, list }
}

describe("what waits on the viewer, on Task requests", () => {
    it.each([
        ["reviews the company's and makes tasks", holding({ "task_requests.approve": "COMPANY", "tasks.create": "COMPANY" })],
        ["reviews their team's alone", holding({ "task_requests.approve": "TEAM" })],
        ["only makes tasks", holding({ "tasks.create": "COMPANY" })],
        ["sees their team's from Home", seenAt(holding({ "task_requests.approve": "COMPANY", "tasks.create": "COMPANY" }), "TEAM")],
    ])("is listed by the condition it's counted by, for whoever %s", async (_who, viewer) => {
        const { counted, listed, list } = await both(viewer)
        expect(counted[1].OR.length).toBeGreaterThan(0)
        expect(listed[2]).toEqual(counted[1])
        expect(list.counts.onMe).toBe(2)
    })

    it("is the company the Super Admin looks at", async () => {
        const { counted, listed } = await both({ id: "s1", role: "SUPER_ADMIN" }, "c2")
        expect(counted[0]).toEqual({ companyId: "c2" })
        expect(listed.slice(1)).toEqual(counted)
    })

    it("is none, never all, for whoever neither reviews nor makes tasks", async () => {
        const { counted, listed, list } = await both(holding({ "task_requests.create": "OWN" }))
        expect(counted).toBeUndefined()
        expect(listed[2]).toEqual({ id: { in: [] } })
        expect(list.counts.onMe).toBeNull()
    })

    it("is a choice of the status filter, for whoever something can wait on", () => {
        const client = readFileSync("app/(dashboard)/dashboard/requests/task-requests/TaskRequestsClient.tsx", "utf8")
        expect(client).toContain("...onMe, ...TASK_REQUEST_STATES.map(stateOption)")
        expect(client).toContain("counts.onMe !== null || state === WAITING_ON_ME")
    })
})

describe("the recurring fees waiting for approval", () => {
    const row = (id: string, status: string, mayApprove: boolean) => ({ id, status, mayApprove }) as ClientFeeRow
    const rows = [row("waits", "pending", true), row("archived-client", "pending", false), row("on", "active", false), row("paused", "paused", false)]

    it("are those Home counts for whoever approves them, less an archived client's", () => {
        expect(feesWaiting({ rows, approves: true }).map(r => r.id)).toEqual(["waits"])
        expect(feesWaiting({ rows: rows.map(r => ({ ...r, mayApprove: false })), approves: false }).map(r => r.id)).toEqual(["waits", "archived-client"])
    })

    it("are shown alone, by a filter that says so and is cleared with the others", () => {
        const tab = readFileSync("components/expenses/ClientExpensesTab.tsx", "utf8")
        expect(tab).toContain("useAddressState<'pending' | ''>('fees', '', raw => raw === 'pending')")
        expect(tab).toContain("fees={waitingFees ?? fees}")
        expect(tab).toContain("activeCount={feesOnly ? 1 : filtersOn}")
        expect(tab.match(/setFeesPicked\(''\)/g)).toHaveLength(2)
    })
})

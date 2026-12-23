import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * The audit entries money, contracts and requests had none of, or had without
 * what they changed (LATER_CHANGES_PLAN.md §7.66, PR 5): one for each act, in
 * its own transaction, with its company, who did it, the values before and
 * after, and what it's linked to. The leave's months are in
 * lib/day-off-salary.test.ts, and a month's suspended days in
 * lib/suspension-pay.test.ts.
 */

type Row = Record<string, any>
/** What each read finds: `model.method`. A write answers with what it's given. */
const found: Record<string, unknown> = {}
const db: any = new Proxy({}, {
    get(_t, model: string) {
        if (model === "then") return undefined
        if (model === "$transaction") return async (run: any) => run(db)
        if (model === "$queryRaw" || model === "$executeRaw") return async () => found[model] ?? []
        return new Proxy({}, {
            get: (_m, method: string) => async (args: Row) => {
                const key = `${model}.${method}`
                if (key in found) return typeof found[key] === "function" ? (found[key] as any)(args) : found[key]
                if (method === "updateMany" || method === "deleteMany") return { count: 1 }
                if (method === "count") return 0
                if (method === "findMany" || method === "createMany") return []
                return method.startsWith("find") ? null : { id: `${model}-new`, ...args?.data }
            },
        })
    },
})
vi.mock("@/lib/prisma", () => ({ prisma: db }))
vi.mock("@/lib/step-up", () => ({ assertStepUp: async () => {} }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notify: async () => {}, notifyMany: async () => {} } }))
vi.mock("@/lib/services/attendance-recompute", () => ({ recomputeForPersonFrom: async () => {}, recomputeAfter: async () => {} }))
vi.mock("@/lib/services/task.service", () => ({ lockedTaskForExtending: async () => found.locked, extendTaskLocked: async () => new Date("2026-12-30T00:00:00Z"), TaskService: {} }))
vi.mock("@/lib/services/obligation.service", () => ({ lockedForExtending: async () => found.locked, extendLocked: async () => new Date("2026-12-30T00:00:00Z") }))
const logged: Row[] = []
vi.mock("@/lib/services/audit-log.service", () => ({
    AuditLogService: { log: async (action: string, entityType: string, entityId: string, { tx, ...entry }: Row) => { logged.push(JSON.parse(JSON.stringify({ action, entityType, entityId, inTx: tx === db, ...entry }))) } },
}))

const owner = { user: { id: "sa1", role: "SUPER_ADMIN", name: "Root", companyId: null } } as any
/** An amount as the database hands it. */
const money = (amount: number) => ({ toFixed: (n: number) => amount.toFixed(n), toJSON: () => String(amount), valueOf: () => amount, toString: () => String(amount) })

beforeEach(() => {
    for (const key of Object.keys(found)) delete found[key]
    logged.length = 0
})

describe("cash accounts", () => {
    const REQUEST = "7f8f7f0e-2f4b-4d0a-9d4e-0f7f8f7f0e2f"
    let balance = 0
    const manage = async (input: Row) => (await import("./services/cash-account.service")).CashAccountService.manage(owner, "c1", input as any)
    beforeEach(() => {
        balance = 500
        const row = () => ({ id: "a1", name: "Main safe", companyId: "c1", balance: money(balance) })
        found["company.findUnique"] = { cashAdvancesAllowed: true, cashAdvancesOn: true }
        found["cashAccount.findFirst"] = row
        found["cashAccount.create"] = ({ data }: Row) => { balance = 0; return { ...row(), name: data.name } }
        found["cashAccount.update"] = ({ data }: Row) => { balance += data.balance.increment; return row() }
        found["role.count"] = ({ where }: Row) => where.id.in.length
    })

    it("keeps an account opened, with what it opened with", async () => {
        await manage({ action: "create", name: "Branch safe", opening: 200, roleIds: ["r1"], requestId: REQUEST })
        expect(logged).toEqual([{
            action: "OPEN_CASH_ACCOUNT", entityType: "CASH_ACCOUNT", entityId: "a1", inTx: true, companyId: "c1", superAdminId: "sa1",
            after: { name: "Branch safe", balance: "200.00", roleIds: ["r1"] }, links: [{ type: "CASH_ACCOUNT_MOVEMENT", id: REQUEST }],
        }])
    })

    it("keeps an amount added, and an adjustment, with the balance before and after", async () => {
        await manage({ action: "topUp", accountId: "a1", title: "From the bank", amount: 100, requestId: REQUEST })
        await manage({ action: "adjust", accountId: "a1", title: "Counted short", amount: -25.5, requestId: REQUEST })
        expect(logged.map(l => [l.action, l.before, l.after, l.details])).toEqual([
            ["TOP_UP_CASH_ACCOUNT", { balance: "500.00" }, { balance: "600.00" }, { name: "Main safe", title: "From the bank", amount: "100.00" }],
            ["ADJUST_CASH_ACCOUNT", { balance: "600.00" }, { balance: "574.50" }, { name: "Main safe", title: "Counted short", amount: "-25.50" }],
        ])
        expect(logged.every(l => l.inTx && l.companyId === "c1" && l.links[0].id === REQUEST)).toBe(true)
    })

    it("keeps nothing more for the same request sent again", async () => {
        found["cashAccountMovement.findUnique"] = { recorderId: "sa1", accountId: "a1", title: "From the bank", amount: 100, kind: "TOP_UP", account: { id: "a1", companyId: "c1", name: "Main safe" } }
        await manage({ action: "topUp", accountId: "a1", title: "From the bank", amount: 100, requestId: REQUEST })
        expect(logged).toEqual([])
    })
})

describe("employment", () => {
    it("keeps someone taken back on, with the status they had", async () => {
        found["user.findUnique"] = { status: "ARCHIVED", companyId: "c1", roleId: null }
        const { EmploymentService } = await import("./services/employment.service")
        await EmploymentService.reinstate({ userId: "e1", reason: "Back from leave" }, { id: "a1", role: "ADMIN" })
        expect(logged).toEqual([{
            action: "REINSTATE_USER", entityType: "USER", entityId: "e1", inTx: true, companyId: "c1", userId: "a1",
            before: { status: "ARCHIVED" }, after: { status: "ACTIVE" }, details: { reason: "Back from leave" }, links: [{ type: "EMPLOYMENT_EVENT", id: "employmentEvent-new" }],
        }])
    })

    it("keeps a status that changed on its date, as nobody's act", async () => {
        const on = new Date("2026-12-01T00:00:00Z")
        const event = (type: string, effectiveFrom: Date) => ({ type, effectiveFrom, createdAt: effectiveFrom, deductSuspension: null, reason: null, createdById: "a1" })
        found["user.findMany"] = [{ id: "e1", status: "ACTIVE", role: "EMPLOYEE", companyId: "c1", EmploymentEvent: [event("HIRED", new Date(0)), event("SUSPENDED", on)] }]
        const { EmploymentService } = await import("./services/employment.service")
        expect((await EmploymentService.applyDueEvents(new Date("2026-12-02T00:00:00Z"))).applied).toHaveLength(1)
        expect(logged).toEqual([{ action: "SYSTEM_EMPLOYMENT_STATUS", entityType: "USER", entityId: "e1", inTx: true, companyId: "c1", before: { status: "ACTIVE" }, after: { status: "SUSPENDED" } }])
    })
})

describe("task requests", () => {
    const row = {
        id: "q1", companyId: "c1", requesterId: "e1", requester: { id: "e1", teamLeaderId: null, firstName: "Mona", lastName: "Hany" },
        status: "PENDING", title: "File the return", description: null, clientId: null, client: null, clientName: null, clientNameAr: null,
        fees: null, expectedCost: money(50), taskCreatedAt: null, closedAt: null, record: null,
    }
    const service = () => import("./services/task-request.service")
    beforeEach(() => {
        found["taskRequest.findUnique"] = row
        found["taskRequest.update"] = ({ data }: Row) => ({ fees: data.fees === null ? null : money(data.fees), expectedCost: data.expectedCost === null ? null : money(data.expectedCost) })
    })
    const input = { title: "File the VAT return", description: null, clientId: null, fees: 300, expectedCost: 50 }

    it("keep an approval with what the reviewer changed in it", async () => {
        await (await service()).TaskRequestService.decide(owner.user, "q1", { ...input, decision: "APPROVED" } as any)
        expect(logged).toEqual([{
            action: "APPROVE_TASK_REQUEST", entityType: "TASK_REQUEST", entityId: "q1", inTx: true, companyId: "c1", superAdminId: "sa1",
            before: { status: "PENDING", title: "File the return", fees: null }, after: { status: "APPROVED", title: "File the VAT return", fees: "300" },
            details: { title: "File the VAT return", forUserId: "e1" },
        }])
    })

    it("keep a rejection with its reason, and a request closed with its own", async () => {
        const { TaskRequestService, closeTaskRequest } = await service()
        await TaskRequestService.decide(owner.user, "q1", { ...input, title: row.title, fees: null, decision: "REJECTED", reason: "Not ours" } as any)
        found["taskRequest.findUnique"] = { ...row, status: "APPROVED" }
        await closeTaskRequest(owner.user, "q1", "The client filed it")
        expect(logged.map(l => [l.action, l.before, l.after, l.details])).toEqual([
            ["REJECT_TASK_REQUEST", { status: "PENDING" }, { status: "REJECTED" }, { title: "File the return", forUserId: "e1", rejectionReason: "Not ours" }],
            ["CLOSE_TASK_REQUEST", undefined, undefined, { title: "File the return", forUserId: "e1", reason: "The client filed it" }],
        ])
    })
})

describe("requests for more time", () => {
    const service = async () => (await import("./services/deadline-request.service")).DeadlineRequestService
    const request = { userId: "e1", status: "PENDING", taskId: "t1", obligationId: null, companyId: "c1", days: 3, reason: "Waiting on the client", task: { title: "Audit" }, obligation: null }
    beforeEach(() => {
        found["deadlineRequest.findUnique"] = request
        found.locked = { id: "t1", companyId: "c1", title: "Audit", status: "IN_PROGRESS", assignees: [{ id: "e1", teamLeaderId: null }], company: null }
    })

    it("keep a rejection, by the request it decided", async () => {
        await (await service()).decide("d1", { approve: false, reason: "No more room" }, owner)
        expect(logged).toEqual([{
            action: "REJECT_MORE_TIME", entityType: "DEADLINE_REQUEST", entityId: "d1", inTx: true, companyId: "c1", userId: null, superAdminId: "sa1",
            details: { title: "Audit", days: 3, reason: "Waiting on the client", forUserId: "e1", rejectionReason: "No more room", taskId: "t1" },
        }])
    })

    it("add nothing on approving one, which extending it already keeps with the request's id", async () => {
        await (await service()).decide("d1", { approve: true }, owner)
        expect(logged).toEqual([])
    })
})

describe("a profile update asked for", () => {
    it("is kept as its approval is, by the person it's about", async () => {
        found["user.findUnique"] = { id: "e1", firstName: "Eman", lastName: "Mahmod", firstNameAr: null, lastNameAr: null }
        const { ProfileService } = await import("./services/profile.service")
        await ProfileService.createRequest({ newFirstName: "Eman", newLastName: "Mahmoud", newFirstNameAr: "إيمان", newLastNameAr: "محمود" }, { user: { id: "e1", role: "EMPLOYEE", companyId: "c1" } })
        expect(logged).toEqual([{
            action: "REQUEST_PROFILE_UPDATE", entityType: "USER", entityId: "e1", inTx: true, userId: "e1",
            details: { requestId: "profileUpdateRequest-new", oldName: "Eman Mahmod", newName: "Eman Mahmoud", newNameAr: "إيمان محمود" },
        }])
    })
})

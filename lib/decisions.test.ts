import { beforeEach, describe, it, expect, vi } from "vitest"
import { encodeGrants } from "./permissions/grants"
import { withGrants } from "./permissions/test-actors"
import { serializeAccess, type Bundle } from "./features/bundles"

/**
 * What waits for someone's own decision and what's overdue, counted in one
 * place for Home and the company reports (LATER_CHANGES_PLAN.md §7.74): each
 * queue only for whoever decides it, in a package that includes it, as far
 * as they may, and opening the list that holds what it counted.
 */

const state = vi.hoisted(() => ({
    asked: [] as { of: string; where?: any; args?: unknown[] }[],
    review: true,
    tasks: [] as unknown[],
    obligations: [] as unknown[],
    /** Of the tasks handed in, how many say when. */
    dated: 1,
    toReview: 2,
    none: false,
}))
vi.mock("@/lib/prisma", () => {
    const count = (of: string, answer: number) => ({ count: async ({ where }: { where: unknown }) => { state.asked.push({ of, where }); return state.none ? 0 : answer } })
    /** What a queue adds up to and since when, with what it was asked for. */
    const aggregate = (of: string, answer: object) => ({ aggregate: async ({ where }: { where: unknown }) => { state.asked.push({ of: `${of}.aggregate`, where }); return answer } })
    const since = (day: string) => ({ _min: { createdAt: new Date(`${day}T09:00:00Z`) } })
    return {
        prisma: {
            task: { ...count("task", 1), aggregate: async ({ where }: { where: unknown }) => {
                state.asked.push({ of: "task.aggregate", where })
                return { _count: { _all: 1, handedInAt: state.dated }, _min: { handedInAt: new Date("2026-12-20T09:00:00Z") } }
            }, findMany: async ({ where }: { where: unknown }) => { state.asked.push({ of: "task.findMany", where }); return state.tasks } },
            obligation: { findMany: async ({ where }: { where: unknown }) => { state.asked.push({ of: "obligation.findMany", where }); return state.obligations } },
            clientExpense: { ...count("clientExpense", 6), ...aggregate("clientExpense", { ...since("2026-12-22"), _sum: { amount: "800.50" } }) },
            clientFeeSchedule: { ...count("clientFeeSchedule", 7), ...aggregate("clientFeeSchedule", since("2026-12-21")) },
            faceReview: { ...count("faceReview", 8), ...aggregate("faceReview", since("2026-12-23")) },
            user: count("user", 3),
        },
    }
})
const answers = (of: string, answer: unknown) => async (...args: unknown[]) => { state.asked.push({ of, args }); return answer }
vi.mock("@/lib/requests/feed", () => ({ decidesRequests: () => state.review, waitingForReview: (...a: unknown[]) => answers("requests", state.none ? 0 : 4)(...a), waitingByKind: (...a: unknown[]) => answers("requests.kinds", { kinds: [{ kind: "dayOff", count: 3 }, { kind: "permission", count: 1 }], oldest: "2026-12-19" })(...a) }))
vi.mock("@/lib/services/obligation.service", () => ({ ObligationService: { waitingForApproval: (...a: unknown[]) => answers("obligationApprovals", state.none ? 0 : 2)(...a), longestForApproval: answers("obligationApprovals.longest", null) } }))
vi.mock("@/lib/services/task-request.service", () => ({ TaskRequestService: { waitingCount: (...a: unknown[]) => answers("taskRequests", state.none ? 0 : 3)(...a), toReview: async () => ({ count: state.toReview, oldest: null }) } }))
vi.mock("@/lib/services/expense.service", () => ({ ExpenseService: { waitingCount: (...a: unknown[]) => answers("expenses", state.none ? 0 : 5)(...a), waitingToApprove: answers("expenses.total", { total: 3250, oldest: null }) } }))
vi.mock("@/lib/services/rating.service", () => ({ RatingService: { waitingFor: (...a: unknown[]) => answers("ratings", state.none ? { tasks: 0, obligations: 0 } : { tasks: 9, obligations: 10 })(...a), longestWaiting: (...a: unknown[]) => answers("ratings.longest", null)(...a) } }))

const { decidesAnything, waitingForDecision, waitingInDetail, DECISION_KEYS } = await import("./services/decisions.service")
const { overdueFor, overduePeople } = await import("./services/overdue.service")
const { myWeek } = await import("./services/my-week.service")

const admin = { ...withGrants({ id: "a1", role: "ADMIN", companyId: "c1" }) }
const holding = (grants: Record<string, string>, bundles?: Bundle[]) => ({
    id: "u1", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants(grants as any),
    ...(bundles ? { featureAccess: serializeAccess({ unrestricted: false, bundles: new Set(bundles) }) } : {}),
})
const superAdmin = { id: "s1", role: "SUPER_ADMIN" }
const whereOf = (of: string) => state.asked.find(a => a.of === of)?.where

beforeEach(() => {
    state.asked = []
    state.review = true
    state.tasks = []
    state.obligations = []
    state.dated = 1
    state.toReview = 2
    state.none = false
})

describe("what waits for a decision", () => {
    it("is every queue, in the order it's shown, for someone who decides them all", async () => {
        const queues = await waitingForDecision(admin)
        expect(queues.map(q => q.key)).toEqual(DECISION_KEYS)
        expect(queues.map(q => q.count)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
        expect(Object.fromEntries(queues.map(q => [q.key, q.href]))).toEqual({
            taskReviews: "/dashboard/tasks?status=PENDING_CONFIRMATION",
            obligationApprovals: "/dashboard/obligations?status=PENDING_CONFIRMATION",
            taskRequests: "/dashboard/requests/task-requests?state=on_me",
            requests: "/dashboard/requests?tab=review&show=waiting",
            expenses: "/dashboard/costs?tab=expenses&status=WAITING",
            clientExpenses: "/dashboard/costs?tab=client-expenses&status=pending",
            clientFees: "/dashboard/costs?tab=client-expenses&fees=pending",
            facePhotos: "/dashboard/attendance?tab=face",
            taskRatings: "/dashboard/tasks?status=AWAITING_RATING",
            obligationRatings: "/dashboard/obligations?status=AWAITING_RATING",
        })
    })

    it("is only what each permission decides, and reads nothing else", async () => {
        state.review = false
        expect(await waitingForDecision(holding({ "tasks.view": "COMPANY", "expenses.add_own": "OWN" }))).toEqual([])
        expect(state.asked).toEqual([])
        const approver = await waitingForDecision(holding({ "expenses.approve": "TEAM" }))
        expect(approver.map(q => q.key)).toEqual(["expenses"])
        // What they may approve, not what they may only delete.
        expect(state.asked).toEqual([{ of: "expenses", args: [{ user: expect.objectContaining({ id: "u1" }) }, "c1", { decides: true }] }])
    })

    it("has the requests of whoever decides requests alone, who sees no one's tasks", async () => {
        const hr = await waitingForDecision(holding({ "dayoff.approve": "COMPANY" }))
        expect(hr).toEqual([{ key: "requests", count: 4, href: "/dashboard/requests?tab=review&show=waiting" }])
        // What they may decide, not what they only see (Codex on PR 605).
        expect(state.asked).toEqual([{ of: "requests", args: [expect.objectContaining({ id: "u1" }), null, { decides: true }] }])
    })

    it("has nothing of a module the package leaves out", async () => {
        state.review = false
        const grants = { "tasks.view": "COMPANY", "tasks.review": "COMPANY", "tasks.rate": "COMPANY", "expenses.approve": "COMPANY", "obligations.view": "COMPANY", "obligations.approve": "COMPANY" }
        expect(await waitingForDecision(holding(grants, ["HR"]))).toEqual([])
        expect(state.asked).toEqual([])
    })

    it("counts the tasks its reviewer may review: company-wide not their own, for a team their own among it", async () => {
        await waitingForDecision(holding({ "tasks.view": "COMPANY", "tasks.review": "COMPANY" }))
        const me = { some: { id: "u1" } }
        expect(whereOf("task")).toEqual({ companyId: "c1", status: "PENDING_CONFIRMATION", AND: [{ NOT: { OR: [{ assignees: me }, { formerAssignees: me }] } }] })
        state.asked = []
        const [reviews] = await waitingForDecision(holding({ "tasks.view": "TEAM", "tasks.review": "TEAM" }))
        expect(whereOf("task")).toEqual({ companyId: "c1", status: "PENDING_CONFIRMATION", AND: [{ assignees: { some: { OR: [{ teamLeaderId: "u1" }, { id: "u1" }] } } }] })
        expect(reviews.href).toBe("/dashboard/tasks?view=team&status=PENDING_CONFIRMATION")
    })

    it("counts the team's alone where Home has that, still not what a company-wide reviewer may not decide: their own (review on PR 615)", async () => {
        const me = { some: { id: "u1" } }
        const reviewer = holding({ "tasks.view": "COMPANY", "tasks.review": "COMPANY", "obligations.view": "COMPANY", "obligations.approve": "COMPANY" })
        const [reviews] = await waitingForDecision(reviewer, null, "TEAM")
        expect(whereOf("task")).toEqual({ companyId: "c1", status: "PENDING_CONFIRMATION", AND: [
            { assignees: { some: { OR: [{ teamLeaderId: "u1" }, { id: "u1" }] } } },
            { NOT: { OR: [{ assignees: me }, { formerAssignees: me }] } },
        ] })
        expect(reviews.href).toBe("/dashboard/tasks?view=team&status=PENDING_CONFIRMATION")
        // Each list that would show the company's opens on the team's too; one that reaches the team alone needs no telling.
        const hrefs = async (viewer: ReturnType<typeof holding>) => Object.fromEntries((await waitingForDecision(viewer, null, "TEAM")).map(q => [q.key, q.href]))
        const wide = { "expenses.approve": "COMPANY", "dayoff.approve": "COMPANY", "task_requests.approve": "COMPANY" }
        expect(await hrefs(holding(wide))).toEqual({
            taskRequests: "/dashboard/requests/task-requests?state=on_me&view=team",
            requests: "/dashboard/requests?tab=review&show=waiting&view=team",
            expenses: "/dashboard/costs?tab=expenses&status=WAITING&view=team",
        })
        expect(await hrefs(holding(Object.fromEntries(Object.keys(wide).map(p => [p, "TEAM"]))))).toEqual({
            taskRequests: "/dashboard/requests/task-requests?state=on_me",
            requests: "/dashboard/requests?tab=review&show=waiting",
            expenses: "/dashboard/costs?tab=expenses&status=WAITING",
        })
        // Obligations are asked for the team's, by who they really are.
        const [counted, self] = state.asked.find(a => a.of === "obligationApprovals")!.args as { grants: string }[]
        expect(counted.grants).not.toBe(reviewer.grants)
        expect(self.grants).toBe(reviewer.grants)
    })

    it("is the company the Super Admin looks at, with none to rate or approve as one of its people", async () => {
        const keys = (await waitingForDecision(superAdmin, "c2")).map(q => q.key)
        expect(keys).not.toContain("obligationApprovals")
        expect(keys).not.toContain("taskRatings")
        expect(whereOf("task")).toEqual({ companyId: "c2", status: "PENDING_CONFIRMATION" })
        expect(whereOf("clientExpense")).toEqual({ companyId: "c2", approvedAt: null })
        expect(state.asked.find(a => a.of === "requests")?.args?.[1]).toBe("c2")
        expect(await waitingForDecision(superAdmin)).toEqual([])
    })

    it("is never another company's, whatever is asked for", async () => {
        await waitingForDecision(admin, "c2")
        expect(whereOf("task").companyId).toBe("c1")
        expect(whereOf("faceReview")).toEqual({ companyId: "c1", status: "PENDING", userId: { not: "a1" } })
    })
})

describe("the same, in detail, for the company reports (§7.73)", () => {
    const detail = async () => Object.fromEntries((await waitingInDetail(admin, "Africa/Cairo")).map(({ key, ...rest }) => [key, rest]))

    it("has the same queues, numbers and lists as Home, but for task requests: only those to review", async () => {
        const home = await waitingForDecision(admin)
        const report = await waitingInDetail(admin, "Africa/Cairo")
        const plain = report.map(({ key, count, href }) => ({ key, count, href }))
        expect(plain.filter(q => q.key !== "taskRequests")).toEqual(home.filter(q => q.key !== "taskRequests"))
        expect(plain.find(q => q.key === "taskRequests")).toEqual({ key: "taskRequests", count: 2, href: "/dashboard/requests/task-requests?state=waiting" })
    })

    it("says since when, what it adds up to, and its kinds, of exactly what's counted", async () => {
        const queues = await detail()
        expect(queues.taskReviews.oldest).toEqual(new Date("2026-12-20T09:00:00Z"))
        expect(queues.expenses).toMatchObject({ count: 5, total: 3250 })
        expect(queues.clientExpenses).toMatchObject({ count: 6, total: 800.5, oldest: new Date("2026-12-22T09:00:00Z") })
        expect(queues.requests).toMatchObject({ count: 4, kinds: [{ kind: "dayOff", count: 3 }, { kind: "permission", count: 1 }], oldest: "2026-12-19" })
        // Since when, by the company's own day.
        expect(state.asked.find(a => a.of === "requests.kinds")!.args![2]).toBe("Africa/Cairo")
        for (const of of ["task", "clientExpense", "clientFeeSchedule", "faceReview"]) expect(whereOf(`${of}.aggregate`), of).toEqual(whereOf(of))
    })

    it("doesn't say since when where one of them has no date, as the oldest could be that one", async () => {
        state.dated = 0
        expect((await detail()).taskReviews.oldest).toBeNull()
    })

    it("reads nothing more of a queue with nothing waiting", async () => {
        state.none = true
        const report = await waitingInDetail(admin, "Africa/Cairo")
        expect(report.map(q => q.count)).toEqual(DECISION_KEYS.map(() => 0))
        expect(state.asked.filter(a => /[.]/.test(a.of))).toEqual([])
    })
})

describe("what's overdue", () => {
    const now = new Date("2026-12-24T10:00:00Z")
    const late = { status: { in: ["PENDING", "IN_PROGRESS"] }, OR: [{ extendedTo: null, deadline: { lt: now } }, { extendedTo: { lt: now } }] }
    const row = (id: string, deadline: string, extendedTo: string | null = null) => ({ id, title: id, deadline: new Date(deadline), extendedTo: extendedTo ? new Date(extendedTo) : null })

    it("is how many, the longest overdue first by the date that counts, and the lists' own filter", async () => {
        state.tasks = [row("b", "2026-12-20T10:00:00Z"), row("extended", "2026-12-01T10:00:00Z", "2026-12-23T10:00:00Z"), row("a", "2026-12-18T10:00:00Z"), row("c", "2026-12-21T10:00:00Z")]
        const { tasks, obligations } = await overdueFor(admin, null, 3, now)
        expect(tasks).toEqual({
            count: 4, href: "/dashboard/tasks?status=OVERDUE",
            oldest: [
                { id: "a", title: "a", due: new Date("2026-12-18T10:00:00Z") },
                { id: "b", title: "b", due: new Date("2026-12-20T10:00:00Z") },
                { id: "c", title: "c", due: new Date("2026-12-21T10:00:00Z") },
            ],
        })
        expect(obligations).toEqual({ count: 0, oldest: [], href: "/dashboard/obligations?status=OVERDUE" })
        expect(whereOf("task.findMany")).toEqual({ companyId: "c1", AND: [late] })
    })

    it("says whether anyone decides anything, reading nothing", () => {
        state.review = false
        expect(decidesAnything(admin, "c1")).toBe(true)
        expect(decidesAnything(holding({ "tasks.view": "COMPANY" }), "c1")).toBe(false)
        expect(state.asked).toEqual([])
    })

    it("reaches as far as each list does: the team's, or one's own", async () => {
        const leader = await overdueFor(holding({ "tasks.view": "TEAM", "obligations.view": "TEAM" }), null, 3, now)
        expect(whereOf("task.findMany").AND[0]).toEqual({ assignees: { some: { OR: [{ teamLeaderId: "u1" }, { id: "u1" }] } } })
        expect(leader.tasks!.href).toBe("/dashboard/tasks?view=team&status=OVERDUE")
        // The team's tab of Obligations is the team's alone.
        expect(whereOf("obligation.findMany").AND[0]).toEqual({ assignees: { some: { teamLeaderId: "u1" } } })
        expect(leader.obligations!.href).toBe("/dashboard/obligations?view=active&status=OVERDUE")
        state.asked = []
        await overdueFor(holding({ "dayoff.request": "OWN" }), null, 3, now)
        for (const of of ["task.findMany", "obligation.findMany"]) expect(whereOf(of).AND[0]).toEqual({ assignees: { some: { id: "u1" } } })
    })

    it("is with so many people, each once, over the same work", async () => {
        expect(await overduePeople(admin, now)).toBe(3)
        await overdueFor(admin, null, 3, now)
        expect(whereOf("user")).toEqual({ OR: [{ tasks: { some: whereOf("task.findMany") } }, { obligations: { some: whereOf("obligation.findMany") } }] })
        state.asked = []
        expect(await overduePeople(holding({ "tasks.view": "COMPANY" }, ["HR"]), now)).toBe(0)
        expect(state.asked).toEqual([])
    })

    it("is one's own alone on one's own Home, however far they see", async () => {
        const own = await overdueFor(holding({ "tasks.view": "COMPANY", "obligations.view": "COMPANY" }), null, 3, now, true)
        for (const of of ["task.findMany", "obligation.findMany"]) expect(whereOf(of).AND[0]).toEqual({ assignees: { some: { id: "u1" } } })
        expect(own.tasks!.href).toBe("/dashboard/tasks?employeeId=u1&status=OVERDUE")
        // Neither of the company's lists has a tab for one's own, so each is filtered to them.
        expect(own.obligations!.href).toBe("/dashboard/obligations?employeeId=u1&status=OVERDUE")
        const leader = await overdueFor(holding({ "tasks.view": "TEAM", "obligations.view": "TEAM" }), null, 3, now, true)
        expect(leader.obligations!.href).toBe("/dashboard/obligations?status=OVERDUE")
    })

    it("isn't read where the package leaves it out, nor without a company", async () => {
        expect(await overdueFor(holding({ "tasks.view": "COMPANY" }, ["HR"]), null, 3, now)).toEqual({ tasks: null, obligations: null })
        expect(await overdueFor(superAdmin, null, 3, now)).toEqual({ tasks: null, obligations: null })
        expect(state.asked).toEqual([])
    })
})

describe("one's own work this week", () => {
    const now = new Date("2026-12-24T10:00:00Z")
    const me = { assignees: { some: { id: "u1" } } }
    const row = (id: string, deadline: string, extendedTo: string | null = null) => ({ id, title: id, status: "PENDING", deadline: new Date(deadline), extendedTo: extendedTo ? new Date(extendedTo) : null })
    const cairo = { timeZone: "Africa/Cairo", now }

    it("is their tasks and obligations together, nearest first by the date that counts, to the end of the seventh day where they are", async () => {
        state.tasks = [row("later", "2026-12-28T10:00:00Z"), row("extended", "2026-12-01T10:00:00Z", "2026-12-26T10:00:00Z")]
        state.obligations = [row("first", "2026-12-24T12:00:00Z")]
        const week = await myWeek(holding({ "tasks.view": "COMPANY" }), { late: false, ...cairo })
        expect(week!.items.map(i => `${i.kind} ${i.id}`)).toEqual(["obligation first", "task extended", "task later"])
        expect(week!.items.every(i => !i.late)).toBe(true)
        // Today and the six days after it: Cairo's 31 December starts at 22:00 UTC the day before.
        const end = new Date("2026-12-30T22:00:00Z")
        const start = new Date("2026-12-23T22:00:00Z")
        const due = { OR: [{ extendedTo: null, deadline: { gte: start, lt: end } }, { extendedTo: { gte: start, lt: end } }] }
        expect(state.asked).toEqual([
            { of: "task.findMany", where: { ...me, AND: [{ ...due, status: { notIn: ["COMPLETED", "APPROVED", "AWAITING_RATING"] } }] } },
            // Never an archived or a rejected one, which nobody has anything left to do on.
            { of: "obligation.findMany", where: { ...me, AND: [{ ...due, status: { in: ["PENDING", "IN_PROGRESS", "PENDING_CONFIRMATION"] } }] } },
        ])
    })

    it("keeps what was due earlier today and waits for a decision, and leaves out what's overdue, said as overdue", async () => {
        state.tasks = [{ ...row("waiting", "2026-12-24T08:00:00Z"), status: "PENDING_CONFIRMATION" }, row("overdue", "2026-12-24T09:00:00Z")]
        const week = await myWeek(holding({}), { late: false, ...cairo })
        expect(week!.items.map(i => i.id)).toEqual(["waiting"])
        const manager = await myWeek(holding({}), { late: true, now: new Date("2026-12-24T08:30:00Z"), timeZone: cairo.timeZone })
        expect(manager!.items.filter(i => !i.late).map(i => i.id)).toEqual(["waiting", "overdue"])
    })

    it("starts with their three longest overdue, and says how many more, only where that's asked for", async () => {
        state.tasks = ["d", "b", "c", "a"].map(id => row(id, `2026-12-1${"abcd".indexOf(id)}T10:00:00Z`))
        const week = await myWeek(holding({}), { late: true, ...cairo })
        expect(week!.items.filter(i => i.late).map(i => i.id)).toEqual(["a", "b", "c"])
        expect(week!.moreLate).toBe(1)
        expect(state.asked).toHaveLength(4)
    })

    it("reads neither where the package has neither", async () => {
        expect(await myWeek(holding({}, ["HR"]), { late: true, ...cairo })).toBeNull()
        expect(state.asked).toEqual([])
    })
})

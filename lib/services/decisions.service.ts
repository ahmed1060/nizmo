import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { can, canCompanyWide, grantFor, type Actor } from "@/lib/permissions/can"
import type { Permission, Scope } from "@/lib/permissions/catalogue"
import { seenAt } from "@/lib/permissions/home"
import { sessionHasModule } from "@/lib/features/require"
import type { Module } from "@/lib/features/bundles"
import { and, assignedToTeamWhere } from "@/lib/team-scope"
import { DECISION_KEYS, type DecisionKey } from "@/lib/decisions"
import { mayApproveClientExpenses } from "@/lib/client-expenses"
import { mayApproveClientFees } from "@/lib/client-fees"
import { decidesRequests, waitingByKind, waitingForReview } from "@/lib/requests/feed"
import type { RequestKind } from "@/lib/requests/kinds"
import { WAITING_ON_ME } from "@/lib/task-request-values"
import { DEFAULT_TIME_ZONE } from "@/lib/time"
import { obligationsListHref, tasksListHref } from "@/lib/work-lists"
import { ExpenseService } from "./expense.service"
import { ObligationService } from "./obligation.service"
import { RatingService } from "./rating.service"
import { TaskRequestService } from "./task-request.service"
import { ofSeenClients } from "./client-visibility"

export { DECISION_KEYS, type DecisionKey }

/** One queue: how many wait in it, and the list that holds them. */
export type Decision = { key: DecisionKey; count: number; href: string }

/** A little more about a queue, for the company reports. */
export type DecisionDetail = {
    /** When the one that has waited longest came, a moment or a day ("2026-12-25"); null where that isn't known of every one. */
    oldest: Date | string | null
    /** What they add up to, where they're money. */
    total?: number
    /** How many of each kind, the most first, where a queue has several. */
    kinds?: { kind: RequestKind; count: number }[]
}

type Viewer = Actor & { id: string; role?: string | null; companyId?: string | null; featureAccess?: unknown }

/**
 * Tasks handed in that this person may review, as the review itself decides:
 * company-wide, everyone's but their own and those they were taken off; for
 * a team, the team's, their own among it. `self` is them as they are, where
 * `viewer` is counted for their team alone: who may not review their own still may not.
 */
function taskReviews(viewer: Viewer, companyId: string, self: Viewer): Prisma.TaskWhereInput {
    const where: Prisma.TaskWhereInput = { companyId, status: "PENDING_CONFIRMATION" }
    const me = { some: { id: viewer.id } }
    if (grantFor(viewer, "tasks.review") === "TEAM") and(where, assignedToTeamWhere(viewer.id))
    if (grantFor(self, "tasks.review") === "COMPANY") and(where, { NOT: { OR: [{ assignees: me }, { formerAssignees: me }] } })
    return where
}

/** The earliest of these, or null where any has no date, since the oldest could be that one. */
const earliest = ({ _count, _min }: { _count: { _all: number; handedInAt: number }; _min: { handedInAt: Date | null } }) =>
    _count.handedInAt === _count._all ? _min.handedInAt : null

type Queue = {
    key: DecisionKey
    mine: boolean
    count: () => Promise<number>
    href: string
    /** What decides how far its list reaches, for a list that shows a team's alone when asked to (`view=team`). */
    by?: readonly Permission[]
    /** What the company reports add; for a queue they count otherwise, their own count and list too. */
    detail: () => Promise<DecisionDetail & { count?: number; href?: string }>
}

/** Who decides each kind of request on To review (lib/requests/feed.ts). */
const REQUESTS_BY: readonly Permission[] = [
    "requests.review", "dayoff.approve", "attendance.approve_permissions", "attendance.approve_missions", "attendance.approve_overtime",
    "attendance.approve_devices", "attendance.correct", "tasks.extend", "obligations.extend",
    "profile_requests.review", "salary_advances.approve",
]

/**
 * The queues someone decides, each with how it's counted: nothing is read
 * here. `within` their team alone, as a role's Home may have it (§7.74).
 */
function queuesOf(self: Viewer, companyId?: string | null, { timeZone = DEFAULT_TIME_ZONE, within = "COMPANY" }: { timeZone?: string; within?: Scope } = {}): Queue[] {
    const viewer = seenAt(self, within)
    const superAdmin = viewer.role === "SUPER_ADMIN"
    const company = superAdmin ? companyId : viewer.companyId
    if (!company) return []
    const has = (module: Module) => sessionHasModule({ user: viewer }, module)
    const teamOnly = grantFor(viewer, "tasks.view") === "TEAM"

    // Someone in the company rates and approves obligations, never the Super
    // Admin. Tasks and obligations to rate are counted together.
    const ratesTasks = !superAdmin && has("TASKS") && !!grantFor(viewer, "tasks.rate")
    const ratesObligations = !superAdmin && has("OBLIGATIONS") && !!grantFor(viewer, "obligations.rate")
    let read: ReturnType<typeof RatingService.waitingFor> | undefined
    const ratings = () => read ??= RatingService.waitingFor(viewer)

    const clientExpenses: Prisma.ClientExpenseWhereInput = { companyId: company, approvedAt: null, ...ofSeenClients(viewer) }
    // An archived client's isn't approved until the client is back.
    const clientFees: Prisma.ClientFeeScheduleWhereInput = { companyId: company, approvedAt: null, rejectedAt: null, stoppedAt: null, client: { archivedAt: null, ...ofSeenClients(viewer).client } }
    // Never one's own.
    const facePhotos: Prisma.FaceReviewWhereInput = { companyId: company, status: "PENDING", ...(superAdmin ? {} : { userId: { not: viewer.id } }) }

    const queues: Queue[] = [
        {
            key: "taskReviews", mine: has("TASKS") && can(viewer, "tasks.review"),
            count: () => prisma.task.count({ where: taskReviews(viewer, company, self) }),
            detail: async () => ({
                oldest: earliest(await prisma.task.aggregate({ where: taskReviews(viewer, company, self), _count: { _all: true, handedInAt: true }, _min: { handedInAt: true } })),
            }),
            href: tasksListHref({ status: "PENDING_CONFIRMATION", teamOnly }),
        },
        {
            key: "obligationApprovals", mine: !superAdmin && has("OBLIGATIONS") && !!grantFor(viewer, "obligations.approve"),
            count: () => ObligationService.waitingForApproval(viewer as never, self as never),
            detail: async () => ({ oldest: await ObligationService.longestForApproval(viewer as never, self as never) }),
            href: obligationsListHref(viewer, "PENDING_CONFIRMATION"),
        },
        {
            // To review, or to make a task of: the count Task requests has in the side bar (§7.55).
            key: "taskRequests", mine: has("TASKS") && (can(viewer, "task_requests.approve") || can(viewer, "tasks.create")),
            count: () => TaskRequestService.waitingCount(viewer, company),
            // A report's are those to review alone: an approved one waits for whoever makes its task.
            detail: async () => ({ ...await TaskRequestService.toReview(viewer, company), href: "/dashboard/requests/task-requests?state=waiting" }),
            href: `/dashboard/requests/task-requests?state=${WAITING_ON_ME}`, by: ["task_requests.approve", "tasks.create"],
        },
        {
            // Every kind on To review, each by its own rule and package, less what they see there and can't decide.
            key: "requests", mine: decidesRequests(viewer),
            count: () => waitingForReview(viewer, superAdmin ? company : null, { decides: true }),
            detail: () => waitingByKind(viewer, superAdmin ? company : null, timeZone),
            href: "/dashboard/requests?tab=review&show=waiting", by: REQUESTS_BY,
        },
        {
            key: "expenses", mine: has("COSTS") && can(viewer, "expenses.approve"),
            count: () => ExpenseService.waitingCount({ user: viewer as never }, company, { decides: true }),
            detail: () => ExpenseService.waitingToApprove({ user: viewer as never }, company),
            href: "/dashboard/costs?tab=expenses&status=WAITING", by: ["expenses.approve"],
        },
        {
            key: "clientExpenses", mine: has("COSTS") && mayApproveClientExpenses(viewer),
            count: () => prisma.clientExpense.count({ where: clientExpenses }),
            detail: async () => {
                const { _min, _sum } = await prisma.clientExpense.aggregate({ where: clientExpenses, _min: { createdAt: true }, _sum: { amount: true } })
                return { oldest: _min.createdAt, total: Number(_sum.amount ?? 0) }
            },
            href: "/dashboard/costs?tab=client-expenses&status=pending",
        },
        {
            key: "clientFees", mine: has("COSTS") && mayApproveClientFees(viewer),
            count: () => prisma.clientFeeSchedule.count({ where: clientFees }),
            detail: async () => ({ oldest: (await prisma.clientFeeSchedule.aggregate({ where: clientFees, _min: { createdAt: true } }))._min.createdAt }),
            href: "/dashboard/costs?tab=client-expenses&fees=pending",
        },
        {
            key: "facePhotos", mine: has("ATTENDANCE") && canCompanyWide(viewer, "attendance.approve_face"),
            count: () => prisma.faceReview.count({ where: facePhotos }),
            detail: async () => ({ oldest: (await prisma.faceReview.aggregate({ where: facePhotos, _min: { createdAt: true } }))._min.createdAt }),
            href: "/dashboard/attendance?tab=face",
        },
        {
            key: "taskRatings", mine: ratesTasks, count: async () => (await ratings()).tasks,
            detail: async () => ({ oldest: await RatingService.longestWaiting(viewer, "TASK") }),
            href: tasksListHref({ status: "AWAITING_RATING", teamOnly }),
        },
        {
            key: "obligationRatings", mine: ratesObligations, count: async () => (await ratings()).obligations,
            detail: async () => ({ oldest: await RatingService.longestWaiting(viewer, "OBLIGATION") }),
            href: obligationsListHref(viewer, "AWAITING_RATING"),
        },
    ]
    // Counted for their team alone, a list that would show the company's opens on the team's too (review on PR 615).
    const narrowed = (p: Permission) => grantFor(viewer, p) !== grantFor(self, p)
    return queues.filter(q => q.mine).map(q => q.by?.some(narrowed) ? { ...q, href: `${q.href}${q.href.includes("?") ? "&" : "?"}view=team` } : q)
}

/** Whether they decide anything at all, in what the company's package includes: nothing is read. */
export const decidesAnything = (viewer: Viewer, companyId?: string | null): boolean => queuesOf(viewer, companyId).length > 0

/**
 * Everything that waits for someone's own decision, counted once for every
 * place that says it: Home's Needs your decision (LATER_CHANGES_PLAN.md
 * §7.74) and the company reports' (§7.73), so no two can disagree.
 *
 * A queue is here only for whoever may decide what's in it, in a company
 * whose package includes it; nothing is read for anyone else's. One with none
 * waiting is here with 0, for whoever shows them to leave out. `companyId` is
 * the company the Super Admin looks at; anyone else's is always their own.
 * `within` their team counts only what's their team's of what they may decide.
 */
export async function waitingForDecision(viewer: Viewer, companyId?: string | null, within: Scope = "COMPANY"): Promise<Decision[]> {
    return Promise.all(queuesOf(viewer, companyId, { within }).map(async ({ key, count, href }) => ({ key, count: await count(), href })))
}

/**
 * The same queues with a little more about each, for the company reports
 * (§7.73): how long the oldest has waited, what it adds up to, and its kinds.
 * An empty queue has nothing more read for it. Task requests are only those
 * waiting for a review, where Home also counts the approved ones waiting for
 * their task to be made.
 */
export async function waitingInDetail(viewer: Viewer, timeZone: string): Promise<(Decision & DecisionDetail)[]> {
    return Promise.all(queuesOf(viewer, null, { timeZone }).map(async ({ key, count, href, detail }) => {
        const waiting = await count()
        return { key, count: waiting, href, ...(waiting > 0 ? await detail() : { oldest: null }) }
    }))
}

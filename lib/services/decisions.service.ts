import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { can, canCompanyWide, grantFor, type Actor } from "@/lib/permissions/can"
import { sessionHasModule } from "@/lib/features/require"
import type { Module } from "@/lib/features/bundles"
import { and, assignedToTeamWhere } from "@/lib/team-scope"
import { mayApproveClientExpenses } from "@/lib/client-expenses"
import { mayApproveClientFees } from "@/lib/client-fees"
import { decidesRequests, waitingForReview } from "@/lib/requests/feed"
import { obligationsListHref, tasksListHref } from "@/lib/work-lists"
import { ExpenseService } from "./expense.service"
import { ObligationService } from "./obligation.service"
import { RatingService } from "./rating.service"
import { TaskRequestService } from "./task-request.service"

/** What can wait for someone's decision, in the order it's shown. */
export const DECISION_KEYS = [
    "taskReviews", "obligationApprovals", "taskRequests", "requests", "expenses", "clientExpenses", "clientFees",
    "facePhotos", "taskRatings", "obligationRatings",
] as const
export type DecisionKey = typeof DECISION_KEYS[number]

/** One queue: how many wait in it, and the list that holds them. */
export type Decision = { key: DecisionKey; count: number; href: string }

type Viewer = Actor & { id: string; role?: string | null; companyId?: string | null; featureAccess?: unknown }

/**
 * Tasks handed in that this person may review, as the review itself decides:
 * company-wide, everyone's but their own and those they were taken off; for
 * a team, the team's, their own among it.
 */
function taskReviews(viewer: Viewer, companyId: string): Promise<number> {
    const scope = grantFor(viewer, "tasks.review")
    const where: Prisma.TaskWhereInput = { companyId, status: "PENDING_CONFIRMATION" }
    const me = { some: { id: viewer.id } }
    if (scope === "TEAM") and(where, assignedToTeamWhere(viewer.id))
    else if (scope === "COMPANY") and(where, { NOT: { OR: [{ assignees: me }, { formerAssignees: me }] } })
    return prisma.task.count({ where })
}

/**
 * Everything that waits for someone's own decision, counted once for every
 * place that says it: Home's Needs your decision (LATER_CHANGES_PLAN.md
 * §7.74) and the company reports' (§7.73), so no two can disagree.
 *
 * A queue is here only for whoever may decide what's in it, in a company
 * whose package includes it; nothing is read for anyone else's. One with none
 * waiting is here with 0, for whoever shows them to leave out. `companyId` is
 * the company the Super Admin looks at; anyone else's is always their own.
 */
export async function waitingForDecision(viewer: Viewer, companyId?: string | null): Promise<Decision[]> {
    const superAdmin = viewer.role === "SUPER_ADMIN"
    const company = superAdmin ? companyId : viewer.companyId
    if (!company) return []
    const has = (module: Module) => sessionHasModule({ user: viewer }, module)
    const teamOnly = grantFor(viewer, "tasks.view") === "TEAM"

    // Someone in the company rates and approves obligations, never the Super
    // Admin. Tasks and obligations to rate are counted together.
    const ratesTasks = !superAdmin && has("TASKS") && !!grantFor(viewer, "tasks.rate")
    const ratesObligations = !superAdmin && has("OBLIGATIONS") && !!grantFor(viewer, "obligations.rate")
    const ratings = ratesTasks || ratesObligations ? RatingService.waitingFor(viewer) : Promise.resolve({ tasks: 0, obligations: 0 })

    const queues: { key: DecisionKey; mine: boolean; count: () => Promise<number>; href: string }[] = [
        {
            key: "taskReviews", mine: has("TASKS") && can(viewer, "tasks.review"),
            count: () => taskReviews(viewer, company),
            href: tasksListHref({ status: "PENDING_CONFIRMATION", teamOnly }),
        },
        {
            key: "obligationApprovals", mine: !superAdmin && has("OBLIGATIONS") && !!grantFor(viewer, "obligations.approve"),
            count: () => ObligationService.waitingForApproval(viewer as never),
            href: obligationsListHref(viewer, "PENDING_CONFIRMATION"),
        },
        {
            // To review, or to make a task of: the count Task requests has in the side bar (§7.55).
            key: "taskRequests", mine: has("TASKS") && (can(viewer, "task_requests.approve") || can(viewer, "tasks.create")),
            count: () => TaskRequestService.waitingCount(viewer, company),
            href: "/dashboard/requests/task-requests",
        },
        {
            // Every kind on To review, each by its own rule and package, less what they see there and can't decide.
            key: "requests", mine: decidesRequests(viewer),
            count: () => waitingForReview(viewer, superAdmin ? company : null, { decides: true }),
            href: "/dashboard/requests?tab=review&show=waiting",
        },
        {
            key: "expenses", mine: has("COSTS") && can(viewer, "expenses.approve"),
            count: () => ExpenseService.waitingCount({ user: viewer as never }, company, { decides: true }),
            href: "/dashboard/costs?tab=expenses&status=WAITING",
        },
        {
            key: "clientExpenses", mine: has("COSTS") && mayApproveClientExpenses(viewer),
            count: () => prisma.clientExpense.count({ where: { companyId: company, approvedAt: null } }),
            href: "/dashboard/costs?tab=client-expenses&status=pending",
        },
        {
            // An archived client's isn't approved until the client is back.
            key: "clientFees", mine: has("COSTS") && mayApproveClientFees(viewer),
            count: () => prisma.clientFeeSchedule.count({ where: { companyId: company, approvedAt: null, rejectedAt: null, stoppedAt: null, client: { archivedAt: null } } }),
            href: "/dashboard/costs?tab=client-expenses",
        },
        {
            // Never one's own.
            key: "facePhotos", mine: has("ATTENDANCE") && canCompanyWide(viewer, "attendance.approve_face"),
            count: () => prisma.faceReview.count({ where: { companyId: company, status: "PENDING", ...(superAdmin ? {} : { userId: { not: viewer.id } }) } }),
            href: "/dashboard/attendance?tab=face",
        },
        {
            key: "taskRatings", mine: ratesTasks, count: async () => (await ratings).tasks,
            href: tasksListHref({ status: "AWAITING_RATING", teamOnly }),
        },
        {
            key: "obligationRatings", mine: ratesObligations, count: async () => (await ratings).obligations,
            href: obligationsListHref(viewer, "AWAITING_RATING"),
        },
    ]
    return Promise.all(queues.filter(q => q.mine).map(async ({ key, count, href }) => ({ key, count: await count(), href })))
}

import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { verifyResourceAccess } from "@/lib/security"
import AccessDenied from "@/components/AccessDenied"
import { accountRefusal } from "@/lib/account-refusal"
import TaskDetailClient, { TaskNotFound } from "./client"
import { can } from '@/lib/permissions/can'
import { shapeTask } from '@/lib/permissions/shape'
import type { CostRow } from '@/lib/task-costs'
import { RatingService } from '@/lib/services/rating.service'

export default async function TaskDetailPage(props: { params: Promise<{ id: string }> }) {
    // Next 15 hands a page its dynamic segments and query string as
    // promises rather than plain objects, so they are awaited here and
    // the rest of the function reads them exactly as it did before.
    const params = await props.params

    const session = await getServerSession(authOptions)
    // Refused as the APIs refuse it: suspended, archived, banned, lapsed or under
    // maintenance, before anything is read (found after PR 139).
    if (accountRefusal(session?.user ?? {})) return <AccessDenied />
    const task = await prisma.task.findUnique({
        where: { id: params.id },
        include: {
            // Select, not `assignees: true` — the latter fetches every User
            // column (password hash, salary, plainPasswordEnc historically)
            // straight into the Server->Client RSC payload. Only pick what
            // this page's client component actually renders.
            // Each name in Arabic too, for the page's language (PR 413).
            assignees: {
                select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, status: true, role: true, teamLeaderId: true }
            },
            // In Arabic too, for Edit details' client picker (PR 412).
            client: { select: { name: true, nameAr: true } },
            // Where it's done (CLIENTS_PLAN.md §2.3): its name and pin as they
            // are now, a pin corrected since included. A task from before
            // locations has none, and shows its own text.
            place: { select: { name: true, latitude: true, longitude: true, client: { select: { name: true, nameAr: true } } } },
            // Its costs, each with its description (CLIENTS_PLAN.md §4.4, §4.5).
            costs: { select: { id: true, amount: true, description: true, authorId: true, authorName: true, receiptUrl: true, fromAdvance: true, createdAt: true, reimbursement: { select: { status: true } } } },
            // Whether its company names costs from the saved list only
            // (CLIENTS_PLAN.md §6.9), for Add cost, with the task: asked
            // after the page came, a cost added first wasn't checked.
            // Its clock, for the extend dialog's new date (§7.34, 34a-2).
            company: { select: { costNamesFromListOnly: true, timezone: true, reimbursementMethods: true } },
        }
    })

    if (!task) return <TaskNotFound />

    // Company isolation — without this, any logged-in user who knows (or
    // guesses/enumerates) a task ID from another company can view it, since
    // the fetch above has no company scoping of its own.
    const hasAccess = await verifyResourceAccess(session, task.id, 'TASK')
    if (!hasAccess) return <AccessDenied />

    const userId = (session?.user as any)?.id
    const userRole = (session?.user as any)?.role
    const isAssigned = task.assignees?.some((a: any) => a.id === userId)

    // Auto-update status to IN_PROGRESS if viewed by an assignee
    if (task.status === 'PENDING' && isAssigned) {
        await prisma.task.update({
            where: { id: task.id },
            data: { status: 'IN_PROGRESS' }
        })
        task.status = 'IN_PROGRESS' // Update local object for rendering
    }

    // Fetch creator details. Task.createdBy has been null-for-Super-Admin
    // since this feature shipped (the FK only targets User) — that's the
    // only reason it's ever null, so `null` here unambiguously means
    // "created by a Super Admin," not "we don't know." The client component
    // renders that case as a localized "Super Admin" label instead of the
    // literal name lookup below, which only runs for a real User id. Their
    // names in both languages, for the page's (PR 413).
    const creator = task.createdBy
        ? await prisma.user.findUnique({
            where: { id: task.createdBy },
            select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true }
        })
        : null

    // Someone who does not see others' tasks, looking at one they are not on.
    const viewer = (session?.user ?? { role: null }) as any
    const seesOthersTasks = can(viewer, 'tasks.view')
    const isRestricted = !seesOthersTasks && !isAssigned

    // What each assignee is paid: all of it for someone who sees others'
    // tasks, only their own line for anybody else. shapeTask is the one rule,
    // shared with the task list and the task routes — the whole map used to be
    // serialised into the page, so any assignee could read the others' rates
    // out of the source.
    const visibleMemberCosts = shapeTask(viewer, { memberCosts: (task as any).memberCosts }).memberCosts

    // totalCost is a Prisma.Decimal (F-07) — Server Components can only pass
    // plain serializable values to Client Components.
    const serializedTask = {
        ...task,
        totalCost: Number(task.totalCost),
        fees: Number(task.fees),
        expectedCost: Number(task.expectedCost),
        memberCosts: visibleMemberCosts,
        costs: task.costs.map((c): CostRow => ({ ...c, amount: Number(c.amount), fromAdvance: Number(c.fromAdvance), createdAt: c.createdAt.toISOString() })),
    }

    // One of this person's requests for more time on it waits: no asking again meanwhile (§7.34, 34b-2).
    const id = task.id
    const moreTimeAsked = !!session && (await prisma.deadlineRequest.count({ where: { taskId: id, userId: session.user.id, status: "PENDING" } })) > 0

    // eslint-disable-next-line react-hooks/purity -- server-rendered once per request
    const now = Date.now()
    return <TaskDetailClient
        task={serializedTask}
        now={now}
        userRole={userRole}
        userId={userId}
        creator={creator}
        currentUserName={(session?.user as any)?.name}
        isRestricted={isRestricted}
        costNamesFromList={!!task.company?.costNamesFromListOnly}
        // Its rating as this person may see it (LATER_CHANGES_PLAN.md §7.6).
        rating={viewer.id ? await RatingService.pageFor('TASK', task.id, viewer) : null}
        moreTimeAsked={moreTimeAsked}
    />
}

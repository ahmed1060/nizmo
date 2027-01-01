import type { Prisma } from "@prisma/client"
import NestedTaskPage from "./NestedTaskPage"
import { mayAddNestedTask, mayFinishNestedTask, mayViewNestedTask, reachesAsFormer } from "@/lib/nested-task-access"
import { isApproved, shownStatus } from "@/lib/rating"
import { getServerSession, type Session } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { isTeamWork, verifyResourceAccess } from "@/lib/security"
import { scopesToTeam } from "@/lib/team-scope"
import AccessDenied from "@/components/AccessDenied"
import { accountRefusal } from "@/lib/account-refusal"
import TaskDetailClient, { TaskNotFound } from "./client"
import { can } from '@/lib/permissions/can'
import { shapeTask } from '@/lib/permissions/shape'
import type { CostRow } from '@/lib/task-costs'
import { arabicNames } from "@/lib/names/arabic"
import { RatingService } from '@/lib/services/rating.service'
import { RecordService } from '@/lib/services/record.service'
import { TaskLocationWatchService } from '@/lib/services/task-location-watch.service'

const taskDetails = {
    // Select, not `assignees: true` — the latter fetches every User
    // column (password hash, salary, plainPasswordEnc historically)
    // straight into the Server->Client RSC payload. Only pick what
    // this page's client component actually renders.
    // Each name in Arabic too, for the page's language (PR 413).
    assignees: {
        select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, status: true, role: true, teamLeaderId: true }
    },
    // Those taken off it in a transfer (task transfer in place): their
    // shares are still settled one by one on it.
    formerAssignees: {
        select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, status: true, role: true, teamLeaderId: true }
    },
    // In Arabic too, for Edit details' client picker (PR 412).
    client: { select: { name: true, nameAr: true, archivedAt: true } },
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
    company: { select: { costNamesFromListOnly: true, timezone: true, reimbursementMethods: true, taskRatingOptional: true } },
    // The record it renews (LATER_CHANGES_PLAN.md §7.62), for the hand-in that renews it.
    record: { select: { content: true, section: { select: { kind: true } } } },
} satisfies Prisma.TaskInclude

/** Who wrote a line of its log, where it keeps their id. */
const authorIdOf = (line: Prisma.JsonValue) =>
    line && typeof line === "object" && !Array.isArray(line) && typeof line.authorId === "string" ? line.authorId : null

type TaskWithDetails = Prisma.TaskGetPayload<{ include: typeof taskDetails }>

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
        include: taskDetails,
    })

    if (!task) return <TaskNotFound />

    // Company isolation — without this, any logged-in user who knows (or
    // guesses/enumerates) a task ID from another company can view it, since
    // the fetch above has no company scoping of its own.
    // Someone taken off it in a transfer reaches it here as everywhere, and
    // so does their team leader who reviews them, to see and decide their
    // part, wherever the task has gone: the page only, read-only for them.
    const hasAccess = await verifyResourceAccess(session, task.id, 'TASK')
        || (!!session?.user && reachesAsFormer(session.user as any, task))
    if (!hasAccess) return <AccessDenied />

    if (!session?.user) return <AccessDenied />
    const originalId = task.nestedUnderTaskId ?? task.id
    const members = await prisma.task.findMany({
        where: { nestedUnderTaskId: originalId, companyId: task.companyId },
        include: taskDetails,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    })
    // eslint-disable-next-line react-hooks/purity -- calculated on the server per request
    const now = Date.now()
    const grouped = !!task.nestedUnderTaskId || members.length > 0
    const viewer = session.user
    // Someone taken off a task in the group, or their leader who reviews
    // it, reaches that task only, never the rest of the group.
    const mayView = (item: typeof task) => mayViewNestedTask(viewer, item) || reachesAsFormer(viewer, item)
    if (grouped && !mayView(task)) return <AccessDenied />
    const original = task.nestedUnderTaskId
        ? await prisma.task.findUnique({ where: { id: originalId }, include: taskDetails })
        : task
    if (!original || original.companyId !== task.companyId || original.nestedUnderTaskId) return <TaskNotFound />

    const all = [original, ...members]
    const visible = grouped ? all.filter(mayView) : [task]
    const seesOriginal = visible.some(item => item.id === originalId)
    const canSeeAll = visible.length === all.length
    const hasFinished = !!original.nestedFinishedAt
    const mayFinish = grouped && !hasFinished && canSeeAll && all.every(item => mayFinishNestedTask(viewer, item))
    const addTo = !hasFinished && original.companyId && seesOriginal && mayAddNestedTask(viewer, original)
        ? { id: originalId, companyId: original.companyId, client: can(viewer, "clients.view") && original.clientId && original.client && !original.client.archivedAt
            ? { id: original.clientId, name: original.client.name, nameAr: original.client.nameAr } : null }
        : null

    // Open assigned tasks before rendering so their cards and details use the same status.
    const openedTasks = await Promise.all(visible.map(item => openAssignedTask(item, viewer.id)))
    return <NestedTaskPage standalone={!grouped} viewed={params.id === originalId ? null : params.id} original={grouped && seesOriginal ? {
        id: originalId, title: original.title, createdAt: original.createdAt.toISOString(),
        finishedAt: original.nestedFinishedAt?.toISOString() ?? null,
    } : null}
        tasks={openedTasks.map(item => ({
            id: item.id, title: item.title, status: shownStatus(item, item.company?.taskRatingOptional), original: item.id === originalId, mine: item.assignees.some(person => person.id === viewer.id),
            content: <TaskOnPage task={item} session={session} now={now} nested={grouped ? {
                finished: hasFinished,
                original: item.id === originalId,
                originalHref: seesOriginal ? `/dashboard/tasks/${originalId}` : undefined,
            } : undefined} />,
        }))}
        addTo={addTo} mayFinish={mayFinish}
        approvalsNeeded={grouped && canSeeAll ? openedTasks.filter(item => !isApproved(item.status)).length : null} />
}

async function openAssignedTask(task: TaskWithDetails, userId: string): Promise<TaskWithDetails> {
    if (task.status !== "PENDING" || !task.assignees.some(person => person.id === userId)) return task

    const opened = await prisma.task.updateMany({
        where: { id: task.id, status: "PENDING", assignees: { some: { id: userId } } },
        data: { status: "IN_PROGRESS" },
    })
    if (opened.count) return { ...task, status: "IN_PROGRESS" }

    // A concurrent view or other action may already have changed the status.
    const current = await prisma.task.findUnique({ where: { id: task.id }, select: { status: true } })
    return current ? { ...task, status: current.status } : task
}

async function TaskOnPage({ task, session, now, nested }: {
    task: TaskWithDetails
    session: Session
    now: number
    nested?: { finished: boolean; originalHref?: string; original: boolean }
}) {
    const userId = (session?.user as any)?.id
    const userRole = (session?.user as any)?.role
    const isAssigned = task.assignees?.some((a: any) => a.id === userId)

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
    // Someone taken off it in a transfer keeps a read-only view of it, as
    // someone not on it does, unless they see it anyway: company-wide, or
    // on their team (task transfer in place).
    const isFormer = !isAssigned && task.formerAssignees.some(person => person.id === userId)
    const reachesByTeam = scopesToTeam(viewer, 'tasks.view') ? isTeamWork(task.assignees, userId) : seesOthersTasks
    const isRestricted = (!seesOthersTasks && !isAssigned) || (!isAssigned && !reachesByTeam && reachesAsFormer(viewer, task))

    // What each assignee is paid: all of it for someone who sees others'
    // tasks, only their own line for anybody else. shapeTask is the one rule,
    // shared with the task list and the task routes — the whole map used to be
    // serialised into the page, so any assignee could read the others' rates
    // out of the source.
    const visibleMemberCosts = shapeTask(viewer, { memberCosts: (task as any).memberCosts }).memberCosts

    // Whoever wrote its costs and its log, in Arabic too, by the ids beside
    // their names; the viewer's own, for what they add while it's open.
    const authorsInArabic = await arabicNames(prisma, task.companyId, [
        userId, ...task.costs.map(c => c.authorId), ...(Array.isArray(task.comments) ? task.comments : []).map(authorIdOf),
    ])

    // totalCost is a Prisma.Decimal (F-07) — Server Components can only pass
    // plain serializable values to Client Components.
    const serializedTask = {
        ...task,
        record: undefined,
        // Only for whoever may renew it, whose hand-in asks for a file or its text by what its section holds (CLIENTS_PLAN.md §9.1).
        renews: task.record && task.recordId && await RecordService.mayRenew({ user: viewer }, task.companyId, task.recordId) ? { kind: task.record.section.kind, content: task.record.content } : null,
        nestedUnderTaskId: undefined,
        nestedFinishedAt: undefined,
        totalCost: Number(task.totalCost),
        fees: Number(task.fees),
        expectedCost: Number(task.expectedCost),
        memberCosts: visibleMemberCosts,
        costs: task.costs.map((c): CostRow => ({ ...c, authorNameAr: authorsInArabic.get(c.authorId ?? '') ?? null, amount: Number(c.amount), fromAdvance: Number(c.fromAdvance), createdAt: c.createdAt.toISOString() })),
    }

    // One of this person's requests for more time on it waits: no asking again meanwhile (§7.34, 34b-2).
    const id = task.id
    const moreTimeAsked = !!session && (await prisma.deadlineRequest.count({ where: { taskId: id, userId: session.user.id, status: "PENDING" } })) > 0

    // One mark beside each of its locations, for whoever reviews it, as its
    // locations route asks; nobody is sent any while they're hidden (§7.83).
    const hasLocations = Array.isArray(task.comments) && task.comments.some((c: any) => c?.type === 'LOCATION_ADDED')
    const locationMarks = hasLocations && can(viewer, 'tasks.review') && await verifyResourceAccess(session, id, 'TASK', 'tasks.review')
        ? await TaskLocationWatchService.marksOn(id, userId) : null

    return <TaskDetailClient
        task={serializedTask}
        now={now}
        userRole={userRole}
        userId={userId}
        creator={creator}
        currentUserName={(session?.user as any)?.name}
        isRestricted={isRestricted}
        isFormer={isFormer}
        costNamesFromList={!!task.company?.costNamesFromListOnly}
        // Its rating as this person may see it (LATER_CHANGES_PLAN.md §7.6).
        rating={viewer.id ? await RatingService.pageFor('TASK', task.id, viewer) : null}
        moreTimeAsked={moreTimeAsked}
        authorsAr={Object.fromEntries(authorsInArabic)}
        locationMarks={locationMarks}
        nested={nested}
    />
}

import type { Prisma, PrismaClient } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { holdersOf } from "@/lib/permissions/holders"
import { noticeRow } from "@/lib/notice-row"
import type { NoticeKey, NoticeParam } from "@/lib/notice"
import type { WorkKind } from "./rating.service"

/**
 * Who hears about a task or an obligation at the points the bell used to stay
 * quiet: whoever may review a task handed in, and whoever may rate work
 * waiting for its rating, told when it starts waiting and reminded once if
 * it's still waiting two days on.
 *
 * Rate later's morning reminder (RatingService.remind) is one person's own
 * ask; this is everyone who may rate it, asked or not, so it still holds once
 * Rate later is gone (PR 548).
 */

type Db = Prisma.TransactionClient | PrismaClient

type Person = { id: string; teamLeaderId: string | null }
type Work = { id: string; title: string; companyId: string | null; assignees: Person[] }

const RATE = { TASK: "tasks.rate", OBLIGATION: "obligations.rate" } as const

/** Only people still with the company are told: not a removed or archived account. */
const STILL_HERE = { status: { notIn: ["DELETED", "ARCHIVED"] as ("DELETED" | "ARCHIVED")[] } }

/** How long work waits after its raters were told before they're reminded, once. */
export const REMIND_AFTER_MS = 2 * 24 * 60 * 60 * 1000

export const waitingType = (kind: WorkKind) => `${kind}_RATING_WAITING`
export const reminderType = (kind: WorkKind) => `${kind}_RATING_REMINDER`

/** The one Team Leader every person on it shares, or null. */
function sharedLeader(people: Person[]): string | null {
    const leaders = new Set(people.map(p => p.teamLeaderId))
    const [only] = [...leaders]
    return leaders.size === 1 && only ? only : null
}

/**
 * Whoever may review a task handed in: who made it, the company's holders of
 * Review tasks for the company who aren't on it (who may not review their
 * own), and the Team Leaders of those on it who hold it for their team. As
 * obligations find their approvers (approversOf). Never the Super Admin.
 * Before this only who made it was told, and nobody when the Super Admin had.
 */
export async function taskReviewersOf(db: Db, task: { companyId: string | null; createdBy: string | null; assignees: Person[] }): Promise<string[]> {
    const ids = new Set<string>(task.createdBy ? [task.createdBy] : [])
    if (task.companyId) {
        const leaders = [...new Set(task.assignees.map(p => p.teamLeaderId).filter((id): id is string => !!id))]
        const rows = await db.user.findMany({
            where: {
                companyId: task.companyId,
                ...STILL_HERE,
                OR: [
                    { AND: [holdersOf("tasks.review", "COMPANY"), { id: { notIn: task.assignees.map(p => p.id) } }] },
                    ...(leaders.length > 0 ? [{ id: { in: leaders }, ...holdersOf("tasks.review", "TEAM") }] : []),
                ],
            },
            select: { id: true },
        })
        for (const r of rows) ids.add(r.id)
    }
    return [...ids]
}

/**
 * Tells whoever may review the task that it's handed in, but not whoever
 * handed it in. `taskId` is what the notice opens.
 */
export async function tellTaskReviewers(db: Db, taskId: string, actorId: string | null, key: NoticeKey, params: Record<string, NoticeParam>) {
    const task = await db.task.findUnique({
        where: { id: taskId },
        select: { companyId: true, createdBy: true, assignees: { select: { id: true, teamLeaderId: true } } },
    })
    if (!task) return
    const told = (await taskReviewersOf(db, task)).filter(id => id !== actorId)
    if (told.length === 0) return
    const row = noticeRow({ key, params })
    await db.notification.createMany({ data: told.map(userId => ({ userId, type: "TASK_SUBMITTED", ...row, relatedId: taskId })) })
}

/**
 * Whoever may rate the work, as lib/rating.ts's mayRate decides it, asked of
 * the database: the company's holders of Rate tasks (or obligations) for the
 * company, and, when everyone on it shares one Team Leader, that leader if
 * they hold it for their team. Never anyone on it, and never the Super Admin,
 * who isn't one of the company's people.
 */
export async function ratersOf(db: Db, kind: WorkKind, work: { companyId: string | null; assignees: Person[] }, cache?: Map<string, string[]>): Promise<string[]> {
    if (!work.companyId || work.assignees.length === 0) return []
    const leader = sharedLeader(work.assignees)
    const key = `${work.companyId}|${leader ?? ""}`
    let found = cache?.get(key)
    if (!found) {
        const permission = RATE[kind]
        const rows = await db.user.findMany({
            where: {
                companyId: work.companyId,
                ...STILL_HERE,
                OR: [holdersOf(permission, "COMPANY"), ...(leader ? [{ id: leader, ...holdersOf(permission, "TEAM") }] : [])],
            },
            select: { id: true },
        })
        found = rows.map(r => r.id)
        cache?.set(key, found)
    }
    const on = new Set(work.assignees.map(p => p.id))
    return found.filter(id => !on.has(id))
}

function waitingRow(kind: WorkKind, work: Work, userId: string, reminder: boolean) {
    const key: NoticeKey = reminder
        ? (kind === "TASK" ? "notice_task_rating_reminder" : "notice_obligation_rating_reminder")
        : (kind === "TASK" ? "notice_task_rating_waiting" : "notice_obligation_rating_waiting")
    return { userId, type: reminder ? reminderType(kind) : waitingType(kind), ...noticeRow({ key, params: { title: work.title } }), relatedId: work.id }
}

/**
 * Work that has just started waiting for its rating: whoever may rate it is
 * told, but not whoever approved it, who has its rating card in front of them.
 */
export async function tellRatersWaiting(db: Db, kind: WorkKind, work: Work, actorId: string | null) {
    const raters = (await ratersOf(db, kind, work)).filter(id => id !== actorId)
    if (raters.length === 0) return
    await db.notification.createMany({ data: raters.map(id => waitingRow(kind, work, id, false)) })
}

/**
 * The morning's sweep, with Rate later's reminders: for everything waiting
 * for its rating, each person who may rate it and hasn't been told is told,
 * as work paid for after it was approved starts waiting without anyone
 * deciding it; and whoever was told two days ago or more, and hasn't been
 * reminded since, is reminded once. How many were sent.
 */
export async function sweepRatingsWaiting(now = new Date(), db: PrismaClient = prisma): Promise<number> {
    let sent = 0
    for (const kind of ["TASK", "OBLIGATION"] as const) {
        const select = { id: true, title: true, companyId: true, assignees: { select: { id: true, teamLeaderId: true } } } as const
        const where = { status: "AWAITING_RATING" as const, companyId: { not: null } }
        const works: Work[] = kind === "TASK"
            ? await db.task.findMany({ where, select })
            : await db.obligation.findMany({ where, select })
        if (works.length === 0) continue

        const told = await db.notification.findMany({
            where: { type: { in: [waitingType(kind), reminderType(kind)] }, relatedId: { in: works.map(w => w.id) }, userId: { not: null } },
            select: { userId: true, type: true, relatedId: true, createdAt: true },
        })
        const history = new Map<string, { waiting: Date | null; reminded: Date | null }>()
        for (const n of told) {
            const k = `${n.userId}|${n.relatedId}`
            const h = history.get(k) ?? { waiting: null, reminded: null }
            if (n.type === waitingType(kind)) { if (!h.waiting || n.createdAt > h.waiting) h.waiting = n.createdAt }
            else if (!h.reminded || n.createdAt > h.reminded) h.reminded = n.createdAt
            history.set(k, h)
        }

        const cache = new Map<string, string[]>()
        const rows: ReturnType<typeof waitingRow>[] = []
        for (const work of works) {
            for (const userId of await ratersOf(db, kind, work, cache)) {
                const h = history.get(`${userId}|${work.id}`)
                // A reminder already sent, as Rate later's, means they've been
                // told: no waiting notice after it, and no second reminder.
                if (!h) rows.push(waitingRow(kind, work, userId, false))
                else if (h.waiting && now.getTime() - h.waiting.getTime() >= REMIND_AFTER_MS && !(h.reminded && h.reminded > h.waiting)) {
                    rows.push(waitingRow(kind, work, userId, true))
                }
            }
        }
        if (rows.length > 0) await db.notification.createMany({ data: rows })
        sent += rows.length
    }
    return sent
}

import type { Prisma } from "@prisma/client"
import { offsetMsIn } from "@/lib/time"
import { addDays } from "@/lib/attendance/calendar"
import { lockPunchMonthsOf, lockedMonths } from "./attendance-lock"
import { companyHasModule } from "./company-package"
import { recomputeAfter } from "./attendance-recompute"

/**
 * A task's check-in as attendance (LATER_CHANGES_PLAN.md §7.24, 24a;
 * DESIGN.md, A task's check-in as attendance).
 *
 * A location sent from a task is a `LOCATION_ADDED` entry in its comments.
 * One sent while the company's switch is on, by someone whose attendance
 * counts, is stamped `attendance: true` as it's sent; only a stamped entry
 * ever becomes a punch, so turning the switch changes no location sent before.
 *
 * syncTaskCheckIns keeps a task's punches in step with its stamped entries,
 * in the caller's transaction, wherever they change: a punch Accepted while
 * its entry is Correct, Not counted (REJECTED) otherwise, made the first time
 * it's Correct, and withdrawn once its entry is gone. A month whose payroll is
 * approved or paid, or a day a final settlement counted, is left as it is.
 */

type Entry = { type?: unknown; date?: unknown; authorId?: unknown; verificationStatus?: unknown; attendance?: unknown }

/** The days a sync changed, per person, to read again once it has committed. */
export type CheckInDays = { companyId: string; userId: string; date: string }[]

const keyOf = (taskId: string, date: string) => `${taskId}:${date}`

/** The wall-clock time where it happened, "YYYY-MM-DDTHH:MM:SS", as an app check-in's. */
export function localAt(instant: Date, timeZone: string): string {
    return new Date(instant.getTime() + offsetMsIn(instant, timeZone)).toISOString().slice(0, 19)
}

/** A task's location entries that may count as attendance. */
export function stampedEntries(comments: unknown): { date: string; userId: string; correct: boolean }[] {
    if (!Array.isArray(comments)) return []
    return comments.flatMap((c: Entry) =>
        c && c.type === "LOCATION_ADDED" && c.attendance === true && typeof c.date === "string" && typeof c.authorId === "string"
            && !isNaN(Date.parse(c.date))
            ? [{ date: c.date, userId: c.authorId, correct: c.verificationStatus === "CORRECT" }]
            : [])
}

/**
 * Whether a location this person sends from a task now counts as attendance:
 * the company's switch is on, it has attendance, and they aren't an owner this
 * month (LATER_CHANGES_PLAN.md §7.3). Read as it's sent and kept on the entry.
 */
export async function countsAsAttendance(tx: Prisma.TransactionClient, companyId: string | null, userId: string, now: Date): Promise<boolean> {
    if (!companyId) return false
    const company = await tx.company.findUnique({ where: { id: companyId }, select: { taskCheckInsCount: true, timezone: true } })
    if (!company?.taskCheckInsCount) return false
    if (!(await companyHasModule(companyId, "ATTENDANCE", tx))) return false
    const person = await tx.user.findFirst({ where: { id: userId, companyId }, select: { id: true } })
    if (!person) return false
    const month = localAt(now, company.timezone).slice(0, 7)
    const middle = new Date(`${month}-15T00:00:00Z`)
    const owner = await tx.ownerPeriod.findFirst({ where: { userId, startsAt: { lte: middle }, OR: [{ endsAt: null }, { endsAt: { gt: middle } }] }, select: { id: true } })
    return !owner
}

export async function syncTaskCheckIns(
    tx: Prisma.TransactionClient,
    task: { id: string; companyId: string | null; comments: unknown },
    actorId: string | null,
    { gone = false }: { gone?: boolean } = {},
): Promise<CheckInDays> {
    if (!task.companyId) return []
    const companyId = task.companyId
    const entries = gone ? [] : stampedEntries(task.comments)
    const existing = await tx.attendancePunch.findMany({
        where: { companyId, source: "TASK", taskId: task.id },
        select: { id: true, userId: true, sourceKey: true, status: true, voidedAt: true, punchAtLocal: true },
    })
    if (entries.length === 0 && existing.length === 0) return []
    const company = await tx.company.findUnique({ where: { id: companyId }, select: { timezone: true } })
    if (!company) return []

    type Change =
        | { kind: "create"; userId: string; local: string; at: Date; key: string }
        | { kind: "status"; id: string; userId: string; local: string; status: "ACCEPTED" | "REJECTED" }
        | { kind: "void"; id: string; userId: string; local: string }
    const changes: Change[] = []
    const byKey = new Map(existing.map(p => [p.sourceKey, p]))
    const wanted = new Set<string>()
    for (const e of entries) {
        const key = keyOf(task.id, e.date)
        wanted.add(key)
        const at = new Date(e.date)
        const local = localAt(at, company.timezone)
        const punch = byKey.get(key)
        const status = e.correct ? "ACCEPTED" : "REJECTED"
        if (!punch) {
            if (e.correct) changes.push({ kind: "create", userId: e.userId, local, at, key })
        } else if (!punch.voidedAt && punch.status !== status && punch.userId) {
            // On the day it's stored on, as a withdrawal is: the company's time zone may have changed since.
            changes.push({ kind: "status", id: punch.id, userId: punch.userId, local: punch.punchAtLocal.toISOString().slice(0, 19), status })
        }
    }
    for (const p of existing) {
        if (wanted.has(p.sourceKey) || p.voidedAt || !p.userId) continue
        changes.push({ kind: "void", id: p.id, userId: p.userId, local: p.punchAtLocal.toISOString().slice(0, 19) })
    }
    if (changes.length === 0) return []

    // As a punch added by hand: each one's months locked, and none written into a paid month.
    const months = await lockPunchMonthsOf(tx, companyId, changes.map(c => ({ userId: c.userId, local: c.local })))
    const locked = await lockedMonths(tx, companyId, months.flat())
    const days: CheckInDays = []
    for (const [i, c] of changes.entries()) {
        if (months[i].some(m => locked.has(m))) continue
        if (c.kind === "create") {
            await tx.attendancePunch.create({
                data: {
                    companyId, userId: c.userId, source: "TASK", sourceKey: c.key, taskId: task.id,
                    punchAtLocal: new Date(`${c.local}Z`), punchAt: c.at, resolvedWithTimeZone: company.timezone,
                    status: "ACCEPTED", createdById: actorId,
                },
            })
        } else if (c.kind === "status") {
            await tx.attendancePunch.update({ where: { id: c.id }, data: { status: c.status } })
        } else {
            await tx.attendancePunch.update({
                where: { id: c.id },
                data: { voidedAt: new Date(), voidedById: actorId, voidReason: gone ? "Its task was deleted." : "Its location was taken off the task." },
            })
        }
        days.push({ companyId, userId: c.userId, date: c.local.slice(0, 10) })
    }
    return days
}

/** Reads the days a sync changed again, once its transaction has committed: from the day before, as for a punch added by hand. */
export async function recomputeCheckInDays(days: CheckInDays) {
    const earliest = new Map<string, { companyId: string; userId: string; date: string }>()
    for (const d of days) {
        const k = `${d.companyId}|${d.userId}`
        const seen = earliest.get(k)
        if (!seen || d.date < seen.date) earliest.set(k, d)
    }
    for (const d of earliest.values()) await recomputeAfter(d.companyId, addDays(d.date, -1), [d.userId])
}

import type { Prisma } from "@prisma/client"
import { holdersOf } from "@/lib/permissions/holders"
import type { DecidingPermission } from "@/lib/attendance/punch-access"
import type { NoticeKey, NoticeParam } from "@/lib/notice"
import { personParam } from "@/lib/notice-names"
import { NotificationService } from "./notification.service"
import { addDays } from "@/lib/attendance/calendar"

/**
 * Tells whoever may decide a person's attendance request that it waits, in
 * the bell and, by its rules, on their devices (ATTENDANCE_PLAN.md §13.4;
 * LATER_CHANGES_PLAN.md §7.78): in their company, those holding the
 * permission over all of it, and their own team leader holding it over their
 * team, as the deciding routes ask (decidesPerson). Never the person
 * themselves, who can't decide their own, nor anyone suspended.
 *
 * Written in the request's own transaction: one nobody hears about would
 * wait forever, and one that's refused tells nobody.
 */
export async function tellDeciders(
    tx: Prisma.TransactionClient,
    { companyId, userId, permission }: { companyId: string; userId: string; permission: DecidingPermission },
    notice: { type: string; key: NoticeKey; params: Record<string, NoticeParam>; relatedId: string },
) {
    const person = await tx.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, teamLeaderId: true } })
    if (!person) return
    const deciders = await tx.user.findMany({
        where: {
            id: { not: userId }, companyId, status: { in: ["ACTIVE", "OFFLINE"] },
            OR: [
                holdersOf(permission, "COMPANY"),
                ...(person.teamLeaderId ? [{ id: person.teamLeaderId, ...holdersOf(permission, "TEAM") }] : []),
            ],
        },
        select: { id: true },
    })
    await NotificationService.notifyMany(deciders.map(d => d.id), notice.type, {
        key: notice.key,
        params: { name: personParam(person), ...notice.params },
    }, notice.relatedId, tx)
}

/** A day whose overtime has just started waiting for a decision. */
export type OvertimeWaiting = { id: string; userId: string; date: string }

/**
 * Whether a day's overtime starts waiting as the day is worked out again: it
 * waits now, and didn't as the day was kept. That can be long after the day,
 * once a punch is put right or a decision is taken back, so it's told for this
 * month and last, the ones payroll still has to pay, and not for the old
 * months of an import.
 */
export function overtimeStartsWaiting(was: string | undefined, now: string | undefined, date: string, today: string): boolean {
    return now === "PENDING" && was !== "PENDING" && date >= `${addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7)}-01`
}

/** Where overtime is decided, one day picked out if it's one. */
export const overtimeWaitingPage = (dayId?: string) =>
    `/dashboard/requests?tab=review&kind=overtime&show=waiting${dayId ? `&highlight=${encodeURIComponent(dayId)}` : ""}`

/**
 * Tells whoever may decide them that days of overtime wait
 * (ATTENDANCE_PLAN.md §6.4; LATER_CHANGES_PLAN.md §7.80), by the same rule as
 * tellDeciders. Nobody asks for overtime: the engine finds it as it works out
 * the days, a whole company's at once each night. So each decider gets one
 * notice for all of theirs, naming the person and the day only when it's one.
 */
export async function tellOvertimeWaits(tx: Prisma.TransactionClient, companyId: string, days: readonly OvertimeWaiting[]) {
    if (days.length === 0) return
    const permission: DecidingPermission = "attendance.approve_overtime"
    const people = new Map((await tx.user.findMany({
        where: { id: { in: [...new Set(days.map(d => d.userId))] } },
        select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, teamLeaderId: true },
    })).map(p => [p.id, p]))
    const leaders = [...new Set([...people.values()].flatMap(p => (p.teamLeaderId ? [p.teamLeaderId] : [])))]
    const atWork = { companyId, status: { in: ["ACTIVE" as const, "OFFLINE" as const] } }
    const forCompany = await tx.user.findMany({ where: { ...atWork, ...holdersOf(permission, "COMPANY") }, select: { id: true } })
    const forTeam = leaders.length === 0 ? [] : await tx.user.findMany({ where: { ...atWork, id: { in: leaders }, ...holdersOf(permission, "TEAM") }, select: { id: true } })
    const everyones = new Set(forCompany.map(d => d.id))
    for (const decider of new Set([...forCompany, ...forTeam].map(d => d.id))) {
        const theirs = days.filter(d => d.userId !== decider && (everyones.has(decider) || people.get(d.userId)?.teamLeaderId === decider))
        if (theirs.length === 0) continue
        const person = theirs.length === 1 ? people.get(theirs[0].userId) : undefined
        await NotificationService.notify(decider, "ATTENDANCE_REQUEST", person
            ? { key: "notice_att_overtime_waiting", params: { name: personParam(person), date: { date: `${theirs[0].date}T00:00:00.000Z` } } }
            : { key: "notice_att_overtime_waiting_many", params: { count: theirs.length } },
        overtimeWaitingPage(person ? theirs[0].id : undefined), tx)
    }
}

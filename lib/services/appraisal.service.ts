import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { appraisalOrder, appraisalScore, latestWork, type AppraisalDetail, type AppraisalProfile } from "@/lib/appraisal"
import { can, grantFor, type Actor } from "@/lib/permissions/can"
import { notOwnerNow } from "@/lib/owners"
import { calendarMonth } from "@/lib/time"
import { startOfDate } from "@/lib/contract-start"
import { monthKeyOf as monthKey } from "@/lib/payroll-period"

import { workCompletedIn } from "./rating.service"

type AppraisalPerson = { id: string; companyId: string | null; teamLeaderId: string | null }
const personName = { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, teamLeaderId: true } as const

/** Excluded from rating (§7.57): 0 of 0, out of a score and its count. */
const counted = { excluded: false } as const

function finished(companyId: string): Prisma.WorkRatingWhereInput {
    return { OR: [
        { task: { companyId, status: "COMPLETED" } },
        // Archiving finished obligations preserves their ratings.
        { obligation: { companyId, status: { in: ["COMPLETED", "ARCHIVED"] } } },
    ] }
}

function thisMonth(now: Date, zone: string) {
    const { year, month } = calendarMonth(now, zone)
    const end = month === 12 ? monthKey(year + 1, 1) : monthKey(year, month + 1)
    return { gte: startOfDate(`${monthKey(year, month)}-01`, zone), lt: startOfDate(`${end}-01`, zone) }
}

export class AppraisalService {
    static settings(companyId: string) {
        return prisma.company.findUnique({
            where: { id: companyId }, select: { employeeAppraisal: true, appraisalTopForEveryone: true, timezone: true },
        })
    }

    static async mayShare(actor: Actor, companyId: string) {
        return actor.role === "SUPER_ADMIN" || (actor.companyId === companyId && !!actor.id && !!await prisma.ownerPeriod.findFirst({
            where: { userId: actor.id, endsAt: null, user: { companyId } }, select: { id: true },
        }))
    }

    /** Use the same target rules on the profile, in the list and for profile links. */
    static maySee(actor: Actor, person: AppraisalPerson) {
        return actor.id === person.id || can(actor, "employees.view_appraisal", {
            companyId: person.companyId, userId: person.id, teamLeaderId: person.teamLeaderId,
        })
    }

    static async profile(actor: Actor, person: AppraisalPerson, now = new Date()): Promise<AppraisalProfile | null> {
        const companyId = person.companyId
        if (!companyId || !this.maySee(actor, person)) return null
        const settings = await this.settings(companyId)
        if (!settings?.employeeAppraisal) return null

        const period = thisMonth(now, settings.timezone)
        const ratings = { userId: person.id, ...finished(companyId) }
        const pending = {
            companyId, status: "COMPLETED" as const, ratingDue: true,
            assignees: { some: { id: person.id } }, ratings: { none: { userId: person.id } },
        }
        const detail = async (monthly: boolean): Promise<AppraisalDetail> => {
            const where = { ...ratings, ...(monthly ? { AND: [workCompletedIn(period)] } : {}) }
            // This month's unrated work by when it was completed unrated (PR 494, PR 495).
            const unrated = { ...pending, ...(monthly ? { completedUnratedAt: period } : {}) }
            const unratedSelect = { id: true, title: true, completedUnratedAt: true, updatedAt: true } as const
            const unratedOrder = [{ completedUnratedAt: { sort: "desc" as const, nulls: "last" as const } }, { updatedAt: "desc" as const }]
            const [tasks, obligations, excluded, unratedTasks, unratedObligations, recent, latestTasks, latestObligations] = await Promise.all([
                prisma.workRating.aggregate({ where: { ...where, ...counted, taskId: { not: null } }, _count: true, _sum: { points: true } }),
                prisma.workRating.aggregate({ where: { ...where, ...counted, obligationId: { not: null } }, _count: true, _sum: { points: true } }),
                prisma.workRating.count({ where: { ...where, excluded: true } }),
                prisma.task.count({ where: unrated }),
                prisma.obligation.count({ where: unrated }),
                prisma.workRating.findMany({
                    where, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 5,
                    select: { id: true, points: true, excluded: true, createdAt: true, task: { select: { title: true } }, obligation: { select: { title: true } } },
                }),
                prisma.task.findMany({ where: unrated, orderBy: unratedOrder, take: 5, select: unratedSelect }),
                prisma.obligation.findMany({ where: unrated, orderBy: unratedOrder, take: 5, select: unratedSelect }),
            ])
            const taskScore = appraisalScore(tasks._sum.points ?? 0, tasks._count)
            const obligationScore = appraisalScore(obligations._sum.points ?? 0, obligations._count)
            return {
                overall: appraisalScore(taskScore.points + obligationScore.points, taskScore.count + obligationScore.count),
                tasks: taskScore, obligations: obligationScore, unrated: unratedTasks + unratedObligations,
                unratedTasks, unratedObligations, excluded,
                recent: latestWork(
                    recent.map(r => ({ id: r.id, points: r.points, excluded: r.excluded, at: r.createdAt, title: r.task?.title ?? r.obligation?.title ?? "" })),
                    [...latestTasks, ...latestObligations].map(w => ({ id: w.id, title: w.title, at: w.completedUnratedAt ?? w.updatedAt })),
                ),
            }
        }
        const [month, all] = await Promise.all([detail(true), detail(false)])
        return { month, all }
    }

    /** All-time list candidates and monthly leaderboard candidates share the rating filter. */
    static async ranked(companyId: string, people: Prisma.UserWhereInput, period?: ReturnType<typeof thisMonth>) {
        const rows = await prisma.workRating.groupBy({
            by: ["userId"],
            where: {
                ...finished(companyId), ...counted, user: { AND: [people, { companyId }, notOwnerNow()] },
                ...(period ? { AND: [workCompletedIn(period)] } : {}),
            },
            _count: true, _sum: { points: true },
        })
        return rows.map(r => ({ id: r.userId, ...appraisalScore(r._sum.points ?? 0, r._count) }))
            .sort((a, b) => appraisalOrder(a, b) || a.id.localeCompare(b.id))
    }

    static scope(actor: Actor): Prisma.UserWhereInput | null {
        const scope = grantFor(actor, "employees.view_appraisal")
        if (scope === "ALL" || scope === "COMPANY") return {}
        if (scope === "TEAM" && actor.id) return { OR: [{ teamLeaderId: actor.id }, { id: actor.id }] }
        return null
    }

    static async top(actor: Actor, companyId: string, now = new Date()) {
        if (!actor.id || (actor.role !== "SUPER_ADMIN" && actor.companyId !== companyId)) return []
        const settings = await this.settings(companyId)
        if (!settings?.employeeAppraisal) return []
        const scope = this.scope(actor)
        const active = { status: { in: ["ACTIVE", "OFFLINE"] } } satisfies Prisma.UserWhereInput
        const month = thisMonth(now, settings.timezone)
        const eligible = async (audience: Prisma.UserWhereInput) =>
            (await this.ranked(companyId, { AND: [active, audience] }, month)).filter(r => r.count >= 3).slice(0, 3)
        const publicTop = settings.appraisalTopForEveryone ? await eligible({}) : []
        const all = publicTop.length === 3
        // A team's holder ranks their team and themselves (the owner, 10 December).
        const ranked = all ? publicTop : scope ? await eligible(scope) : []
        if (!ranked.length) return []
        const people = await prisma.user.findMany({
            where: { AND: [active, { companyId, id: { in: ranked.map(r => r.id) } }, notOwnerNow()] }, select: personName,
        })
        const byId = new Map(people.map(p => [p.id, p]))
        if (all && people.length < 3) return []
        return ranked.flatMap(score => {
            const person = byId.get(score.id)
            if (!person) return []
            const target = { ...person, companyId }
            if (!all && !this.maySee(actor, target)) return []
            const link = actor.id === person.id || (this.maySee(actor, target) && can(actor, "employees.view", {
                companyId, userId: person.id, teamLeaderId: person.teamLeaderId,
            }))
            return [{ ...score, name: person, link }]
        })
    }
}

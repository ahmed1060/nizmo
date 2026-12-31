import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { CARRY_AT_ONCE_MAX, carriesOver, carryProblem, isDayOffYearShow, sumDays, type DayOffYearList, type DayOffYearShow } from "@/lib/day-off-carry"
import { creditByYear } from "@/lib/day-off-credit"
import { can } from "@/lib/permissions/can"
import { scopesToTeam, teamMemberWhere } from "@/lib/team-scope"
import { AuditLogService } from "./audit-log.service"
import { holdCredit } from "./day-off-credit.service"

/**
 * Each closed year's day off credit, for everyone, and carrying what's left
 * of the last one into the year after (LATER_CHANGES_PLAN.md §7.82).
 *
 * The yearly reset closes a year with a snapshot and starts the next with the
 * allowance alone (cron.service.ts). Carrying adds days to that new balance
 * and writes how many on the snapshot they came from, whose own figures never
 * change. So whatever works the balance out again asks carriedInto for them,
 * and the next reset, which starts from the allowance, ends them.
 */

type Db = Prisma.TransactionClient | typeof prisma

/** The days carried into the year someone's balance is for now: on the snapshot of the year before it. */
export async function carriedInto(db: Db, userId: string): Promise<number> {
    const person = await db.user.findUnique({ where: { id: userId }, select: { lastDayOffResetYear: true } })
    if (!person) return 0
    const before = await db.dayOffCreditSnapshot.findUnique({
        where: { userId_year: { userId, year: person.lastDayOffResetYear - 1 } },
        select: { carriedDays: true },
    })
    return before?.carriedDays ?? 0
}

const PERSON = {
    id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true,
    role: true, status: true, companyId: true, teamLeaderId: true, dayOffCredit: true, lastDayOffResetYear: true,
} satisfies Prisma.UserSelect
type Person = Prisma.UserGetPayload<{ select: typeof PERSON }>

const target = (p: Person) => ({ userId: p.id, companyId: p.companyId, teamLeaderId: p.teamLeaderId })

/** Whether days can go from this year into the balance they have now: the year just before it, and they still work here. */
const opensInto = (p: Person, year: number) => p.lastDayOffResetYear === year + 1 && carriesOver(p)

const SHOWN: Record<DayOffYearShow, Prisma.DayOffCreditSnapshotWhereInput> = {
    left: { remainingCredit: { gt: 0 } },
    none: { remainingCredit: { lte: 0 } },
    carried: { carriedDays: { gt: 0 } },
}

export class DayOffCarryService {
    /** Whose leave the viewer sees, as the Requests list has it: the company's, or their team's. Never an Admin's, who has no credit. */
    private static whose(user: any, companyId: string | null): Prisma.UserWhereInput {
        const people: Prisma.UserWhereInput = { role: { notIn: ['ADMIN', 'SUPER_ADMIN'] }, status: { not: 'DELETED' } }
        if (user.role === 'SUPER_ADMIN') return companyId ? { ...people, companyId } : people
        // No company is nobody's, never everybody's.
        if (!user.companyId) return { id: { in: [] } }
        return { ...people, companyId: user.companyId, ...(scopesToTeam(user, "dayoff.view") && teamMemberWhere(user.id)) }
    }

    /** A page of a closed year's record: the year asked for, or the last one closed. */
    static async list(session: any, asked: { companyId: string | null; year: number | null; search: string; show: string; arabic: boolean; page: number; limit: number; skip: number }): Promise<DayOffYearList> {
        const whose = DayOffCarryService.whose(session.user, asked.companyId)
        const years = (await prisma.dayOffCreditSnapshot.findMany({ where: { user: whose }, distinct: ['year'], orderBy: { year: 'desc' }, select: { year: true } })).map(s => s.year)
        const year = asked.year !== null && years.includes(asked.year) ? asked.year : years[0] ?? null
        if (year === null) return { years, year, people: [], total: 0, page: 1, totalPages: 0 }

        const named = { contains: asked.search, mode: 'insensitive' as const }
        const where: Prisma.DayOffCreditSnapshotWhereInput = {
            year,
            ...(isDayOffYearShow(asked.show) && SHOWN[asked.show]),
            // The search narrows inside whose they are, never past it.
            user: asked.search ? { AND: [whose, { OR: [{ firstName: named }, { lastName: named }, { firstNameAr: named }, { lastNameAr: named }, { email: named }] }] } : whose,
        }
        const inArabic: Prisma.UserOrderByWithRelationInput[] = asked.arabic
            ? [{ firstNameAr: { sort: 'asc', nulls: 'last' } }, { lastNameAr: { sort: 'asc', nulls: 'last' } }]
            : []
        const [rows, total] = await Promise.all([
            prisma.dayOffCreditSnapshot.findMany({
                where,
                orderBy: [...inArabic, { firstName: 'asc' as const }, { lastName: 'asc' as const }, { id: 'asc' as const }].map(user => ({ user })),
                skip: asked.skip, take: asked.limit,
                select: { userId: true, baseCredit: true, remainingCredit: true, carriedDays: true, note: true, user: { select: PERSON } },
            }),
            prisma.dayOffCreditSnapshot.count({ where }),
        ])

        const ids = rows.map(r => r.userId)
        const start = new Date(Date.UTC(year, 0, 1))
        const [before, leave] = await Promise.all([
            prisma.dayOffCreditSnapshot.findMany({ where: { userId: { in: ids }, year: year - 1 }, select: { userId: true, carriedDays: true } }),
            // Any of its days in the year: leave over the new year is in both, each with its own.
            prisma.dayOffRequest.findMany({
                where: { userId: { in: ids }, status: 'APPROVED', daysDeducted: { gt: 0 }, date: { lt: new Date(Date.UTC(year + 1, 0, 1)) }, OR: [{ date: { gte: start } }, { endDate: { gte: start } }] },
                select: { userId: true, date: true, endDate: true, daysDeducted: true, deductionType: true },
            }),
        ])
        const carriedIn = new Map(before.map(b => [b.userId, b.carriedDays]))
        const taken = (userId: string, salary: boolean) => sumDays(...leave
            .filter(l => l.userId === userId && (l.deductionType === 'SALARY') === salary)
            .map(l => creditByYear(l, l.daysDeducted ?? 0).find(share => share.year === year)?.days ?? 0))

        return {
            years, year, total, page: asked.page, totalPages: Math.ceil(total / asked.limit),
            people: rows.map(({ user, ...row }) => ({
                id: user.id, firstName: user.firstName, lastName: user.lastName, firstNameAr: user.firstNameAr, lastNameAr: user.lastNameAr, status: user.status,
                base: row.baseCredit, carriedIn: carriedIn.get(user.id) ?? 0,
                credit: taken(user.id, false), salary: taken(user.id, true),
                left: row.remainingCredit, carried: row.carriedDays, now: user.dayOffCredit, estimated: !!row.note,
                action: !opensInto(user, year) || !can(session.user, "dayoff.adjust_credit", target(user)) ? null
                    : row.carriedDays > 0 ? 'undo'
                    : row.remainingCredit > 0 ? 'carry'
                    : null,
            })),
        }
    }

    /** Holds someone and reads them and the closed year, refusing whoever may not change their credit. */
    private static async held(tx: Prisma.TransactionClient, session: any, userId: string, year: number) {
        await holdCredit(tx, userId)
        const person = await tx.user.findUnique({ where: { id: userId }, select: PERSON })
        if (!person || !can(session.user, "dayoff.adjust_credit", target(person))) throw new Error("ACCESS_DENIED")
        const snapshot = await tx.dayOffCreditSnapshot.findUnique({ where: { userId_year: { userId, year } }, select: { remainingCredit: true, carriedDays: true } })
        if (!snapshot || !opensInto(person, year)) throw new Error("DAY_OFF_CARRY_CLOSED")
        return { person, snapshot }
    }

    private static async log(tx: Prisma.TransactionClient, session: any, action: "CARRY_DAY_OFF_CREDIT" | "UNDO_CARRY_DAY_OFF_CREDIT", person: Person, year: number, days: number) {
        const superAdmin = session.user.role === 'SUPER_ADMIN'
        const by = { tx, userId: superAdmin ? null : session.user.id, superAdminId: superAdmin ? session.user.id : null }
        const details = { oldYear: year, newYear: year + 1, days, userName: `${person.firstName} ${person.lastName ?? ''}`.trim() }
        if (action === "CARRY_DAY_OFF_CREDIT") await AuditLogService.log("CARRY_DAY_OFF_CREDIT", 'USER', person.id, { ...by, details })
        else await AuditLogService.log("UNDO_CARRY_DAY_OFF_CREDIT", 'USER', person.id, { ...by, details })
    }

    /**
     * Carries these days, for one person or several: all of them or, if any
     * can't be as it was shown, none.
     */
    static async carry(session: any, year: number, people: { userId: string; days: number }[]) {
        if (people.length === 0 || people.length > CARRY_AT_ONCE_MAX || new Set(people.map(p => p.userId)).size !== people.length) throw new Error("DAY_OFF_CARRY_INVALID")
        // Held in one order, so two at once wait for each other rather than block each other.
        const inOrder = [...people].sort((a, b) => (a.userId < b.userId ? -1 : 1))
        await prisma.$transaction(async tx => {
            for (const { userId, days } of inOrder) {
                const { person, snapshot } = await DayOffCarryService.held(tx, session, userId, year)
                const problem = carryProblem(days, snapshot.remainingCredit)
                if (problem === 'days') throw new Error("DAY_OFF_CARRY_INVALID")
                if (problem === 'more' || snapshot.carriedDays > 0) throw new Error("DAY_OFF_CARRY_CHANGED")
                await tx.dayOffCreditSnapshot.update({ where: { userId_year: { userId, year } }, data: { carriedDays: days } })
                await tx.user.update({ where: { id: userId }, data: { dayOffCredit: { increment: days } } })
                await DayOffCarryService.log(tx, session, "CARRY_DAY_OFF_CREDIT", person, year, days)
            }
        }, { timeout: 60_000 })
    }

    /** Takes back what was carried, while the balance still holds it. */
    static async undo(session: any, year: number, userId: string) {
        await prisma.$transaction(async tx => {
            const { person, snapshot } = await DayOffCarryService.held(tx, session, userId, year)
            const days = snapshot.carriedDays
            if (days <= 0) throw new Error("DAY_OFF_CARRY_CHANGED")
            if (person.dayOffCredit < days) throw new Error("DAY_OFF_CARRY_USED")
            await tx.dayOffCreditSnapshot.update({ where: { userId_year: { userId, year } }, data: { carriedDays: 0 } })
            await tx.user.update({ where: { id: userId }, data: { dayOffCredit: { decrement: days } } })
            await DayOffCarryService.log(tx, session, "UNDO_CARRY_DAY_OFF_CREDIT", person, year, days)
        })
    }
}

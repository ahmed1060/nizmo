import type { Prisma } from "@prisma/client"
import type { prisma } from "@/lib/prisma"
import { creditByYear } from "@/lib/day-off-credit"

/**
 * What approved leave takes from someone's credit, each day from the year it
 * falls in (LATER_CHANGES_PLAN.md §7.81).
 *
 * A person has one balance, this year's, and a snapshot for each year the
 * annual reset closed (cron.service.ts). A day in a closed year is that
 * snapshot's. Every other day is the balance's: this year's, and next year's
 * too, approved early, which the reset then moves to the new year's credit.
 */

type Tx = Prisma.TransactionClient
type Leave = { userId: string; date: Date; endDate: Date | null }

const round = (n: number) => Math.round(n * 100) / 100

/** The years the reset closed, each with the days of it carried into the next by hand (§7.82). */
async function closedYears(db: Tx | typeof prisma, userId: string): Promise<Map<number, number>> {
    return new Map((await db.dayOffCreditSnapshot.findMany({ where: { userId }, select: { year: true, carriedDays: true } })).map(s => [s.year, s.carriedDays ?? 0]))
}

/** Holds the person, as the annual reset does, so neither reads the other's half-done change. */
export const holdCredit = (tx: Tx, userId: string) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR NO KEY UPDATE`

/**
 * Changes what leave took from the credit, from these days to those: 0 to 5
 * as it's approved, 5 to 3 as it's reconsidered, 3 to 0 as it's rolled back.
 * False where a year hasn't enough left, for the caller to refuse the whole act:
 * days carried out of a closed year are the next one's now, so they aren't
 * there to take a second time.
 */
export async function moveCredit(tx: Tx, leave: Leave, from: number, to: number): Promise<boolean> {
    const { userId } = leave
    await holdCredit(tx, userId)
    const closed = await closedYears(tx, userId)
    // By closed year, or null for the balance.
    const more = new Map<number | null, number>()
    for (const [days, sign] of [[to, 1], [from, -1]]) {
        for (const share of creditByYear(leave, days)) {
            const year = closed.has(share.year) ? share.year : null
            more.set(year, (more.get(year) ?? 0) + sign * share.days)
        }
    }
    for (const [year, change] of more) {
        const taken = round(change)
        if (taken === 0) continue
        const { count } = year === null
            ? await tx.user.updateMany({ where: { id: userId, ...(taken > 0 && { dayOffCredit: { gte: taken } }) }, data: { dayOffCredit: { decrement: taken } } })
            : await tx.dayOffCreditSnapshot.updateMany({ where: { userId, year, ...(taken > 0 && { remainingCredit: { gte: round(taken + (closed.get(year) ?? 0)) } }) }, data: { remainingCredit: { decrement: taken } } })
        if (count === 0) return false
    }
    return true
}

/** The days approved leave has taken from the balance: all but those in a closed year. */
export async function takenFromBalance(db: Tx | typeof prisma, userId: string): Promise<number> {
    const [closed, leave] = await Promise.all([closedYears(db, userId), approvedCreditLeave(db, userId)])
    return daysIn(leave, year => !closed.has(year))
}

/** The days approved leave has taken in this year and any after it. */
export async function takenFrom(db: Tx | typeof prisma, userId: string, firstYear: number): Promise<number> {
    return daysIn(await approvedCreditLeave(db, userId), year => year >= firstYear)
}

const approvedCreditLeave = (db: Tx | typeof prisma, userId: string) =>
    db.dayOffRequest.findMany({ where: { userId, status: "APPROVED", deductionType: "CREDIT" }, select: { date: true, endDate: true, daysDeducted: true } })

const daysIn = (leave: { date: Date; endDate: Date | null; daysDeducted: number | null }[], counts: (year: number) => boolean) =>
    round(leave.flatMap(l => creditByYear(l, l.daysDeducted ?? 0)).filter(s => counts(s.year)).reduce((sum, s) => sum + s.days, 0))

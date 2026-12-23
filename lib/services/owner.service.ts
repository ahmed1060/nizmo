import { prisma } from "@/lib/prisma"
import { calendarDateStr } from "@/lib/time"
import { startOfDate } from "@/lib/contract-start"
import { lockNotAvailable } from "@/lib/postgres-lock"
import { monthOf, monthsReached, monthsSpanned, ownerIn, ownerSince, planOwner } from "@/lib/owners"
import type { Prisma } from "@prisma/client"
import { LOCK_WAIT, lockMonths, lockPersonDates, lockedMonths } from "./attendance-lock"

/**
 * Owners (LATER_CHANGES_PLAN.md §7.3, step 3a, PR 426): whether someone is
 * one now, and marking them, or taking it off, from the start of this month
 * in their company's calendar, as lib/owners.ts works it out.
 */

/**
 * Work still open that marking someone an owner waits on, to be moved first;
 * a repeating obligation of theirs, finished, still to make its next one
 * (PR 428), which is moved once it's made.
 */
export type OpenWork = { kind: "task" | "obligation" | "repeating"; id: string; title: string }

/** A refusal, with its code as the message, and the work it names where it's open work. */
export class OwnerRefused extends Error {
    constructor(code: string, readonly work: OpenWork[] = []) {
        super(code)
    }
}

class RepeatSourceBusy extends Error {
    constructor(readonly obligationId: string, cause: unknown) {
        super("Could not lock the obligation for its next occurrence", { cause })
    }
}

// Not yet finished: work done but not reviewed is still theirs to answer for.
const OPEN_TASK = ["PENDING", "IN_PROGRESS", "PENDING_CONFIRMATION"] as const
const OPEN_OBLIGATION = ["PENDING", "IN_PROGRESS", "PENDING_CONFIRMATION"]

/**
 * Refuses what's asked for days in a month they're an owner in
 * (LATER_CHANGES_PLAN.md §7.3, step 3b1, PR 427): a day off, a permission,
 * a mission or a missing punch. An owner has no attendance, so nothing to
 * ask for. Read under the request's own lock, on the person's dates or the
 * months, which marking an owner takes too, so the two can't cross.
 */
export async function refuseOwnerMonths(tx: Prisma.TransactionClient, userId: string, from: string, to: string = from) {
    const periods = await tx.ownerPeriod.findMany({ where: { userId }, select: { id: true, startsAt: true, endsAt: true } })
    if (monthsSpanned(from, to).some(month => ownerIn(periods, month))) throw new Error("OWNER_NO_ATTENDANCE")
}

const ownerKey = (userId: string) => `owner:${userId}`

/** Marking them an owner, or taking it off: alone, after work being given them meanwhile. */
async function lockOwner(tx: Prisma.TransactionClient, userId: string) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${ownerKey(userId)}))::text`
}

/**
 * Work being given these people (LATER_CHANGES_PLAN.md §7.3, step 3b2, PR
 * 428): holds each of them until it's written, sharing the key marking an
 * owner takes alone, so the two can't cross. Whichever comes second sees
 * the first: the work, refused as open, or the owner, refused work.
 * Answers which of them are owners now, for the caller to refuse.
 */
export async function holdAssignees(tx: Prisma.TransactionClient, userIds: readonly string[]): Promise<Set<string>> {
    const ids = [...new Set(userIds)].sort()
    if (ids.length === 0) return new Set()
    for (const id of ids) await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${ownerKey(id)}))::text`
    const open = await tx.ownerPeriod.findMany({ where: { userId: { in: ids }, endsAt: null }, select: { userId: true } })
    return new Set(open.map(p => p.userId))
}

/**
 * An owner's role stays Admin (LATER_CHANGES_PLAN.md §7.3, step 3b2, PR
 * 428): changing it away from Admin is refused (OWNER_STAYS_ADMIN) while
 * they're one now, to take them off the owners first. Under the key marking
 * takes alone, so the two can't cross.
 */
export async function keepsOwnerAnAdmin(tx: Prisma.TransactionClient, userId: string) {
    await lockOwner(tx, userId)
    if (await tx.ownerPeriod.findFirst({ where: { userId, endsAt: null }, select: { id: true } })) throw new Error("OWNER_STAYS_ADMIN")
}

export class OwnerService {
    /** Since which month they're an owner now, in their company's calendar; null for none. */
    static async of(userId: string): Promise<{ since: string } | null> {
        const person = await prisma.user.findUnique({
            where: { id: userId },
            select: { company: { select: { id: true } }, ownerPeriods: { select: { id: true, startsAt: true, endsAt: true } } },
        })
        if (!person?.company) return null
        const since = ownerSince(person.ownerPeriods)
        return since ? { since } : null
    }

    /**
     * Since which month each of these people is an owner now, and their
     * company's month now, both 'YYYY-MM' in its calendar, for the Owners
     * list (LATER_CHANGES_PLAN.md §7.3, step 3c, PR 429): the month, for the
     * dialog that takes them off. Nobody who isn't one is in it.
     */
    static async sinceFor(userIds: readonly string[], now: Date = new Date()): Promise<Map<string, { since: string; month: string }>> {
        if (userIds.length === 0) return new Map()
        const open = await prisma.ownerPeriod.findMany({
            where: { userId: { in: [...userIds] }, endsAt: null },
            select: { userId: true, startsAt: true, user: { select: { company: { select: { timezone: true } } } } },
        })
        return new Map(open.map(p => [p.userId, {
            since: monthOf(p.startsAt),
            month: calendarDateStr(now, p.user.company?.timezone ?? "UTC").slice(0, 7),
        }]))
    }

    /**
     * Marks someone an owner, or takes it off, from the start of this month.
     * Refused, with its code as the error's message: someone not in a company
     * (NO_COMPANY); marking anyone but an Admin (OWNER_NOT_ADMIN); the payroll of this month or a later one approved or
     * paid (PAYROLL_MONTH_LOCKED); a final settlement for this month or a
     * later one (OWNER_SETTLED);
     * what they are already (ALREADY_OWNER, NOT_OWNER); work still open,
     * named (OWNER_OPEN_WORK), when marking.
     *
     * Who may ask is the route's to check. Their days are worked out again
     * from this month once it's written: none while they're an owner.
     */
    /**
     * `alternates`, by obligation: who takes their place in the next one of
     * each repeating obligation of theirs, made then (§7.33, 33a, the owner's
     * word on #466). Any missing, it's refused with those listed.
     */
    static async set(userId: string, owner: boolean, by: { userId: string | null; superAdminId: string | null }, alternates: Record<string, string> = {}): Promise<{ owner: boolean; month: string }> {
        const person = await prisma.user.findUnique({ where: { id: userId }, select: { companyId: true, company: { select: { timezone: true } } } })
        if (!person?.companyId || !person.company) throw new OwnerRefused("NO_COMPANY")
        const { companyId } = person
        const zone = person.company.timezone
        const month = calendarDateStr(new Date(), zone).slice(0, 7)
        const monthStart = startOfDate(`${month}-01`, zone)

        const { makeRepeat, stillToRecur } = await import("./obligation.service")
        const change = () => prisma.$transaction(async tx => {
            const madeFor: { id: string; people: string[]; title: string }[] = []
            // One change to a person's dates at a time. It reaches every month
            // from this one on, so it waits on each of those months' payroll
            // approval, and an approved or paid one refuses it.
            await lockPersonDates(tx, userId)
            await lockOwner(tx, userId)
            // Only an Admin is an owner, not someone acting as one for a
            // while, whose acting role ends on its own (§7.3, step 3b2, PR 428).
            const them = await tx.user.findUnique({ where: { id: userId }, select: { role: true, actingUntil: true } })
            if (owner && (them?.role !== "ADMIN" || them.actingUntil !== null)) throw new OwnerRefused("OWNER_NOT_ADMIN")
            const last = await tx.payrollRun.findFirst({ where: { companyId }, orderBy: [{ year: "desc" }, { month: "desc" }], select: { year: true, month: true } })
            const months = monthsReached(month, last ? `${last.year}-${String(last.month).padStart(2, "0")}` : null)
            await lockMonths(tx, companyId, months)
            if ((await lockedMonths(tx, companyId, months)).size > 0) throw new OwnerRefused("PAYROLL_MONTH_LOCKED")
            // A contract ended with a final settlement in a month the change
            // reaches was settled as they were then: the change would leave
            // the settlement, and any debt it made, wrong.
            if (await tx.finalSettlement.findFirst({ where: { userId, lastWorkingDay: { gte: monthStart } }, select: { id: true } })) throw new OwnerRefused("OWNER_SETTLED")
            const periods = await tx.ownerPeriod.findMany({ where: { userId }, select: { id: true, startsAt: true, endsAt: true } })
            const plan = planOwner(periods, month, owner)
            if (!plan.ok) throw new OwnerRefused(plan.refusal)

            if (owner) {
                // The overnight job locks the source before its assignees. If it or
                // an edit has the row, release the owner lock before waiting for it.
                const assignment = { assignees: { some: { id: userId } } }
                const candidates = await stillToRecur(tx, assignment)
                // Rejected obligations can gain a recurrence while being edited, too.
                const editable = await tx.obligation.findMany({
                    where: { ...assignment, status: "REJECTED", repeatedAs: { is: null } }, select: { id: true },
                })
                const ids = [...new Set([...candidates.map(({ obl }) => obl.id), ...editable.map(o => o.id)])].sort()
                for (const id of ids) {
                    try {
                        await tx.$queryRaw`SELECT id FROM "Obligation" WHERE id = ${id} FOR NO KEY UPDATE NOWAIT`
                    } catch (error) {
                        if (!lockNotAvailable(error)) throw error
                        throw new RepeatSourceBusy(id, error)
                    }
                }
                const repeating = ids.length ? await stillToRecur(tx, { ...assignment, id: { in: ids } }) : []
                // An owner is given no work: theirs still open is moved first; finished, it stays in their history.
                const tasks = await tx.task.findMany({ where: { status: { in: [...OPEN_TASK] }, assignees: { some: { id: userId } } }, select: { id: true, title: true }, orderBy: { createdAt: "asc" } })
                const obligations = await tx.obligation.findMany({ where: { status: { in: OPEN_OBLIGATION }, ...assignment }, select: { id: true, title: true }, orderBy: { createdAt: "asc" } })
                // A repeating one, finished, makes its next one: someone takes their place in it (§7.33, 33a).
                const asRepeating = repeating.map(({ obl }) => ({ kind: "repeating" as const, id: obl.id, title: obl.title }))
                const open: OpenWork[] = [
                    ...tasks.map(t => ({ kind: "task" as const, id: t.id, title: t.title })),
                    ...obligations.map(o => ({ kind: "obligation" as const, id: o.id, title: o.title })),
                ]
                if (open.length > 0) throw new OwnerRefused("OWNER_OPEN_WORK", [...open, ...asRepeating])
                // All of them, not only those unpicked, so the dialog keeps the picks made already (Codex on PR 466).
                if (asRepeating.some(w => !alternates[w.id])) throw new OwnerRefused("OWNER_ALTERNATES_NEEDED", asRepeating)
                if (repeating.length > 0) {
                    // Someone of the company, not them, and no owner, held so none is marked one meanwhile.
                    const picked = [...new Set(repeating.map(({ obl }) => alternates[obl.id]))]
                    if (picked.includes(userId)) throw new OwnerRefused("OWNER_ALTERNATE_INVALID")
                    const found = await tx.user.count({ where: { id: { in: picked }, companyId, status: { notIn: ["DELETED", "ARCHIVED"] } } })
                    if (found !== picked.length || (await holdAssignees(tx, picked)).size > 0) throw new OwnerRefused("OWNER_ALTERNATE_INVALID")
                    for (const { obl, nextDeadline } of repeating) {
                        const others = obl.assignees.map(a => a.id).filter(id => id !== userId)
                        const owners = await holdAssignees(tx, others)
                        const people = [...new Set([...others.filter(id => !owners.has(id)), alternates[obl.id]])]
                        madeFor.push({ id: await makeRepeat(tx, obl, nextDeadline, people, by), people, title: obl.title })
                    }
                }
            }

            if (plan.action === "create") await tx.ownerPeriod.create({ data: { userId, startsAt: monthStart, createdById: by.userId } })
            else if (plan.action === "reopen") await tx.ownerPeriod.update({ where: { id: plan.id }, data: { endsAt: null } })
            else if (plan.action === "close") await tx.ownerPeriod.update({ where: { id: plan.id }, data: { endsAt: monthStart } })
            else await tx.ownerPeriod.delete({ where: { id: plan.id } })

            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log(owner ? "OWNER_MARKED" : "OWNER_UNMARKED", "USER", userId, {
                userId: by.userId, superAdminId: by.superAdminId, tx, details: { month },
            })
            return madeFor
        }, LOCK_WAIT)

        let madeFor: Awaited<ReturnType<typeof change>>
        for (let attempt = 1; ; attempt++) {
            try {
                madeFor = await change()
                break
            } catch (error) {
                if (!(error instanceof RepeatSourceBusy) || attempt >= 5) throw error
                // Wait with only the source row involved, then retry from the beginning.
                await prisma.$transaction(async tx => {
                    await tx.$queryRaw`SELECT id FROM "Obligation" WHERE id = ${error.obligationId} FOR NO KEY UPDATE`
                }, LOCK_WAIT)
            }
        }

        // Whoever's on each next one made is told it's theirs.
        if (madeFor.length > 0) {
            const { NotificationService } = await import("./notification.service")
            for (const made of madeFor) await NotificationService.notifyMany(made.people, "OBLIGATION_ASSIGNED", { key: "notice_obligation_given", params: { title: made.title } }, made.id)
        }

        // Never undoing the change: the nightly run works out this month and last again.
        try {
            const { recomputeForPersonFrom } = await import("./attendance-recompute")
            await recomputeForPersonFrom(userId, monthStart)
        } catch (error) {
            console.error("[owners] recompute after a change failed", userId, error)
        }
        return { owner, month }
    }
}

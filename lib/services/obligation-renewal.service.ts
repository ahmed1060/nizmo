import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { loggedAs } from "@/lib/client-session"
import { canEditObligationDetails } from "@/lib/obligation-edit"
import { notOwnerNow } from "@/lib/owners"
import { grantFor, type Actor } from "@/lib/permissions/can"
import { placeFilters } from "@/lib/place-filters"
import { nextRepeat, usualNext } from "@/lib/recurrence"
import { firstRenewalDay, keptOn, renewalDayFits, renewalOn, type Renewal } from "@/lib/renewals"
import { assignedToTeamWhere, and } from "@/lib/team-scope"
import { calendarDateStr, DEFAULT_TIME_ZONE } from "@/lib/time"
import { stillRenewing } from "./obligation.service"

/**
 * The renewals register (LATER_CHANGES_PLAN.md §7.86): the repeating
 * obligations that will have a next one, when, and changing that date or
 * stopping it for good, for one or several. Nothing here makes or edits an
 * obligation: what's picked is kept on the newest of its series, and the
 * overnight run reads it (lib/recurrence.ts).
 */

/** How far this person sees the register: everyone's, their company's, their team's, or not at all. By adding or editing obligations. */
export function renewalsReach(actor: Actor): "ALL" | "COMPANY" | "TEAM" | null {
    const held = [grantFor(actor, "obligations.create"), grantFor(actor, "obligations.edit_details")]
    return (["ALL", "COMPANY", "TEAM"] as const).find(scope => held.includes(scope)) ?? null
}

/** Left out of each list: one whose people are all owners now, as the overnight run makes none for them (§7.3). */
const FOR_SOMEONE: Prisma.ObligationWhereInput = { OR: [{ assignees: { none: {} } }, { assignees: { some: notOwnerNow() } }] }

type Filters = { companyId?: string; search?: string; employeeId?: string; clientId?: string }

/** How many a change or a stop does in one transaction. */
const IN_ONE_GO = 50

export class ObligationRenewalService {
    /** Every series still renewing that this person sees, with these filters, the soonest first. */
    static async list(session: { user: Actor }, filters: Filters = {}, now: Date = new Date()): Promise<Renewal[]> {
        const actor = session.user, reach = renewalsReach(actor)
        if (!reach) throw new Error("ACCESS_DENIED")
        const where: Prisma.ObligationWhereInput = {}
        and(where, FOR_SOMEONE)
        if (reach === "ALL") {
            if (filters.companyId) where.companyId = filters.companyId
        } else {
            if (!actor.companyId || !actor.id) return []
            where.companyId = actor.companyId
            if (reach === "TEAM") and(where, assignedToTeamWhere(actor.id))
        }
        // Each narrows what's already in reach, never replaces it.
        if (filters.search) and(where, { title: { contains: filters.search, mode: "insensitive" } })
        if (filters.employeeId) and(where, { assignees: { some: { id: filters.employeeId } } })
        for (const narrower of placeFilters(filters.clientId)) and(where, narrower)

        const found = await stillRenewing(prisma, where)
        const [clients, zones] = await Promise.all([
            prisma.client.findMany({ where: { id: { in: [...new Set(found.flatMap(f => f.obl.clientId ?? []))] } }, select: { id: true, name: true, nameAr: true } }),
            prisma.company.findMany({ where: { id: { in: [...new Set(found.flatMap(f => f.obl.companyId ?? []))] } }, select: { id: true, timezone: true } }),
        ])
        const clientOf = new Map(clients.map(c => [c.id, { name: c.name, nameAr: c.nameAr }]))
        const zoneOf = new Map(zones.map(z => [z.id, z.timezone]))
        return found.map(({ obl, next }) => {
            const zone = (obl.companyId && zoneOf.get(obl.companyId)) || DEFAULT_TIME_ZONE
            const day = (date: Date) => calendarDateStr(date, zone)
            const once = !!next.repeatBase
            const after = once ? nextRepeat({ ...next, recurrence: obl.recurrence })?.deadline ?? null : null
            return {
                id: obl.id, title: obl.title, client: (obl.clientId && clientOf.get(obl.clientId)) || null, recurrence: obl.recurrence,
                current: day(obl.deadline), next: day(next.deadline), usual: day(usualNext(obl) ?? next.deadline), once,
                keeps: keptOn(obl, zone), from: firstRenewalDay(obl, zone, now),
                then: after && day(after), zone,
                series: { deadline: obl.deadline, recurrence: obl.recurrence, nextDeadline: obl.nextDeadline, repeatBase: obl.repeatBase, repeatDay: obl.repeatDay },
                mayChange: canEditObligationDetails(actor, obl),
            }
        }).sort((a, b) => a.next.localeCompare(b.next) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
    }

    /**
     * Picks the day of the next one of each of these: from then on, or, for
     * `once`, that one alone, the one after it back on the usual date. The one
     * there is now stays as it is, and nobody is told (the owner, 2 January
     * 2027). One that renewed, stopped or was finished with meanwhile, or
     * whose deadline the day no longer comes after, is left as it is and
     * counted.
     */
    static async change(session: { user: Actor }, ids: string[], day: string, once: boolean) {
        return eachOf(session, ids, async (tx, { obl, next }, zone) => {
            if (!renewalDayFits(day, firstRenewalDay(obl, zone, new Date()))) return false
            const series = renewalOn(obl, day, once, zone)
            await tx.obligation.update({ where: { id: obl.id }, data: { ...series, updatedAt: obl.updatedAt } })
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log("CHANGE_OBLIGATION_RENEWAL", "OBLIGATION", obl.id, {
                tx, ...loggedAs(session.user), companyId: obl.companyId,
                details: { title: obl.title, from: next.deadline.toISOString(), to: series.nextDeadline.toISOString(), nextOnly: !!series.repeatBase },
            })
            return true
        })
    }

    /** Stops each of these for good: no next one is made. What there is, and was, stays as it is. */
    static async stop(session: { user: Actor }, ids: string[]) {
        return eachOf(session, ids, async (tx, { obl, next }) => {
            await tx.obligation.update({ where: { id: obl.id }, data: { repeatStoppedAt: new Date(), updatedAt: obl.updatedAt } })
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log("STOP_OBLIGATION_RENEWAL", "OBLIGATION", obl.id, {
                tx, ...loggedAs(session.user), companyId: obl.companyId,
                details: { title: obl.title, nextDeadline: next.deadline.toISOString() },
            })
            return true
        })
    }
}

type Found = Awaited<ReturnType<typeof stillRenewing>>[number]

/**
 * Does `act` to each of these still renewing, read under its lock, so the
 * overnight run, an edit or somebody else's change is either before it or
 * after. How many it did, and how many it left. Refused whole when any isn't
 * this person's to edit, and when it reached none.
 */
async function eachOf(session: { user: Actor }, asked: string[], act: (tx: Prisma.TransactionClient, found: Found, zone: string) => Promise<boolean>) {
    const ids = [...new Set(asked)].sort()
    const theirs = await prisma.obligation.findMany({ where: { id: { in: ids } }, select: { companyId: true, assignees: { select: { id: true, teamLeaderId: true } } } })
    if (!theirs.every(obl => canEditObligationDetails(session.user, obl))) throw new Error("ACCESS_DENIED")
    let changed = 0
    for (let at = 0; at < ids.length; at += IN_ONE_GO) {
        const some = ids.slice(at, at + IN_ONE_GO)
        changed += await prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM "Obligation" WHERE id IN (${Prisma.join(some)}) ORDER BY id FOR NO KEY UPDATE`
            const found = await stillRenewing(tx, { AND: [{ id: { in: some } }, FOR_SOMEONE] })
            const zones = await tx.company.findMany({ where: { id: { in: [...new Set(found.flatMap(f => f.obl.companyId ?? []))] } }, select: { id: true, timezone: true } })
            let done = 0
            for (const one of found) {
                // Reassigned meanwhile, it may be out of their reach now.
                if (!canEditObligationDetails(session.user, one.obl)) continue
                if (await act(tx, one, zones.find(z => z.id === one.obl.companyId)?.timezone || DEFAULT_TIME_ZONE)) done++
            }
            return done
        }, { timeout: 30_000, maxWait: 10_000 })
    }
    if (changed === 0) throw new Error("RENEWAL_CHANGED")
    return { changed, left: ids.length - changed }
}

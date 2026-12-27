import type { Prisma } from "@prisma/client"
import { holdersOf } from "@/lib/permissions/holders"
import type { DecidingPermission } from "@/lib/attendance/punch-access"
import type { NoticeKey, NoticeParam } from "@/lib/notice"
import { NotificationService } from "./notification.service"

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
    const person = await tx.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, teamLeaderId: true } })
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
        params: { name: `${person.firstName} ${person.lastName}`.trim(), ...notice.params },
    }, notice.relatedId, tx)
}

import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { nameInArabic, personName } from "@/lib/names"
import { NOTICE_KINDS } from "@/lib/tax-notices"
import { AUTOMATIC_COLUMNS, AUTOMATIC_FIELD, automaticOf, mayChangeTaxNoticeSettings, type TaxNoticeSettings, type TaxNoticeSettingsAnswer } from "@/lib/tax-notice-settings"
import { portalCompany } from "@/lib/services/client-message-template.service"
import { AuditLogService } from "@/lib/services/audit-log.service"

/** What reaches clients from the Tax Authority by itself, read and changed (TAX_SERVER_PLAN.md §5). */

type Actor = { id: string; role?: string | null }

/** Its owners now, who still work there: one who has left would close it to everyone. */
const ownersOf = (db: Prisma.TransactionClient, companyId: string) => db.user.findMany({
    where: { companyId, status: { in: ["ACTIVE", "OFFLINE"] }, ownerPeriods: { some: { endsAt: null } } },
    select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    orderBy: [{ firstName: "asc" }, { id: "asc" }],
})

async function answer(db: Prisma.TransactionClient, actor: Actor, companyId: string): Promise<TaxNoticeSettingsAnswer> {
    const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: AUTOMATIC_COLUMNS })
    const owners = await ownersOf(db, companyId)
    return {
        automatic: automaticOf(company),
        mayChange: mayChangeTaxNoticeSettings(actor, owners.map(owner => owner.id)),
        owners: owners.map(owner => ({ name: personName(owner, "en"), nameAr: nameInArabic(owner) })),
    }
}

export async function taxNoticeSettings(actor: Actor, companyId: string): Promise<TaxNoticeSettingsAnswer> {
    const company = await portalCompany(companyId)
    return answer(prisma, actor, company.id)
}

/**
 * Changes them for what comes after: no line already there shows or hides.
 * The company's row is held, so a run being saved then is saved as it was.
 */
export async function setTaxNoticeSettings(actor: Actor, companyId: string, automatic: TaxNoticeSettings): Promise<TaxNoticeSettingsAnswer> {
    const company = await portalCompany(companyId)
    return prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${company.id} FOR NO KEY UPDATE`
        const was = await answer(tx, actor, company.id)
        if (!was.mayChange) throw new Error("TAX_NOTICE_SETTINGS_OWNERS")
        const changed = NOTICE_KINDS.filter(kind => was.automatic[kind] !== automatic[kind])
        if (!changed.length) return was
        await tx.company.update({ where: { id: company.id }, data: Object.fromEntries(changed.map(kind => [AUTOMATIC_FIELD[kind], automatic[kind]])) })
        const superAdmin = actor.role === "SUPER_ADMIN"
        await AuditLogService.log("UPDATE_COMPANY", "COMPANY", company.id, {
            tx, userId: superAdmin ? null : actor.id, superAdminId: superAdmin ? actor.id : null,
            details: Object.fromEntries(changed.map(kind => [AUTOMATIC_FIELD[kind], { old: was.automatic[kind], new: automatic[kind] }])),
        })
        return { ...was, automatic }
    })
}

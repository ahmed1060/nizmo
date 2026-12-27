/**
 * What of the Tax Authority's letters, alerts and bell notifications reaches
 * a client's people by itself (TAX_SERVER_PLAN.md §5): a choice for each
 * kind, on the Notifications tab of a company's settings. On, a new one shows
 * in their portal at once, with a notification; off, it stays with staff
 * until someone shows it.
 */

import type { NoticeKind } from "./tax-notices"

export type TaxNoticeSettings = Record<NoticeKind, boolean>

/** The company's own column for each kind. */
export const AUTOMATIC_FIELD = {
    LETTERS: "taxLettersAutomatic", ALERTS: "taxAlertsAutomatic", BELL: "taxBellAutomatic",
} as const satisfies Record<NoticeKind, string>

/** The columns, as Prisma selects them. */
export const AUTOMATIC_COLUMNS = { taxLettersAutomatic: true, taxAlertsAutomatic: true, taxBellAutomatic: true } as const

export const automaticOf = (company: Record<(typeof AUTOMATIC_FIELD)[NoticeKind], boolean>): TaxNoticeSettings =>
    ({ LETTERS: company.taxLettersAutomatic, ALERTS: company.taxAlertsAutomatic, BELL: company.taxBellAutomatic })

/** An owner of the company, by name, for the Admins its choices are closed to. */
export type OwnerName = { name: string; nameAr: string | null }
export type TaxNoticeSettingsAnswer = { automatic: TaxNoticeSettings; mayChange: boolean; owners: OwnerName[] }

/**
 * Who changes it, in their own company: its owner, or its Admins while it has
 * none, and the Super Admin always. The company is the caller's to check.
 */
export function mayChangeTaxNoticeSettings(actor: { id?: string | null; role?: string | null }, ownerIds: readonly string[]): boolean {
    if (actor.role === "SUPER_ADMIN") return true
    if (actor.role !== "ADMIN" || !actor.id) return false
    return ownerIds.length === 0 || ownerIds.includes(actor.id)
}

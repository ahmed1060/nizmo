import type { Prisma } from "@prisma/client"
import { changesOf } from "@/lib/audit-changes"
import { nameInArabic, personName } from "@/lib/names"
import { monthKeyOf, paydayRefusal } from "@/lib/payroll-period"
import type { RollbackWill } from "@/lib/rollback"
import { draftOfPolicy, salaryAdvancePolicyErrors } from "@/lib/salary-advance-policy"
import { calendarParts, DEFAULT_TIME_ZONE } from "@/lib/time"
import { lockMonths } from "./attendance-lock"
import { AuditLogService } from "./audit-log.service"
import { leftCompany } from "./rollback-custody"
import { closed, dayOf, detailsOf, itemsOf, latestOf, type Entry, type RollbackKind } from "./rollback-kind"

/**
 * Rolling back a change to someone's salary, or to a company's settings
 * (LATER_CHANGES_PLAN.md §7.66): what it was before, from the entry itself,
 * while it's still as the change left it.
 */

type Change = { old: unknown; new: unknown }
const changed = (value: unknown): value is Change => !!value && typeof value === "object" && "old" in value && "new" in value

/** The salary an edit changed, and nothing else with it. */
const salaryOf = (entry: Pick<Entry, "action" | "details">): { from: number; to: number } | null => {
    const details = detailsOf(entry), { salary } = details
    return Object.keys(details).length === 1 && changed(salary) && typeof salary.old === "number" && typeof salary.new === "number" ? { from: salary.old, to: salary.new } : null
}

const PERSON = {
    id: true, companyId: true, status: true, salary: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true,
    company: { select: { timezone: true } },
    SalaryChange: { orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }], take: 1 },
    finalSettlements: { orderBy: { createdAt: "desc" as const }, take: 1, select: { createdAt: true } },
} satisfies Prisma.UserSelect
type Paid = Prisma.UserGetPayload<{ select: typeof PERSON }>
type Salary = { person: Paid; change: Paid["SalaryChange"][number]; month: string; from: number }

/** A salary changed goes back to what was set before, from the same month, while that month isn't paid. The change stays in the history, with this after it. */
export const SALARIES: RollbackKind<Salary> = {
    actions: ["UPDATE_USER"],
    // Only their last one, one rolled back since included: what stands then is that rollback's, and has no entry of its own to undo.
    offered: entry => !!salaryOf(entry),
    async read(db, entries) {
        const ids = itemsOf(entries)
        const [people, latest] = await Promise.all([db.user.findMany({ where: { id: { in: ids } }, select: PERSON }), latestOf(db, ids, ["UPDATE_USER"], e => "salary" in detailsOf(e))])
        const companyIds = [...new Set(people.flatMap(p => p.companyId ?? []))]
        const runs = companyIds.length ? await db.payrollRun.findMany({
            where: { companyId: { in: companyIds }, status: { in: ["APPROVED", "PAID"] } }, orderBy: [{ year: "desc" }, { month: "desc" }], distinct: ["companyId"], select: { companyId: true, year: true, month: true },
        }) : []
        const lastPaid = new Map(runs.map(r => [r.companyId, monthKeyOf(r.year, r.month)])), byId = new Map(people.map(p => [p.id, p]))
        return entry => {
            const person = byId.get(entry.entityId), salary = salaryOf(entry)
            if (!person || !salary) return closed("GONE")
            const change = person.SalaryChange[0]
            if (!change || Number(change.monthlyAmount) !== salary.to || Number(person.salary) !== salary.to || latest.get(person.id) !== entry.id) return closed("CHANGED")
            const { year, month } = calendarParts(change.effectiveFrom, person.company?.timezone ?? DEFAULT_TIME_ZONE), from = monthKeyOf(year, month)
            const settled = person.finalSettlements[0]
            return {
                row: { person, change, month: from, from: salary.from },
                why: person.companyId === null || leftCompany(person, person.companyId) ? "LEFT"
                    : (lastPaid.get(person.companyId) ?? "") >= from || (settled && settled.createdAt >= change.createdAt) ? "MONTH_PAID" : null,
                item: { seenAt: change.id, will: "UPDATE_SALARY", amount: salary.from.toFixed(2), month: from, name: personName(person, "en"), nameAr: nameInArabic(person) },
            }
        }
    },
    // The month's, as approving its payroll takes it, then the person.
    lock: async (tx, _entry, { person, month }) => {
        if (person.companyId) await lockMonths(tx, person.companyId, [month])
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${person.id} FOR NO KEY UPDATE`
    },
    async undo(entry, { person, change, from }, { by, reason }) {
        const { SalaryHistoryService } = await import("./salary-history.service")
        await SalaryHistoryService.undo(by.tx, { change, salary: from, reason, createdById: by.superAdminId })
        await AuditLogService.log("ROLL_BACK", "USER", person.id, {
            ...by, ...changesOf({ salary: Number(person.salary) }, { salary: from }),
            details: { companyId: person.companyId, effectiveFrom: dayOf(change.effectiveFrom), rolledBack: entry.action, reason },
        })
        // Attendance prices days at the salary in force on them.
        return async () => {
            const { recomputeForPersonFrom } = await import("./attendance-recompute")
            await recomputeForPersonFrom(person.id, change.effectiveFrom)
        }
    },
}

/**
 * The settings that only say how things are done from now on. Not here: a
 * name or a logo, whose file is gone; a time zone or the day payroll closes,
 * which move days between months; custody and ratings, which change what's
 * there as they're switched; and what guards an account or a terminal.
 */
const SETTINGS = {
    payrollDay: true, paydayLastDay: true, paydayNextMonth: true, paydayMove: true, payslipsVisible: true, debtRecoveryPercent: true,
    brandColour: true, autoVerifyLocation: true, costNamesFromListOnly: true, permissionLeftShown: true,
    ratingDetailsShown: true, employeeAppraisal: true, appraisalTopForEveryone: true, companyReportsOn: true, clientExpenseCorrections: true, receiptsAsked: true, receiptFrom: true,
    adminSettingsEnabled: true, adminSettingsTabs: true,
    salaryAdvanceMaxMonths: true, salaryAdvanceMinServiceMonths: true, salaryAdvanceOneOpen: true, salaryAdvanceInstallmentPercent: true, debtsLimitPercent: true, salaryAdvanceOverLimit: true,
} as const satisfies Prisma.CompanySelect
const COMPANY = { ...SETTINGS, id: true, name: true, nameAr: true, payrollCloseDay: true } as const
type Company = Prisma.CompanyGetPayload<{ select: typeof COMPANY }>
type Setting = keyof typeof SETTINGS

/** Each setting an entry changed, or null where it changed something that isn't put back this way. */
export function settingsOf(entry: Pick<Entry, "details">): [Setting, Change][] | null {
    const all = Object.entries(detailsOf(entry))
    return all.length > 0 && all.every(([key, value]) => key in SETTINGS && changed(value)) ? all as [Setting, Change][] : null
}

/** A setting as it's compared: an amount by its figure, and a list by what's in it. */
const plain = (value: unknown): string => {
    if (Array.isArray(value)) return JSON.stringify([...value].sort())
    const figure = value !== null && typeof value !== "boolean" && value !== "" ? Number(value) : NaN
    return JSON.stringify(Number.isNaN(figure) ? value ?? null : figure)
}

/**
 * Whether the settings put back break a rule saving them asks for, with what
 * was changed since: payday after the month closes, a salary advance's limits
 * (Codex on PR 600), the top of the appraisal shown only with the appraisal
 * on, and cost names only from a list that has some.
 */
function breaksRule(back: Company, keys: Setting[], costNames: boolean): boolean {
    const has = (...those: Setting[]) => keys.some(key => those.includes(key))
    if (has("payrollDay", "paydayLastDay", "paydayNextMonth", "paydayMove")
        && paydayRefusal({ day: back.payrollDay, lastDay: back.paydayLastDay, nextMonth: back.paydayNextMonth, move: back.paydayMove }, back.payrollCloseDay)) return true
    if (has("salaryAdvanceMaxMonths", "salaryAdvanceMinServiceMonths", "salaryAdvanceInstallmentPercent", "debtsLimitPercent") && Object.keys(salaryAdvancePolicyErrors(draftOfPolicy({
        maxMonths: Number(back.salaryAdvanceMaxMonths), minServiceMonths: Number(back.salaryAdvanceMinServiceMonths), oneOpen: back.salaryAdvanceOneOpen,
        installmentPercent: Number(back.salaryAdvanceInstallmentPercent), debtsPercent: Number(back.debtsLimitPercent), overLimit: back.salaryAdvanceOverLimit,
    }))).length > 0) return true
    if (has("appraisalTopForEveryone") && back.appraisalTopForEveryone && !back.employeeAppraisal) return true
    return has("costNamesFromListOnly") && back.costNamesFromListOnly && !costNames
}

/** Settings changed go back to what they were, together, while each is still what they were changed to. */
export const COMPANIES: RollbackKind<Company> = {
    actions: ["UPDATE_COMPANY", "UPDATE_SALARY_ADVANCE_POLICY"],
    offered: entry => !!settingsOf(entry),
    async read(db, entries) {
        const rows = await db.company.findMany({ where: { id: { in: itemsOf(entries) } }, select: COMPANY })
        const byId = new Map(rows.map(c => [c.id, c])), listed = entries.filter(e => settingsOf(e)?.some(([key, value]) => key === "costNamesFromListOnly" && value.old === true))
        const names = listed.length ? await db.listEntry.findMany({ where: { companyId: { in: itemsOf(listed) }, kind: "COST_NAME", archivedAt: null }, distinct: ["companyId"], select: { companyId: true } }) : []
        return entry => {
            const row = byId.get(entry.entityId), settings = settingsOf(entry)
            if (!row || !settings) return closed("GONE")
            const back = { ...row, ...Object.fromEntries(settings.map(([key, value]) => [key, value.old])) } as Company
            const refused = breaksRule(back, settings.map(([key]) => key), names.some(n => n.companyId === row.id))
            return {
                row, why: refused || settings.some(([key, value]) => plain(row[key]) !== plain(value.new)) ? "CHANGED" : null,
                item: { seenAt: settings.map(([key]) => `${key}:${plain(row[key])}`).join(), will: entry.action as RollbackWill, name: row.name, nameAr: row.nameAr },
            }
        }
    },
    lock: async (tx, _entry, row) => { await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${row.id} FOR UPDATE` },
    async undo(entry, row, { by, reason }) {
        const settings = settingsOf(entry)!
        await by.tx.company.update({ where: { id: row.id }, data: Object.fromEntries(settings.map(([key, value]) => [key, value.old])) as Prisma.CompanyUpdateInput })
        const side = (of: "old" | "new") => Object.fromEntries(settings.map(([key, value]) => [key, value[of]]))
        await AuditLogService.log("ROLL_BACK", "COMPANY", row.id, { ...by, ...changesOf(side("new"), side("old")), details: { companyId: row.id, rolledBack: entry.action, reason } })
    },
}

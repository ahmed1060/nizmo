import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { AUDIT_LOG_DAYS } from "@/lib/audit-codes"
import { BY_NIZMO } from "@/lib/audit-marks"
import { monthTitle } from "@/lib/calendar-text"
import {
    CLIENT_ACTIONS, COMPANY_ITEMS, DONE_BY, PLATFORM_ACTIONS, byClient, idsIn, isId, isObject, isPersonItem, keptName, namesItem, personOf, seesItem, shownEntry,
    type CompanyAuditEntry, type CompanyAuditList, type DoneBy, type DoneByKind, type Named, type NamedKind, type Reader, type StoredEntry,
} from "@/lib/company-audit"
import { mayTerminals } from "@/lib/attendance/terminals-access"
import { visibleSettingsTabs } from "@/lib/company-settings-access"
import { dayRange } from "@/lib/day-range"
import { sessionHasModule } from "@/lib/features/require"
import { nameIn, personName, type PersonNames, type TwoLanguages } from "@/lib/names"
import { canCompanyWide, type Actor } from "@/lib/permissions/can"
import { AppraisalService } from "@/lib/services/appraisal.service"
import { seesAllClients } from "@/lib/services/client-visibility"
import { CompanyService } from "@/lib/services/company.service"
import { mayTaxServer } from "@/lib/tax-server/access"
import { DEFAULT_TIME_ZONE } from "@/lib/time"
import type { Locale } from "@/lib/translations"

/**
 * A company's own audit log, for its people who hold `audit.view`
 * (ROLES_PLAN.md §3.2, audit-view). One company's, and never what's Nizmo's
 * own: which kinds of entry and what each says to whom is lib/company-audit.ts's
 * to decide. Everything a reader may not see is left out here, on the server,
 * so no answer carries it. The Super Admin's log of every company is
 * AuditLogService.getMany.
 */
export type CompanyAuditFilters = {
    search?: string
    entityType?: string
    action?: string
    /** One of the company's people by ID, or one of DONE_BY. */
    doneBy?: string
    startDate?: string
    endDate?: string
}

type Names = Map<string, TwoLanguages>
const LIGHT = { id: true, action: true, entityType: true, entityId: true, userId: true, superAdminId: true, details: true, before: true, after: true } as const
const both = (p: PersonNames): TwoLanguages => ({ en: personName(p, "en"), ar: personName(p, "ar") })
const same = (name: string): TwoLanguages => ({ en: name, ar: name })
const PERSON = { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, role: true, status: true } as const
const NAMED = { id: true, name: true, nameAr: true } as const

/** The company's entries: those that name it, and from before entries did, those its people made, as the Super Admin's list finds them. */
function ofCompany(companyId: string): Prisma.AuditLogWhereInput {
    return {
        AND: [
            { OR: [{ companyId }, { companyId: null, user: { companyId } }] },
            { entityType: { in: [...COMPANY_ITEMS] } },
            { action: { notIn: [...PLATFORM_ACTIONS] } },
            { createdAt: { gte: new Date(Date.now() - AUDIT_LOG_DAYS * 86_400_000) } },
        ],
    }
}

const BY_CLIENT: Prisma.AuditLogWhereInput = { userId: null, superAdminId: null, entityType: "VENDOR", action: { in: [...CLIENT_ACTIONS] } }
const DONE: Record<DoneByKind, Prisma.AuditLogWhereInput> = {
    NIZMO: { superAdminId: { not: null } },
    CLIENT: BY_CLIENT,
    SYSTEM: { userId: null, superAdminId: null, NOT: BY_CLIENT },
}

function filtered(companyId: string, filters: CompanyAuditFilters): Prisma.AuditLogWhereInput {
    const days = dayRange(filters.startDate, filters.endDate, DEFAULT_TIME_ZONE)
    const kind = DONE_BY.find(k => k === filters.doneBy)
    return {
        AND: [
            ofCompany(companyId),
            ...(filters.entityType ? [{ entityType: filters.entityType }] : []),
            ...(filters.action ? [{ action: filters.action }] : []),
            ...(kind ? [DONE[kind]] : filters.doneBy ? [{ userId: filters.doneBy }] : []),
            ...(days ? [{ createdAt: days }] : []),
        ],
    }
}

/**
 * What an item with no name of its own is called by: a client's cost by the
 * client, and more time by the work it was asked on. No other is ever called
 * by something else it mentions, which its reader may not be able to open.
 */
function calledBy(entityType: string, details: Record<string, unknown>): unknown {
    if (["CLIENT_EXPENSE", "CLIENT_FEE", "CLIENT_STATEMENT"].includes(entityType)) return details.clientId
    return entityType === "DEADLINE_REQUEST" ? details.obligationId || details.taskId : null
}

/** What each entry's item is called, in both languages; none for one with no name of its own. */
async function itemsOf(companyId: string, entries: StoredEntry[]): Promise<{ names: Names; people: Map<string, string>; live: Set<string>; clientOf: Map<string, string>; taskCosts: Set<string> }> {
    const ids = (...types: string[]) => [...new Set(entries.filter(e => types.includes(e.entityType)).map(e => e.entityId))]
    const inIds = (...types: string[]) => ({ in: ids(...types) })
    // Whose request, advance or debt it is, where the entry doesn't say.
    const [dayOffs, advances, debts, expenses] = await Promise.all([
        prisma.dayOffRequest.findMany({ where: { id: inIds("DAY_OFF_REQUEST"), user: { companyId } }, select: { id: true, userId: true } }),
        prisma.salaryAdvance.findMany({ where: { id: inIds("SALARY_ADVANCE"), companyId }, select: { id: true, userId: true } }),
        prisma.debt.findMany({ where: { id: inIds("DEBT"), companyId }, select: { id: true, userId: true } }),
        prisma.expense.findMany({ where: { id: inIds("EXPENSE"), companyId }, select: { id: true, userId: true, taskCostId: true } }),
    ])
    // A task's cost paid back, which its entry doesn't always say. One paid whose row is gone is read as a task's too, so it's shown to nobody it may not be.
    const standalone = new Set(expenses.filter(e => !e.taskCostId).map(e => e.id)), found = new Set(expenses.map(e => e.id))
    const taskCosts = new Set(entries.filter(e => e.entityType === "EXPENSE" && !standalone.has(e.entityId) && (found.has(e.entityId) || e.action === "PAY_EXPENSE" || e.action === "ROLL_BACK")).map(e => e.id))
    const rows = new Map([...dayOffs, ...advances, ...debts, ...expenses].map(row => [row.id, row.userId]))
    const people = new Map(entries.flatMap(e => { const id = personOf(e, rows); return id ? [[e.id, id] as const] : [] }))
    // The client a cost, fee or statement is for, and the work more time was asked on.
    const kept = (key: string, ...types: string[]) => entries.filter(e => types.includes(e.entityType) && isObject(e.details) && isId(e.details[key])).map(e => (e.details as Record<string, string>)[key])
    const clientIds = [...new Set([...ids("VENDOR", "CLIENT"), ...kept("clientId", "CLIENT_EXPENSE", "CLIENT_FEE", "CLIENT_STATEMENT")])]
    const [users, tasks, obligations, clients, sections, records, roles, requests, taskRequests, company] = await Promise.all([
        prisma.user.findMany({ where: { id: { in: [...new Set(people.values())] }, companyId, status: { not: "DELETED" } }, select: PERSON }),
        prisma.task.findMany({ where: { id: { in: [...ids("TASK"), ...kept("taskId", "DEADLINE_REQUEST")] }, companyId }, select: { id: true, title: true } }),
        prisma.obligation.findMany({ where: { id: { in: [...ids("OBLIGATION"), ...kept("obligationId", "DEADLINE_REQUEST")] }, companyId }, select: { id: true, title: true } }),
        prisma.client.findMany({ where: { id: { in: clientIds }, companyId }, select: NAMED }),
        prisma.recordSection.findMany({ where: { id: inIds("SECTION"), client: { companyId } }, select: { id: true, title: true, client: { select: NAMED } } }),
        prisma.clientRecord.findMany({ where: { id: inIds("NOTE"), section: { client: { companyId } } }, select: { id: true, section: { select: { title: true, client: { select: NAMED } } } } }),
        prisma.role.findMany({ where: { id: inIds("ROLE"), companyId }, select: { id: true, name: true } }),
        prisma.request.findMany({ where: { id: inIds("REQUEST"), companyId }, select: { id: true, title: true } }),
        prisma.taskRequest.findMany({ where: { id: inIds("TASK_REQUEST"), companyId }, select: { id: true, title: true } }),
        prisma.company.findMany({ where: { id: companyId }, select: NAMED }),
    ])
    const inSection = (section: { title: string; client: { name: string; nameAr: string | null } }): TwoLanguages => ({
        en: `${section.title}, ${nameIn("en", { en: section.client.name, ar: section.client.nameAr })}`,
        ar: `${section.title}، ${nameIn("ar", { en: section.client.name, ar: section.client.nameAr })}`,
    })
    const byId: Names = new Map([
        ...users.map(u => [u.id, both(u)] as const),
        ...[...tasks, ...obligations, ...requests, ...taskRequests].map(w => [w.id, same(w.title)] as const),
        ...[...clients, ...company].map(c => [c.id, { en: c.name, ar: c.nameAr }] as const),
        ...sections.map(s => [s.id, inSection(s)] as const),
        ...records.map(r => [r.id, inSection(r.section)] as const),
        ...roles.map(r => [r.id, same(r.name)] as const),
    ])
    const names: Names = new Map()
    for (const e of entries) {
        const details = isObject(e.details) ? e.details : {}
        const own = keptName(e)
        const month = e.entityType === "PAYROLL" && typeof details.month === "number" && typeof details.year === "number" ? new Date(details.year, details.month - 1, 1) : null
        // One deleted says what it was called; its account's name is off it.
        const name = month ? { en: monthTitle(month, "en"), ar: monthTitle(month, "ar") }
            : e.action.startsWith("DELETE_") && own && !byId.has(e.entityId) ? same(own)
                : isPersonItem(e.entityType) ? byId.get(people.get(e.id) ?? "")
                    : byId.get(e.entityId) ?? byId.get(String(calledBy(e.entityType, details) ?? ""))
        if (name) names.set(e.id, name)
        else if (own) names.set(e.id, same(own))
    }
    return { names, people, live: new Set(byId.keys()), clientOf: new Map(sections.map(s => [s.id, s.client.id])), taskCosts }
}

/** Every ID in what these entries say, by the company's own names and what each is, for shownEntry to say or hide: another company's is never found, and Nizmo's own people are said as Nizmo. */
async function namesIn(companyId: string, entries: StoredEntry[], locale: Locale): Promise<Map<string, Named>> {
    const ids = [...idsIn(entries.map(e => [e.details, e.before, e.after]))]
    if (ids.length === 0) return new Map()
    const id = { in: ids }
    const [users, admins, tasks, obligations, clients, sections, roles, accounts, locations] = await Promise.all([
        prisma.user.findMany({ where: { id, companyId }, select: PERSON }),
        prisma.superAdmin.findMany({ where: { id }, select: { id: true } }),
        prisma.task.findMany({ where: { id, companyId }, select: { id: true, title: true } }),
        prisma.obligation.findMany({ where: { id, companyId }, select: { id: true, title: true } }),
        prisma.client.findMany({ where: { id, companyId }, select: NAMED }),
        prisma.recordSection.findMany({ where: { id, client: { companyId } }, select: { id: true, title: true } }),
        prisma.role.findMany({ where: { id, companyId }, select: { id: true, name: true } }),
        prisma.cashAccount.findMany({ where: { id, companyId }, select: { id: true, name: true } }),
        prisma.location.findMany({ where: { id, companyId }, select: { id: true, name: true } }),
    ])
    const all = <T extends { id: string }>(kind: NamedKind, rows: T[], name: (row: T) => string) => rows.map((row): [string, Named] => [row.id, { kind, name: name(row) }])
    return new Map([
        ...all("person", users, u => personName(u, locale)),
        ...all("nizmo", admins, () => BY_NIZMO),
        ...all("task", tasks, w => w.title), ...all("obligation", obligations, w => w.title), ...all("section", sections, w => w.title),
        ...all("client", clients, c => nameIn(locale, { en: c.name, ar: c.nameAr })),
        ...all("role", roles, r => r.name), ...all("account", accounts, r => r.name), ...all("location", locations, r => r.name),
    ])
}

/** The page an entry's item opens on, for whoever may open it and only while it's there. */
function hrefOf(reader: Reader, entry: StoredEntry, items: Awaited<ReturnType<typeof itemsOf>>): string | null {
    const person = items.people.get(entry.id)
    if (person) return items.live.has(person) && canCompanyWide(reader, "employees.view") ? `/dashboard/employees/${person}` : null
    if (!items.live.has(entry.entityId) || !seesItem(reader, entry)) return null
    switch (entry.entityType) {
        case "TASK": return `/dashboard/tasks/${entry.entityId}`
        case "OBLIGATION": return `/dashboard/obligations/${entry.entityId}`
        case "VENDOR":
        case "CLIENT": return `/dashboard/clients/${entry.entityId}`
        case "SECTION": return canCompanyWide(reader, "clients.view") ? `/dashboard/clients/${items.clientOf.get(entry.entityId)}` : null
        case "NOTE": return `/dashboard/records/${entry.entityId}`
        default: return null
    }
}

export class CompanyAuditService {
    static async list(actor: Actor & { companyId: string }, filters: CompanyAuditFilters, { page, limit, skip }: { page: number; limit: number; skip: number }, locale: Locale): Promise<CompanyAuditList> {
        const { companyId } = actor
        const reader = await this.readerOf(actor)
        const where = filtered(companyId, filters)
        const newest = [{ createdAt: "desc" as const }, { id: "desc" as const }]
        const [found, offered] = await Promise.all([
            filters.search ? this.matching(reader, companyId, where, filters.search) : null,
            this.offered(companyId, locale),
        ])
        const [rows, total] = await Promise.all([
            prisma.auditLog.findMany({
                where: found ? { id: { in: found.slice(skip, skip + limit) } } : where,
                ...(found ? {} : { skip, take: limit }),
                orderBy: newest,
                select: { ...LIGHT, createdAt: true, user: { select: { ...PERSON, companyId: true } } },
            }),
            found ? found.length : prisma.auditLog.count({ where }),
        ])
        const [items, names] = await Promise.all([itemsOf(companyId, rows), namesIn(companyId, rows, locale)])
        const nameOf = (id: string) => names.get(id) ?? null
        const data = rows.map((row): CompanyAuditEntry => {
            const named = namesItem(reader, row) ? items.names.get(row.id) : undefined
            const name = named ? nameIn(locale, named) : null
            const says = shownEntry(reader, { ...row, taskCost: items.taskCosts.has(row.id) }, nameOf, name)
            return {
                id: row.id, action: row.action, createdAt: row.createdAt.toISOString(),
                item: { type: row.entityType, name, href: name ? hrefOf(reader, row, items) : null },
                by: this.by(actor, row, locale),
                hidden: says.hidden,
                details: says.hidden ? null : says.details, before: says.hidden ? null : says.before, after: says.hidden ? null : says.after,
            }
        })
        return { data, total, page, totalPages: Math.ceil(total / limit), offered }
    }

    /** The reader with what of their company's settings is theirs to see, as the settings' own pages ask it. */
    private static async readerOf(actor: Actor & { companyId: string }): Promise<Reader> {
        const [company, appraisal] = await Promise.all([CompanyService.settingsExposure(actor.companyId), AppraisalService.settings(actor.companyId)])
        return {
            ...actor,
            has: module => sessionHasModule({ user: actor }, module),
            settings: {
                tabs: company ? visibleSettingsTabs(actor, company) : [],
                terminals: !!company && mayTerminals(actor, company),
                taxServer: !!company && mayTaxServer(actor, company),
                appraisals: !!appraisal?.employeeAppraisal && canCompanyWide(actor, "employees.view_appraisal"),
            },
        }
    }

    private static by(actor: Actor & { companyId: string }, row: StoredEntry & { user: (PersonNames & { id: string; role: string; companyId: string | null }) | null }, locale: Locale): DoneBy {
        if (row.superAdminId) return { kind: "nizmo" }
        // Another company's person is nobody this one is told of.
        if (row.user?.companyId === actor.companyId) return { kind: "person", id: row.user.id, name: personName(row.user, locale), role: row.user.role }
        if (byClient(row)) {
            const person = isObject(row.details) && typeof row.details.person === "string" ? row.details.person : null
            return { kind: "client", name: seesAllClients(actor) && canCompanyWide(actor, "client_accounts.view") ? person : null }
        }
        return { kind: "system" }
    }

    /**
     * The entries whose item's name has these letters, newest first: by the
     * names this reader is shown, in either language, so a search finds
     * nothing they aren't. An entry keeps its item's ID and not its name, so
     * they're read and matched here, no further back than the log is kept.
     */
    private static async matching(reader: Reader, companyId: string, where: Prisma.AuditLogWhereInput, search: string): Promise<string[]> {
        const rows = await prisma.auditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: LIGHT })
        const readable = rows.filter(row => namesItem(reader, row))
        const { names } = await itemsOf(companyId, readable)
        const letters = search.trim().toLowerCase()
        return readable.filter(row => {
            const name = names.get(row.id)
            return !!name && [name.en, name.ar].some(text => text?.toLowerCase().includes(letters))
        }).map(row => row.id)
    }

    /** What the filters offer: the people, items and actions the company's log has, and no others. */
    private static async offered(companyId: string, locale: Locale): Promise<CompanyAuditList["offered"]> {
        const groups = await prisma.auditLog.groupBy({ by: ["action", "entityType", "userId", "superAdminId"], where: ofCompany(companyId) })
        const people = await prisma.user.findMany({ where: { id: { in: [...new Set(groups.flatMap(g => g.userId ?? []))] }, companyId }, select: PERSON })
        const has: Record<DoneByKind, boolean> = {
            NIZMO: groups.some(g => g.superAdminId), CLIENT: groups.some(byClient), SYSTEM: groups.some(g => !g.userId && !g.superAdminId && !byClient(g)),
        }
        return {
            people: people.map(p => ({ id: p.id, name: personName(p, locale) })),
            doneBy: DONE_BY.filter(kind => has[kind]),
            items: [...new Set(groups.map(g => g.entityType))].sort(),
            actions: [...new Set(groups.map(g => g.action))].sort(),
        }
    }
}

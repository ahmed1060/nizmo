import { describe, it, expect, vi, beforeEach } from "vitest"
import { BUILT_IN_GRANTS } from "./permissions/built-in"
import type { Permission } from "./permissions/catalogue"
import { encodeGrants, type Grants } from "./permissions/grants"
import type { CompanyAuditList } from "./company-audit"

/**
 * A company's own audit log, as the server answers it (ROLES_PLAN.md §3.2,
 * audit-view): who may ask, whose entries they get, how they're found, and
 * what each is said to be on and by.
 */

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const model = () => ({ findMany: vi.fn(async (_: any): Promise<any[]> => []) })
const db = {
    auditLog: { findMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() },
    user: model(), superAdmin: model(), task: model(), obligation: model(), client: model(), recordSection: model(), clientRecord: model(), role: model(),
    request: model(), taskRequest: model(), company: model(), dayOffRequest: model(), salaryAdvance: model(), debt: model(), expense: model(), cashAccount: model(), location: model(),
}
/** What of its settings the company's people are shown (CompanyService.settingsExposure). */
const ALL_TABS = ["general", "branding", "payroll", "attendance", "tasks", "obligations"]
const exposure = (adminSettingsTabs: string[]) => ({ id: "c1", adminSettingsEnabled: true, adminSettingsTabs, terminalsSetupByCompany: true, taxServerSetupByCompany: true, package: null })
const company = Object.assign(db.company, { findUnique: vi.fn(async (_: any): Promise<any> => null) })
const state = { session: null as any }
vi.mock("@/lib/prisma", () => ({ prisma: db }))
vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))

const { GET } = await import("@/app/api/audit-logs/route")

const MONA = { id: id(1), firstName: "Mona", lastName: "Fouad", firstNameAr: "منى", lastNameAr: "فؤاد", role: "ADMIN", status: "ACTIVE", companyId: "c1" }
const LAILA = { id: id(2), firstName: "Laila", lastName: "Ahmed", firstNameAr: "ليلى", lastNameAr: "أحمد", role: "EMPLOYEE", status: "ACTIVE", companyId: "c1" }
const row = (e: Record<string, unknown>) => ({
    id: "a1", action: "UPDATE_TASK", entityType: "TASK", entityId: id(3), userId: MONA.id, superAdminId: null, details: null, before: null, after: null,
    createdAt: new Date("2026-12-31T10:00:00Z"), user: MONA, ...e,
})
const granted = (grants: Grants) => ({ user: { id: "me", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants(grants) } })
const holding = (...permissions: Permission[]) => granted(Object.fromEntries(["audit.view", ...permissions].map(p => [p, "COMPANY"])) as Grants)
const ADMIN = () => granted({ ...BUILT_IN_GRANTS.ADMIN, "audit.view": "COMPANY" })
/** By the IDs asked for and, as every one must be, in this company. */
const table = (rows: { id: string }[]) => async ({ where }: any) => {
    expect(JSON.stringify(where)).toContain('"companyId":"c1"')
    return rows.filter(r => where.id.in.includes(r.id))
}

async function ask(query = "", { session = ADMIN(), locale = "en" }: { session?: any; locale?: string } = {}) {
    state.session = session
    const res = await GET(new Request(`https://nizmo.test/api/audit-logs${query}`, { headers: { cookie: `NEXT_LOCALE=${locale}` } }) as any, undefined as any)
    return { status: res.status, list: (await res.json()).data as CompanyAuditList }
}

beforeEach(() => {
    vi.clearAllMocks()
    for (const one of Object.values(db)) if (one !== db.auditLog) (one as any).findMany.mockResolvedValue([])
    db.auditLog.findMany.mockResolvedValue([])
    db.auditLog.count.mockResolvedValue(0)
    db.auditLog.groupBy.mockResolvedValue([])
    company.findUnique.mockResolvedValue(exposure(ALL_TABS))
    db.user.findMany.mockImplementation(table([MONA, LAILA]))
    db.task.findMany.mockImplementation(table([{ id: id(3), title: "VAT return" } as any]))
    db.client.findMany.mockImplementation(table([{ id: id(4), name: "Horizon Trading", nameAr: "الأفق للتجارة" } as any]))
})
/** Every condition the list was asked with, flattened. */
const conditions = () => {
    const flat = (w: any): any[] => Array.isArray(w?.AND) ? w.AND.flatMap(flat) : [w]
    return flat(db.auditLog.findMany.mock.calls[0][0].where)
}

describe("who may ask", () => {
    it("is whoever's role has it, and no built-in role as it starts", async () => {
        for (const role of ["ADMIN", "TEAM_LEADER", "EMPLOYEE"] as const) {
            expect((await ask("", { session: { user: { id: "me", role, companyId: "c1", grants: encodeGrants(BUILT_IN_GRANTS[role]) } } })).status, role).toBe(403)
        }
        expect(db.auditLog.findMany).not.toHaveBeenCalled()
        expect((await ask()).status).toBe(200)
        expect((await ask("", { session: null })).status).toBe(401)
    })

    it("isn't the Super Admin, whose own list is every company's", async () => {
        expect((await ask("", { session: { user: { id: "sa", role: "SUPER_ADMIN" } } })).status).toBe(403)
    })
})

describe("whose entries", () => {
    it("are their own company's, whatever company is asked for, and never Nizmo's own", async () => {
        await ask("?companyId=c2&entityType=SYSTEM&action=SYSTEM_API_ERROR")
        const all = conditions()
        expect(all[0]).toEqual({ OR: [{ companyId: "c1" }, { companyId: null, user: { companyId: "c1" } }] })
        expect(JSON.stringify(all)).not.toContain("c2")
        const items = all.find(w => w.entityType?.in).entityType.in
        for (const own of ["SYSTEM", "SUPER_ADMIN", "PACKAGE", "COMPANY_PAYMENT"]) expect(items).not.toContain(own)
        expect(items).toContain("TASK")
        expect(all.find(w => w.action?.notIn).action.notIn).toContain("SYSTEM_API_ERROR")
        // The count, and what the filters offer, are of the same entries.
        expect(db.auditLog.count.mock.calls[0][0].where).toEqual(db.auditLog.findMany.mock.calls[0][0].where)
        expect(db.auditLog.groupBy.mock.calls[0][0].where.AND[0]).toEqual(all[0])
    })

    it("go no further back than the log is kept", async () => {
        await ask()
        const since = conditions().find(w => w.createdAt?.gte).createdAt.gte as Date
        expect(Math.round((Date.now() - since.getTime()) / 86_400_000)).toBe(90)
    })

    it("are narrowed by who, what and when", async () => {
        await ask(`?doneBy=${LAILA.id}&entityType=TASK&action=DELETE_TASK&startDate=2026-12-01&endDate=2026-12-31&page=3&limit=20`)
        expect(conditions()).toEqual(expect.arrayContaining([{ userId: LAILA.id }, { entityType: "TASK" }, { action: "DELETE_TASK" }]))
        expect(conditions().filter(w => w.createdAt)).toHaveLength(2)
        expect(db.auditLog.findMany.mock.calls[0][0]).toMatchObject({ skip: 40, take: 20 })
        db.auditLog.findMany.mockClear()
        await ask("?doneBy=NIZMO&startDate=nonsense")
        expect(conditions()).toContainEqual({ superAdminId: { not: null } })
        expect(conditions().filter(w => w.createdAt)).toHaveLength(1)
    })
})

describe("what each entry says", () => {
    it("names its item and who did it in the page's language, with a link to what they may open", async () => {
        db.auditLog.findMany.mockResolvedValue([row({ details: { clientId: id(4), companyId: "c1" } }), row({ id: "a2", action: "ADD_BONUS", entityType: "SALARY", entityId: LAILA.id, details: { targetUserId: LAILA.id, amount: 100 } })])
        db.auditLog.count.mockResolvedValue(41)
        const { list } = await ask("", { locale: "ar" })
        expect(list).toMatchObject({ total: 41, page: 1, totalPages: 3 })
        expect(list.data[0]).toEqual({
            id: "a1", action: "UPDATE_TASK", createdAt: "2026-12-31T10:00:00.000Z", item: { type: "TASK", name: "VAT return", href: `/dashboard/tasks/${id(3)}` },
            by: { kind: "person", id: MONA.id, name: "منى فؤاد", role: "ADMIN" }, hidden: false, details: { clientName: "الأفق للتجارة" }, before: null, after: null,
        })
        expect(list.data[1]).toMatchObject({ item: { name: "ليلى أحمد", href: `/dashboard/employees/${LAILA.id}` }, details: { amount: 100 } })
    })

    it("says the Super Admin's acts are Nizmo's, and sends no name or email of theirs", async () => {
        db.auditLog.findMany.mockResolvedValue([row({ userId: null, user: null, superAdminId: "sa1", superAdmin: { firstName: "Sam", lastName: "Boss", email: "sam@nizmo.test" }, details: { createdById: id(7), createdBy: "Sam Boss" } })])
        db.superAdmin.findMany.mockResolvedValue([{ id: id(7) }])
        const { list } = await ask()
        expect(list.data[0].by).toEqual({ kind: "nizmo" })
        expect(list.data[0].details).toEqual({ createdBy: "[NIZMO]" })
        expect(JSON.stringify(list)).not.toMatch(/Sam|Boss|sam@|sa1/)
        // Nor asked for: not one column of a Super Admin's but the ID.
        expect(db.auditLog.findMany.mock.calls[0][0].select).not.toHaveProperty("superAdmin")
        expect(db.superAdmin.findMany.mock.calls[0][0].select).toEqual({ id: true })
    })

    it("leaves out what this reader may not open: a pay entry's details, and a task's title", async () => {
        db.auditLog.findMany.mockResolvedValue([
            row({ action: "ADD_DEDUCTION", entityType: "SALARY", entityId: LAILA.id, details: { targetUserId: LAILA.id, amount: 350, reason: "Late" } }),
            row({ id: "a2", before: { title: "VAT return" }, after: { title: "VAT return, December" } }),
        ])
        const { list } = await ask("", { session: holding("employees.view") })
        expect(list.data[0]).toMatchObject({ hidden: true, details: null, item: { name: "Laila Ahmed" }, by: { name: "Mona Fouad" } })
        expect(list.data[1]).toMatchObject({ hidden: true, before: null, after: null, item: { type: "TASK", name: null, href: null } })
        expect(JSON.stringify(list)).not.toMatch(/350|Late|VAT/)
    })

    it("tells the system's acts from a client's person's, named only to whoever sees a client's people", async () => {
        const nobody = { userId: null, user: null }
        db.auditLog.findMany.mockResolvedValue([
            row({ ...nobody, action: "SYSTEM_EMPLOYMENT_STATUS", entityType: "USER", entityId: LAILA.id }),
            row({ ...nobody, id: "a2", action: "CLIENT_SIGN_IN", entityType: "VENDOR", entityId: id(4), details: { person: "Karim", email: "k@x.test" } }),
        ])
        const { list } = await ask()
        expect(list.data.map(e => e.by)).toEqual([{ kind: "system" }, { kind: "client", name: "Karim" }])
        expect((await ask("", { session: holding("clients.view") })).list.data[1]).toMatchObject({ by: { kind: "client", name: null }, hidden: true })
    })

    it("says what a deleted item was called, with no link", async () => {
        db.auditLog.findMany.mockResolvedValue([row({ action: "DELETE_TASK", entityId: id(9), before: { title: "Renew the licence", status: "PENDING" } })])
        expect((await ask()).list.data[0]).toMatchObject({ item: { name: "Renew the licence", href: null }, before: { status: "PENDING" } })
    })
})

describe("what the company's settings and its other items keep to themselves", () => {
    it("is asked of the company itself: a tab the Super Admin hides says nothing here", async () => {
        const recovery = row({ action: "UPDATE_COMPANY", entityType: "COMPANY", entityId: "c1", details: { debtRecoveryPercent: { old: 25, new: 40 } } })
        const place = row({ id: "a2", action: "CREATE_WORK_LOCATION", entityType: "WORK_LOCATION", entityId: id(8), details: { name: "Head office", latitude: 30.1, longitude: 31.2, officeIpRanges: ["10.0.0.0/8"] } })
        db.auditLog.findMany.mockResolvedValue([recovery, place])
        expect((await ask()).list.data).toMatchObject([{ details: { debtRecoveryPercent: { new: 40 } } }, { item: { name: "Head office" }, details: { latitude: 30.1 } }])
        company.findUnique.mockResolvedValue(exposure(["general"]))
        const { list } = await ask()
        expect(list.data).toMatchObject([{ hidden: true, details: null }, { hidden: true, item: { name: null }, details: null }])
        expect(JSON.stringify(list)).not.toMatch(/debtRecovery|Head office|30\.1|10\.0/)
        expect(company.findUnique.mock.calls.every(([{ where }]) => where.id === "c1")).toBe(true)
        // Nor is it found by its name.
        expect((await ask("?search=head")).list.total).toBe(0)
        // No company, no settings.
        company.findUnique.mockResolvedValue(null)
        expect((await ask()).list.data[0].hidden).toBe(true)
    })

    it("doesn't call a deleted record by the task it was renewed in, listed beside that task", async () => {
        // Codex on PR 669.
        db.auditLog.findMany.mockResolvedValue([row({}), row({ id: "a2", action: "RENEW_NOTE", entityType: "NOTE", entityId: id(8), details: { files: 1, taskId: id(3) } })])
        const { list } = await ask("", { session: holding("clients.view_all", "records.view") })
        expect(list.data.map(e => e.item.name)).toEqual([null, null])
        expect(JSON.stringify(list)).not.toContain("VAT")
        expect((await ask("?search=vat", { session: holding("clients.view_all", "records.view") })).list.total).toBe(0)
        // More time is called by its work.
        db.auditLog.findMany.mockResolvedValue([row({ action: "REQUEST_MORE_TIME", entityType: "DEADLINE_REQUEST", entityId: id(9), details: { taskId: id(3), days: 2 } })])
        expect((await ask("", { session: holding("tasks.extend", "tasks.view") })).list.data[0].item.name).toBe("VAT return")
    })

    it("names a renewal's task only to whoever may open tasks", async () => {
        db.auditLog.findMany.mockResolvedValue([row({ action: "RENEW_NOTE", entityType: "NOTE", entityId: id(8), details: { files: 1, taskId: id(3) } })])
        const { list } = await ask("", { session: holding("clients.view_all", "records.view") })
        expect(list.data[0].details).toEqual({ files: 1, taskTitle: "[REDACTED]" })
        expect(JSON.stringify(list)).not.toContain("VAT")
        expect((await ask("", { session: holding("clients.view_all", "records.view", "tasks.view") })).list.data[0].details).toEqual({ files: 1, taskTitle: "VAT return" })
    })
})

describe("an expense's entry", () => {
    it("is a task's cost where its row is, or where a paid one's row is gone", async () => {
        const paid = (n: number) => row({ id: `a${n}`, action: "PAY_EXPENSE", entityType: "EXPENSE", entityId: id(n), details: { forUserId: LAILA.id, amount: `${n}0.00`, way: "SETTLEMENT" } })
        db.auditLog.findMany.mockResolvedValue([paid(5), paid(6), paid(7)])
        db.expense.findMany.mockImplementation(table([{ id: id(5), userId: LAILA.id, taskCostId: null } as any, { id: id(6), userId: LAILA.id, taskCostId: id(8) } as any]))
        const { list } = await ask("", { session: holding("expenses.approve") })
        expect(list.data.map(e => e.hidden)).toEqual([false, true, true])
        expect(JSON.stringify(list)).not.toMatch(/60\.00|70\.00/)
        expect((await ask("", { session: holding("costs.view") })).list.data.map(e => e.hidden)).toEqual([true, false, false])
    })
})

describe("finding one", () => {
    const three = [
        row({ entityType: "VENDOR", action: "UPDATE_VENDOR", entityId: id(4) }),
        row({ id: "a2" }),
        row({ id: "a3", entityType: "USER", action: "UPDATE_USER", entityId: LAILA.id }),
    ]
    beforeEach(() => {
        db.auditLog.findMany.mockImplementation(async ({ where }: any) => where.id ? three.filter(r => where.id.in.includes(r.id)) : three)
    })

    it("is by its item's name, in either language", async () => {
        expect((await ask("?search=horizon")).list).toMatchObject({ total: 1, data: [{ id: "a1" }] })
        expect((await ask(`?search=${encodeURIComponent("ليلى")}`)).list).toMatchObject({ total: 1, data: [{ id: "a3" }] })
        expect((await ask("?search=nobody")).list).toMatchObject({ total: 0, totalPages: 0, data: [] })
    })

    it("finds nothing by a name this reader isn't shown", async () => {
        expect((await ask("?search=horizon", { session: holding("employees.view") })).list.total).toBe(0)
        expect((await ask("?search=laila", { session: holding() })).list.total).toBe(1)
    })
})

describe("what the filters offer", () => {
    it("is what the company's log has: its people, items and actions", async () => {
        db.auditLog.groupBy.mockResolvedValue([
            { action: "UPDATE_TASK", entityType: "TASK", userId: MONA.id, superAdminId: null },
            { action: "CREATE_TASK", entityType: "TASK", userId: null, superAdminId: "sa1" },
            { action: "CLIENT_SIGN_IN", entityType: "VENDOR", userId: null, superAdminId: null },
        ])
        const { list } = await ask()
        expect(list.offered).toEqual({ people: [{ id: MONA.id, name: "Mona Fouad" }], doneBy: ["NIZMO", "CLIENT"], items: ["TASK", "VENDOR"], actions: ["CLIENT_SIGN_IN", "CREATE_TASK", "UPDATE_TASK"] })
    })
})

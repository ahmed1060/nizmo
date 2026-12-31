import { beforeEach, describe, expect, it, vi } from "vitest"
import { RefusalAlerts } from "./services/attendance-refusal-alerts"
import { noticeTarget } from "./notice-target"

/**
 * A sudden rise in a company's refused check-ins (ATTENDANCE_PLAN.md §13.4):
 * told to every Super Admin once, kept up to date while it's open, and gone
 * for all of them once one marks it reviewed. The database is stood in for
 * here by rows in memory; attendance-refusal-alerts.db.test.ts runs it, and
 * the list of people, against Postgres.
 */

type Row = Record<string, any>
const db = vi.hoisted(() => {
    const tables: Record<string, Row[]> = {}
    /** The conditions these queries use: equal, not, in, and the four comparisons. */
    const is = (value: any, wanted: any): boolean => {
        if (wanted === null || typeof wanted !== "object" || wanted instanceof Date) return value === wanted
        return Object.entries(wanted).every(([op, x]: [string, any]) =>
            op === "not" ? value !== x : op === "in" ? x.includes(value) : op === "gt" ? value > x : op === "gte" ? value >= x : op === "lt" ? value < x : op === "lte" ? value <= x : false)
    }
    const found = (table: string, where: Row = {}) => tables[table].filter(row => Object.entries(where).every(([field, wanted]) => is(row[field], wanted)))
    const ordered = (rows: Row[], orderBy?: Row) => {
        const [field, way] = Object.entries(orderBy ?? {})[0] ?? []
        return field ? [...rows].sort((a, b) => (a[field] - b[field]) * (way === "desc" ? -1 : 1)) : rows
    }
    const least = (rows: Row[], field: string) => rows.reduce<Date | null>((first, r) => (!first || r[field] < first ? r[field] : first), null)
    const model = (table: string) => ({
        findMany: async ({ where, orderBy }: Row = {}) => ordered(found(table, where), orderBy),
        findFirst: async ({ where, orderBy }: Row) => ordered(found(table, where), orderBy)[0] ?? null,
        findUnique: async ({ where }: Row) => found(table, where)[0] ?? null,
        count: async ({ where }: Row) => found(table, where).length,
        updateMany: async ({ where, data }: Row) => { const rows = found(table, where); rows.forEach(r => Object.assign(r, data)); return { count: rows.length } },
        createMany: async ({ data }: Row) => { tables[table].push(...data.map((d: Row) => ({ id: `n${tables[table].length}`, read: false, createdAt: tables.now[0].at, userId: null, superAdminId: null, ...d }))) },
        aggregate: async ({ where, _min }: Row) => { const rows = found(table, where), field = Object.keys(_min)[0]; return { _count: { _all: rows.length }, _min: { [field]: least(rows, field) } } },
        groupBy: async ({ where }: Row) => [...Map.groupBy(found(table, where), r => `${r.userId}|${r.reason}`).values()].map(rows => ({ userId: rows[0].userId, reason: rows[0].reason, _count: { _all: rows.length }, _min: { at: least(rows, "at") } })),
    })
    const prisma: Row = { $queryRaw: async () => [], $transaction: async (work: (tx: Row) => unknown) => work(prisma) }
    for (const table of ["notification", "checkInRefusal", "checkInPhone", "auditLog", "company", "superAdmin", "user"]) prisma[table] = model(table)
    return { tables, prisma }
})
vi.mock("@/lib/prisma", () => ({ prisma: db.prisma }))
vi.mock("@/lib/services/audit-log.service", () => ({
    AuditLogService: { log: async (action: string, entityType: string, entityId: string, { tx: _tx, ...rest }: Row) => { db.tables.auditLog.push({ action, entityType, entityId, ...rest, createdAt: db.tables.now[0].at }) } },
}))

const NOW = new Date("2026-12-31T06:40:00Z")
const HOUR = 3_600_000
const hoursAgo = (n: number, from = NOW) => new Date(from.getTime() - n * HOUR)
/** So many refused, each of the next person in turn, a minute apart from this moment on. */
const refused = (n: number, people: number, from: Date, more: Row = {}) => {
    for (let i = 0; i < n; i++) db.tables.checkInRefusal.push({ companyId: "c1", userId: `u${i % people}`, reason: "BAD_SIGNATURE", at: new Date(from.getTime() + i * 60_000), ...more })
}
const at = (now: Date) => { db.tables.now = [{ at: now }] }
const check = (now = NOW, companyId = "c1") => { at(now); return RefusalAlerts.check(companyId, now) }
const notices = () => db.tables.notification
const open = () => notices().filter(n => !n.read)

beforeEach(() => {
    for (const table of ["notification", "checkInRefusal", "checkInPhone", "auditLog", "user"]) db.tables[table] = []
    db.tables.company = [{ id: "c1", name: "Delta", nameAr: "الدلتا", timezone: "Africa/Cairo" }, { id: "c2", name: "Nile", nameAr: null, timezone: "Africa/Cairo" }]
    db.tables.superAdmin = [{ id: "sa1" }, { id: "sa2" }]
    db.tables.checkInPhone = [{ companyId: "c1", requestedAt: hoursAgo(24 * 100) }]
    at(NOW)
})

describe("a rise in refused check-ins", () => {
    it("is told to every Super Admin in red, with the company, how many since when and what's usual", async () => {
        db.tables.user.push({ id: "p1", role: "SUPER_ADMIN", status: "ACTIVE" }, { id: "a1", role: "ADMIN", status: "ACTIVE" })
        // Two a day over the month before.
        for (let day = 2; day <= 31; day++) refused(2, 2, hoursAgo(24 * day - 1))
        refused(12, 4, hoursAgo(1))
        await check()
        expect(notices().map(n => n.superAdminId ?? n.userId)).toEqual(["sa1", "sa2", "p1"])
        const [notice] = notices()
        expect(notice).toMatchObject({ type: "ATTENDANCE_REFUSALS", priority: "CRITICAL", messageKey: "notice_att_refusals_rose" })
        expect(notice.messageParams).toEqual({ company: { key: "notice_name", params: { en: "Delta", ar: "الدلتا" } }, count: 12, usual: 2, date: { date: "2026-12-31" }, time: { time: "07:40" } })
        expect(noticeTarget({ id: "n", userId: null, ...notice } as never)).toBe("/dashboard/check-ins?highlight=c1")
    })

    it("isn't one for fewer than 10, for one or two people, for an approved payroll's month, or where as many are usual", async () => {
        refused(9, 9, hoursAgo(2))
        await check()
        db.tables.checkInRefusal = []
        refused(30, 2, hoursAgo(2))
        await check()
        db.tables.checkInRefusal = []
        refused(30, 9, hoursAgo(2), { reason: "MONTH_LOCKED" })
        await check()
        db.tables.checkInRefusal = []
        for (let day = 2; day <= 31; day++) refused(5, 5, hoursAgo(24 * day - 1))
        refused(14, 7, hoursAgo(1))
        await check()
        expect(notices()).toEqual([])
    })

    it("takes neither another company's nor yesterday's", async () => {
        refused(6, 6, hoursAgo(1))
        refused(6, 6, hoursAgo(1), { companyId: "c2" })
        refused(6, 6, hoursAgo(26))
        await check()
        expect(notices()).toEqual([])
    })

    it("is told once, its count kept as more are refused, and to someone made a Super Admin since", async () => {
        refused(10, 5, hoursAgo(1))
        await check()
        refused(3, 3, NOW)
        db.tables.superAdmin.push({ id: "sa3" })
        // The day after, past the 24 hours it was raised over.
        await check(hoursAgo(-20))
        expect(notices().map(n => n.superAdminId)).toEqual(["sa1", "sa2", "sa3"])
        expect(notices().map(n => n.messageParams.count)).toEqual([13, 13, 13])
        expect(notices().every(n => n.messageParams.time.time === "07:40")).toBe(true)
    })

    it("goes for them all once one has reviewed it, with an entry in the audit log, and what came before counts no more", async () => {
        refused(12, 4, hoursAgo(1))
        await check()
        expect(await RefusalAlerts.review("c1", { superAdminId: "sa1" })).toBe(true)
        expect(open()).toEqual([])
        expect(db.tables.auditLog[0]).toMatchObject({ action: "REVIEW_REFUSED_CHECK_INS", entityType: "COMPANY", entityId: "c1", superAdminId: "sa1", companyId: "c1", details: { refused: 12, people: 4 } })
        // Another of them, a moment after.
        expect(await RefusalAlerts.review("c1", { superAdminId: "sa2" })).toBe(false)
        expect(db.tables.auditLog).toHaveLength(1)

        const later = hoursAgo(-2)
        refused(9, 9, hoursAgo(-1))
        await check(later)
        expect(open()).toEqual([])
        refused(1, 1, later)
        await check(hoursAgo(-2.1))
        expect(open()).toHaveLength(2)
        expect(open()[0].messageParams.count).toBe(10)
    })

    it("goes where everyone it was of has been deleted, or the company, and stays while any of them is left", async () => {
        refused(12, 4, hoursAgo(1))
        await check()
        db.tables.checkInRefusal = db.tables.checkInRefusal.filter(r => r.userId === "u0")
        await RefusalAlerts.clearOrphans()
        expect(open()).toHaveLength(2)
        // Not one for an approved payroll's month either: it's in no rise.
        db.tables.checkInRefusal = [{ ...db.tables.checkInRefusal[0], reason: "MONTH_LOCKED" }]
        await RefusalAlerts.clearOrphans()
        expect(open()).toEqual([])

        db.tables.checkInRefusal = []
        refused(12, 4, hoursAgo(1))
        await check()
        expect(open()).toHaveLength(2)
        // A company's refused check-ins are deleted with it.
        db.tables.company = []
        db.tables.checkInRefusal = []
        await RefusalAlerts.clearOrphans()
        expect(open()).toEqual([])
    })
})

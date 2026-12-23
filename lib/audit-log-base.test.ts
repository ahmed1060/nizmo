import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"

/**
 * The audit log's base (LATER_CHANGES_PLAN.md §7.66, PR 4): what its one
 * migration adds, what an entry is written with, how a company's entries are
 * found, and that none is pruned before its 90 days.
 */

const mockPrisma = {
    auditLog: { findMany: vi.fn(), count: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
    company: { findMany: vi.fn() },
    task: { findUnique: vi.fn() },
}
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }))
vi.mock("@/lib/storage", () => ({ supabase: { storage: { from: () => ({}) } } }))

const { AuditLogService } = await import("./services/audit-log.service")
const { MaintenanceService } = await import("./services/maintenance.service")

beforeEach(() => {
    vi.clearAllMocks()
    mockPrisma.auditLog.findMany.mockResolvedValue([])
    mockPrisma.auditLog.count.mockResolvedValue(0)
    mockPrisma.auditLog.create.mockResolvedValue({ id: "a1" })
    mockPrisma.auditLog.deleteMany.mockResolvedValue({ count: 0 })
    mockPrisma.company.findMany.mockResolvedValue([])
    mockPrisma.task.findUnique.mockResolvedValue({ companyId: "c2" })
})

describe("the migration", () => {
    const sql = readFileSync("prisma/migrations/20270410000000_audit_log_base/migration.sql", "utf8").split("\n").filter(line => !line.startsWith("--")).join("\n")
    const schema = readFileSync("prisma/schema.prisma", "utf8")
    const model = schema.slice(schema.indexOf("model AuditLog {"), schema.indexOf("\n}\n", schema.indexOf("model AuditLog {")))

    it("only adds empty columns and their indexes, so no entry changes and the code live meanwhile still works", () => {
        expect(sql).not.toMatch(/\b(DROP|TRUNCATE|DELETE|UPDATE|INSERT|NOT NULL|DEFAULT|REFERENCES)\b/)
        expect(sql.match(/ALTER TABLE/g)).toEqual(["ALTER TABLE"])
        expect(sql.match(/ADD COLUMN "\w+" \w+/g)).toEqual([
            'ADD COLUMN "companyId" TEXT', 'ADD COLUMN "before" JSONB', 'ADD COLUMN "after" JSONB', 'ADD COLUMN "links" JSONB', 'ADD COLUMN "rollbackOfId" TEXT',
        ])
        expect(sql).toContain('CREATE INDEX "AuditLog_companyId_createdAt_idx" ON "AuditLog"("companyId", "createdAt")')
        expect(sql).toContain('CREATE UNIQUE INDEX "AuditLog_rollbackOfId_key" ON "AuditLog"("rollbackOfId")')
    })

    it("is what the schema says", () => {
        for (const line of [/companyId\s+String\?/, /before\s+Json\?/, /after\s+Json\?/, /links\s+Json\?/, /rollbackOfId\s+String\?\s+@unique/, /@@index\(\[companyId, createdAt\]\)/]) expect(model).toMatch(line)
    })
})

describe("an entry as it's written", () => {
    const written = () => mockPrisma.auditLog.create.mock.calls[0][0].data

    it("names its item's company, whoever did it", async () => {
        await AuditLogService.log("EXTEND_TASK", "TASK", "t2", { superAdminId: "sa1" })
        expect(written()).toMatchObject({ companyId: "c2", userId: null, superAdminId: "sa1" })
    })

    it("takes the company it's given, none among them, without asking", async () => {
        await AuditLogService.log("DELETE_TASK", "TASK", "t2", { superAdminId: "sa1", companyId: "c5" })
        expect(written().companyId).toBe("c5")
        mockPrisma.auditLog.create.mockClear()
        await AuditLogService.log("DELETE_TASK", "TASK", "t2", { superAdminId: "sa1", companyId: null })
        expect(written().companyId).toBeNull()
        expect(mockPrisma.task.findUnique).not.toHaveBeenCalled()
    })

    it("keeps what changed, before and after, and what's linked to it", async () => {
        await AuditLogService.log("UPDATE_EXPENSE", "EXPENSE", "x1", { details: { companyId: "c1" }, before: { amount: "1.00" }, after: { amount: "2.00" }, links: [{ type: "EXPENSE", id: "x1" }] })
        expect(written()).toMatchObject({ companyId: "c1", before: { amount: "1.00" }, after: { amount: "2.00" }, links: [{ type: "EXPENSE", id: "x1" }] })
    })
})

describe("a company's entries", () => {
    it("are those that name it, and older ones by its own people, along with who's picked", async () => {
        await AuditLogService.getMany(0, 20, { companyId: "c1", performedById: "sa1" })
        const { where } = mockPrisma.auditLog.findMany.mock.calls[0][0]
        expect(where.AND).toEqual([{ OR: [{ companyId: "c1" }, { companyId: null, user: { companyId: "c1" } }] }])
        // Neither choice takes the other's place.
        expect(where.OR).toEqual([{ userId: "sa1" }, { superAdminId: "sa1" }])
    })

    it("say which company, for the list of every company's", async () => {
        mockPrisma.auditLog.findMany.mockResolvedValue([
            { id: "new", companyId: "c2", user: null },
            { id: "old", companyId: null, user: { companyId: "c1" } },
            { id: "none", companyId: null, user: null },
            { id: "gone", companyId: "c9", user: null },
        ])
        const one = { id: "c1", name: "Delta", nameAr: null }, two = { id: "c2", name: "Noor", nameAr: "نور" }
        mockPrisma.company.findMany.mockResolvedValue([one, two])
        const { logs } = await AuditLogService.getMany(0, 20)
        expect(mockPrisma.company.findMany.mock.calls[0][0].where).toEqual({ id: { in: ["c2", "c1", "c9"] } })
        expect(logs.map(log => log.company)).toEqual([two, one, null, null])
    })
})

describe("pruning", () => {
    const daysAsked = async (days?: number) => {
        mockPrisma.auditLog.deleteMany.mockClear()
        await MaintenanceService.pruneOldLogs(days)
        return Math.round((Date.now() - mockPrisma.auditLog.deleteMany.mock.calls[0][0].where.createdAt.lt.getTime()) / 86_400_000)
    }

    it("never takes an entry younger than 90 days, whatever number is asked for", async () => {
        for (const days of [undefined, 0, -5, 1, 89, 90]) expect(await daysAsked(days), String(days)).toBe(90)
        expect(await daysAsked(120)).toBe(120)
    })
})

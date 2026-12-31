import { describe, it, expect, vi, beforeEach } from "vitest"
import { BUILT_IN_GRANTS } from "./permissions/built-in"
import { grantRows } from "./permissions/grant-rules"

/**
 * Who starts with the company's own audit log, and how it's given
 * (ROLES_PLAN.md §3.2, audit-view): no role a new company gets has it, and the
 * Super Admin gives it to the locked Admin role with nothing else changed
 * (the owner, 31 December). lib/roles.db.test.ts asks a real database the same.
 */

const LOG = { permission: "audit.view" as const, scope: "COMPANY" as const }
const ADMIN = grantRows(BUILT_IN_GRANTS.ADMIN)
const held = { grants: ADMIN as { permission: string; scope: string }[], version: 1 }
const db = {
    role: {
        findUnique: vi.fn(async (_: any): Promise<any> => ({ id: "r1", companyId: "c1", name: "Admin", description: null, baseRole: "ADMIN", builtIn: "ADMIN", copiedFromTemplateId: null, _count: { users: 1 }, company: { defaultRoleId: null }, ...held })),
        update: vi.fn(async (_: any) => { held.version += 1 }),
        create: vi.fn(async (_: any) => ({})),
    },
    roleGrant: { deleteMany: vi.fn(async (_: any) => ({})), createMany: vi.fn(async ({ data }: any) => { held.grants = data.map(({ permission, scope }: any) => ({ permission, scope })) }) },
    company: { findUnique: vi.fn(async (_: any): Promise<any> => ({ defaultRoleId: null })) },
    auditLog: { create: vi.fn(async (_: any) => ({})) },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
}
vi.mock("@/lib/prisma", () => ({ prisma: db }))
const { RoleService } = await import("./services/role.service")
const sa = { user: { id: "sa", role: "SUPER_ADMIN" } }

beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(held, { grants: ADMIN, version: 1 })
})

describe("the company's audit log", () => {
    it("is in none of the roles a new company gets", async () => {
        await RoleService.seedBuiltInRoles(db as any, "c1")
        expect(db.role.create.mock.calls).toHaveLength(3)
        for (const [{ data }] of db.role.create.mock.calls) {
            const given = data.grants.create.map((g: { permission: string }) => g.permission)
            expect(given.length, data.name).toBeGreaterThan(10)
            expect(given, data.name).not.toContain("audit.view")
        }
    })

    it("is given to the locked Admin role, and taken back, with the rest as it was", async () => {
        await RoleService.update({ id: "r1", grants: [...ADMIN, LOG] }, sa)
        expect(held.grants).toHaveLength(ADMIN.length + 1)
        expect(held.grants.filter(g => g.permission !== "audit.view")).toEqual(ADMIN)
        // Its holders' sessions reload with it.
        expect(held.version).toBe(2)
        await RoleService.update({ id: "r1", grants: ADMIN }, sa)
        expect(held.grants).toEqual(ADMIN)
    })

    it("opens nothing else on that role", async () => {
        const without = ADMIN.filter(g => g.permission !== "tasks.view")
        await expect(RoleService.update({ id: "r1", grants: [...without, LOG] }, sa)).rejects.toThrow("ROLE_LOCKED")
        await expect(RoleService.update({ id: "r1", grants: [...ADMIN, LOG], name: "Boss" }, sa)).rejects.toThrow("ROLE_LOCKED")
        expect(held.grants).toEqual(ADMIN)
    })
})

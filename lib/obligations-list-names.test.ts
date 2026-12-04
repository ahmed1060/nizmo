import { describe, it, expect, vi } from "vitest"
import { prismaMock, as, url } from "./permissions/obligation-access.harness"

/**
 * GET /api/obligations names its people in both languages, with their ids,
 * as the other lists do, for whoever reads it to name them in the page's
 * language (LATER_CHANGES_PLAN.md §7.33, 33c-4). It named them in English only.
 */

const asked: any[] = []
const prisma = new Proxy({}, {
    get(_t, prop: string) {
        const base = prismaMock[prop]
        if (prop === "obligation") return { ...base, findMany: async (args: any) => { asked.push(args); return [] } }
        return base
    },
})

vi.mock("next-auth", async () => ({ getServerSession: async () => (await import("./permissions/obligation-access.harness")).state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ get prisma() { return prisma } }))
vi.mock("@/lib/supabase", () => ({ supabase: { storage: { from: () => ({ remove: async () => ({}) }) } } }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {}, logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notify: async () => {}, notifyMany: async () => {} } }))

describe("GET /api/obligations", () => {
    it("names its people in both languages, with their ids", async () => {
        as("admin")
        asked.length = 0
        const { GET } = await import("@/app/api/obligations/route")
        expect((await GET(new Request(url("/api/obligations")))).status).toBe(200)
        expect(asked[0].include.assignees.select).toEqual({ id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true })
    })
})

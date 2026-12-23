import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { state, prismaMock, as, url, fieldsWritten, PEOPLE, type ActorName } from "./employee-access.harness"
import { SENTENCES_AR } from "@/lib/api-sentences-ar"

/**
 * Deleting an account for good is the Super Admin's alone (ROLES_PLAN.md,
 * LATER_CHANGES_PLAN.md §7.66), through the real route and UserService. No
 * permission gives it: employees.delete is for the ordinary delete, which
 * keeps the record.
 */

vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))
vi.mock("@/lib/supabase", () => ({ supabase: { storage: { from: () => ({ remove: async () => ({}) }) } } }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {}, logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notify: async () => {}, notifyMany: async () => {} } }))
// No custody held: that rule has its own tests (lib/cash-advances.db.test.ts).
vi.mock("@/lib/services/cash-advance.service", () => ({ CashAdvanceService: { hasOutstanding: async () => false, lockPerson: async () => {} } }))

const REFUSAL = "Only the Super Admin deletes an account for good"
const COMPANY_PEOPLE: ActorName[] = ["admin", "otherAdmin", "leader", "employee"]

const erased: string[] = []
const eraseBefore = prismaMock.user.delete
const statusBefore = PEOPLE.loner.status

beforeEach(() => {
    erased.length = 0
    prismaMock.user.delete = async ({ where }: { where: { id: string } }) => { erased.push(where.id); return { id: where.id } }
    // Already deleted the ordinary way, as deleting for good needs.
    PEOPLE.loner.status = "DELETED"
})
afterEach(() => {
    prismaMock.user.delete = eraseBefore
    PEOPLE.loner.status = statusBefore
})

const remove = async (query: string) =>
    (await import("@/app/api/users/route")).DELETE(new Request(url(`/api/users?${query}`), { method: "DELETE" }))
const unconfirmed = (name: ActorName) => { as(name); state.session.user = { ...state.session.user, stepUpAt: null } }

describe("deleting an account for good", () => {
    it.each(COMPANY_PEOPLE)("is refused to a company's people, with a code just entered: %s", async name => {
        as(name)
        const res = await remove("id=loner&permanent=true")
        expect(res.status).toBe(403)
        expect(erased).toEqual([])
        expect(fieldsWritten()).toEqual([])
    })

    it("tells whoever may delete employees why, without asking for a code first", async () => {
        unconfirmed("admin")
        const res = await remove("id=loner&permanent=true")
        expect(res.status).toBe(403)
        const body = await res.json()
        expect(body.error).toBe(REFUSAL)
        expect(body.code).toBeUndefined()
        expect(SENTENCES_AR[REFUSAL]).toBeTruthy()
    })

    it("answers the same whether or not the account is there", async () => {
        as("admin")
        const res = await remove("id=nobody&permanent=true")
        expect(res.status).toBe(403)
        expect((await res.json()).error).toBe(REFUSAL)
    })

    it("asks the Super Admin for a code, and deletes nothing without one", async () => {
        unconfirmed("superAdmin")
        const res = await remove("id=loner&permanent=true")
        expect(res.status).toBe(403)
        expect(await res.json()).toMatchObject({ code: "STEP_UP_REQUIRED" })
        expect(erased).toEqual([])
    })

    it("is done for the Super Admin, once the code is in", async () => {
        as("superAdmin")
        expect((await remove("id=loner&permanent=true")).status).toBe(200)
        expect(erased).toEqual(["loner"])
    })

    it("still needs the ordinary delete first", async () => {
        PEOPLE.loner.status = "ACTIVE"
        as("superAdmin")
        expect((await remove("id=loner&permanent=true")).status).toBe(400)
        expect(erased).toEqual([])
    })

    it("is refused by the service itself, whoever calls it", async () => {
        const { UserService } = await import("@/lib/services/user.service")
        as("admin")
        await expect(UserService.delete("loner", state.session, true)).rejects.toThrow("FORBIDDEN")
        expect(erased).toEqual([])
    })
})

describe("the ordinary delete", () => {
    it("stays with its permission, and keeps the record", async () => {
        PEOPLE.loner.status = "ACTIVE"
        as("admin")
        expect((await remove("id=loner")).status).toBe(200)
        expect(fieldsWritten()).toContain("status")
        expect(erased).toEqual([])
    })
})

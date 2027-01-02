import { describe, it, expect, vi, beforeEach } from "vitest"
import bcrypt from "bcryptjs"

/**
 * The audit entries the rest of Nizmo's acts had none of, or had without what
 * they changed (LATER_CHANGES_PLAN.md §7.66, PR 6): obligations and their
 * comments, payslips sent, an account's own sign-in, and points taken back.
 * That nothing else is without one is lib/audit-coverage.test.ts's.
 */

type Row = Record<string, any>
/** What each read finds: `model.method`. A write answers with what it's given. */
const found: Record<string, unknown> = {}
const db: any = new Proxy({}, {
    get(_t, model: string) {
        if (model === "then") return undefined
        if (model === "$transaction") return async (run: any) => run(db)
        if (model === "$queryRaw" || model === "$executeRaw") return async () => found[model] ?? []
        return new Proxy({}, {
            get: (_m, method: string) => async (args: Row) => {
                const key = `${model}.${method}`
                if (key in found) return typeof found[key] === "function" ? (found[key] as any)(args) : found[key]
                if (method === "updateMany" || method === "deleteMany") return { count: 1 }
                if (method === "count") return 0
                if (method === "findMany" || method === "createMany" || method === "updateManyAndReturn") return []
                return method.startsWith("find") ? null : { id: `${model}-new`, ...args?.data }
            },
        })
    },
})
vi.mock("@/lib/prisma", () => ({ prisma: db }))
vi.mock("@/lib/storage", () => ({ supabase: null }))
vi.mock("@/lib/step-up", () => ({ assertStepUp: async () => {}, assertRecentStepUp: async () => {} }))
vi.mock("@/lib/security", () => ({ verifyResourceAccess: async () => true, isTeamWork: () => true }))
vi.mock("@/lib/mfa-crypto", () => ({ encryptMfaSecret: () => "sealed", decryptMfaSecret: () => "open" }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notify: async () => {}, notifyMany: async () => {} } }))
const mail: string[] = []
vi.mock("@/lib/email", () => ({ sendPlainEmail: async (to: string) => { mail.push(to); return to.endsWith(".invalid") ? "SKIPPED" : "SENT" } }))
const logged: Row[] = []
vi.mock("@/lib/services/audit-log.service", () => ({
    AuditLogService: { log: async (action: string, entityType: string, entityId: string, { tx, ...entry }: Row = {}) => { logged.push(JSON.parse(JSON.stringify({ action, entityType, entityId, inTx: tx === db, ...entry }))) } },
}))

const superAdmin = { user: { id: "sa1", role: "SUPER_ADMIN", name: "Root", companyId: null } } as any
const employee = { user: { id: "e1", role: "EMPLOYEE", name: "Mona Hany", companyId: "c1" } } as any

beforeEach(() => {
    for (const key of Object.keys(found)) delete found[key]
    logged.length = mail.length = 0
})

describe("obligations", () => {
    it("keep the next of a repeating one as the system's, from the one it follows", async () => {
        const { makeRepeat } = await import("./services/obligation.service")
        const last = { id: "o1", title: "VAT return", description: "File it", companyId: "c1", recurrence: "MONTHLY" as const, difficulty: 3, clientId: null, createdById: "a1" }
        await makeRepeat(db, last, { deadline: new Date("2027-01-31T12:00:00Z"), repeatBase: null, repeatDay: 31 }, ["e1"])
        expect(logged).toEqual([{
            action: "CREATE_OBLIGATION", entityType: "OBLIGATION", entityId: "obligation-new", inTx: true, companyId: "c1", userId: null, superAdminId: null,
            after: { title: "VAT return", description: "File it", deadline: "2027-01-31T12:00:00.000Z", recurrence: "MONTHLY", difficulty: 3, clientId: null, assigneeIds: ["e1"] },
            links: [{ type: "OBLIGATION", id: "o1" }], details: { repeatOfId: "o1" },
        }])
    })

    it("keep a comment added, and what one said as it's deleted", async () => {
        found["obligation.findUnique"] = { id: "o1", title: "VAT return", companyId: "c1", createdById: null, assignees: [{ id: "e1" }] }
        found["user.findUnique"] = { firstName: "Mona", lastName: "Hany", firstNameAr: null, lastNameAr: null }
        const { ObligationCommentService } = await import("./services/obligation-comment.service")
        await ObligationCommentService.add("o1", "Waiting on the client", employee)
        found["obligationComment.findUnique"] = { obligationId: "o1", authorId: "e1", authorSuperAdminId: null, text: "Waiting on the client" }
        await ObligationCommentService.remove("o1", "m1", employee)
        expect(logged).toEqual([
            { action: "ADD_OBLIGATION_COMMENT", entityType: "OBLIGATION", entityId: "o1", inTx: true, userId: "e1", superAdminId: null, after: { content: "Waiting on the client" }, details: { title: "VAT return", commentId: "obligationComment-new" } },
            { action: "DELETE_OBLIGATION_COMMENT", entityType: "OBLIGATION", entityId: "o1", inTx: true, companyId: "c1", userId: "e1", superAdminId: null, before: { content: "Waiting on the client" }, details: { title: "VAT return", commentId: "m1" } },
        ])
    })
})

describe("payslips sent", () => {
    const slip = (id: string, email: string) => ({ id, emailedAt: null, excluded: false, netAmount: 100, user: { firstName: "P", lastName: id, firstNameAr: null, lastNameAr: null, email } })
    beforeEach(() => { found["$queryRaw"] = [{ status: "APPROVED" }]; found["payslip.findUnique"] = { id: "p" } })
    const send = async () => (await import("./services/payroll-delivery.service")).PayrollDeliveryService.issueBatch("c1", 2026, 12, superAdmin)

    it("keep who sent them, and which went", async () => {
        found["payrollRun.findUnique"] = { id: "r1", status: "APPROVED", company: { name: "Acme" }, payslips: [slip("p1", "a@x.co"), slip("p2", "b@x.invalid")] }
        expect(await send()).toMatchObject({ sent: 1, attempted: 2 })
        expect(logged).toEqual([{
            action: "ISSUE_PAYSLIPS", entityType: "PAYROLL", entityId: "r1", inTx: false, userId: null, superAdminId: "sa1",
            links: [{ type: "PAYSLIP", id: "p1" }], details: { companyId: "c1", month: 12, year: 2026, sent: 1, skipped: 1, failed: 0 },
        }])
    })

    it("stop where the month's approval is rolled back while they go, and keep those that went", async () => {
        found["payrollRun.findUnique"] = { id: "r1", status: "APPROVED", company: { name: "Acme" }, payslips: [slip("p1", "a@x.co"), slip("p2", "b@x.co")] }
        // Its payslips are made again with the draft, so the second isn't there any more.
        found["payslip.findUnique"] = ({ where }: Row) => (where.id === "p1" ? { id: "p1" } : null)
        await expect(send()).rejects.toThrow("RUN_IS_DRAFT")
        expect(mail).toEqual(["a@x.co"])
        expect(logged).toMatchObject([{ action: "ISSUE_PAYSLIPS", links: [{ type: "PAYSLIP", id: "p1" }], details: { sent: 1 } }])
        logged.length = mail.length = 0
        found["$queryRaw"] = [{ status: "DRAFT" }]
        await expect(send()).rejects.toThrow("RUN_IS_DRAFT")
        expect([mail, logged]).toEqual([[], []])
    })

    it("keep nothing where none went", async () => {
        found["payrollRun.findUnique"] = { id: "r1", status: "APPROVED", company: { name: "Acme" }, payslips: [slip("p2", "b@x.invalid")] }
        await send()
        expect(logged).toEqual([])
    })
})

describe("an account's own sign-in", () => {
    it("keeps two-factor turned on and off, by whoever's account it is", async () => {
        const { MfaService } = await import("./services/mfa.service")
        const right = vi.spyOn(MfaService, "verifyCode").mockResolvedValue(true)
        await MfaService.confirmEnrollment({ userId: "e1" }, "secret", "123456")
        found["superAdmin.findUnique"] = { password: await bcrypt.hash("right", 4) }
        await expect(MfaService.disable({ superAdminId: "sa1" }, "wrong")).rejects.toThrow("INVALID_PASSWORD")
        await MfaService.disable({ superAdminId: "sa1" }, "right")
        right.mockRestore()
        expect(logged).toEqual([
            { action: "MFA_ENABLED", entityType: "USER", entityId: "e1", inTx: true, userId: "e1" },
            { action: "MFA_DISABLED", entityType: "SUPER_ADMIN", entityId: "sa1", inTx: true, userId: null, superAdminId: "sa1" },
        ])
    })

    it("keeps the trusted devices taken off, and nothing where none was", async () => {
        const { TrustedDeviceService } = await import("./services/trusted-device.service")
        const asked: Row[] = []
        found["trustedDevice.updateManyAndReturn"] = ({ where }: Row) => { asked.push(where); return asked.length === 1 ? [{ id: "d1", label: "Chrome on Windows" }] : [] }
        expect(await TrustedDeviceService.revokeOwn({ id: "e1", role: "EMPLOYEE" }, "d1")).toBe(1)
        expect(await TrustedDeviceService.revokeOwn({ id: "e1", role: "EMPLOYEE" })).toBe(0)
        expect(asked[0]).toMatchObject({ id: "d1", userId: "e1", revokedAt: null })
        expect(logged).toEqual([{ action: "REMOVE_TRUSTED_DEVICE", entityType: "USER", entityId: "e1", inTx: true, userId: "e1", superAdminId: null, details: { devices: ["Chrome on Windows"] } }])
    })

    it("never takes off everyone's, where whose they are isn't said", async () => {
        const { TrustedDeviceService } = await import("./services/trusted-device.service")
        await expect(TrustedDeviceService.revoke(db, {})).rejects.toThrow("TRUSTED_DEVICE_OWNER_MISSING")
    })
})

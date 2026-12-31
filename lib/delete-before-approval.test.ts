import { beforeEach, describe, it, expect, vi } from "vitest"
import { Prisma } from "@prisma/client"
import { encodeGrants, type Grants } from "./permissions/grants"
import { BUILT_IN_GRANTS } from "./permissions/built-in"
import { PERMISSIONS } from "./permissions/catalogue"
import { isHighRisk } from "./step-up"
import { costsPageTabs } from "./costs-page-tabs"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * Deleting an expense, a client expense or a recurring fee before it's
 * approved (LATER_CHANGES_PLAN.md §7.66): one's own with no permission,
 * someone else's with Delete expenses and fees before approval, and nobody's
 * once it's decided. The services, against a made-up database.
 */

const AT = new Date("2026-12-23T10:00:00.000Z")
const LATER = "2026-12-23T11:00:00.000Z"
const money = (n: string) => new Prisma.Decimal(n)

type Row = Record<string, any>
const state = {
    expense: null as Row | null, clientExpense: null as Row | null, fee: null as Row | null, posted: 0,
    logged: [] as { action: string; entity: string; id: string; details: Row; who: string }[], removed: [] as string[], where: null as any, onClient: true,
}
/** Deletes the row held under `key`, as Prisma's delete and deleteMany do. */
const drop = (key: "expense" | "clientExpense" | "fee") => { state[key] = null }

vi.mock("@/lib/prisma", () => {
    const db: Row = {
        $transaction: (fn: (tx: unknown) => unknown) => fn(db),
        $queryRaw: async () => [{ companyId: "c1", archivedAt: null }],
        expense: {
            findFirst: async () => state.expense,
            findUnique: async () => state.expense,
            deleteMany: async ({ where }: Row) => {
                if (!state.expense || where.status !== state.expense.status || where.updatedAt.getTime() !== state.expense.updatedAt.getTime()) return { count: 0 }
                drop("expense")
                return { count: 1 }
            },
            count: async ({ where }: Row) => { state.where = where; return 0 },
        },
        clientExpense: {
            findUnique: async () => state.clientExpense,
            delete: async () => drop("clientExpense"),
            count: async () => state.posted,
        },
        clientFeeSchedule: { findUnique: async () => state.fee, delete: async () => drop("fee") },
        // Whether they're on the client (lib/services/client-visibility.ts).
        client: { findFirst: async () => state.onClient ? { id: "noor" } : null },
    }
    return { prisma: db }
})
vi.mock("@/lib/storage", () => ({ supabase: { storage: { from: () => ({}) } }, uploadToCloud: async () => { throw new Error("no uploads here") } }))
vi.mock("@/lib/services/cost-receipts", () => ({
    checkReceipts: async () => {}, receiptTaken: async () => false, removeReceipts: async (urls: string[]) => { state.removed.push(...urls) },
}))
vi.mock("@/lib/services/audit-log.service", () => ({
    AuditLogService: {
        log: async (action: string, entity: string, id: string, { details, userId, superAdminId }: Row) => { state.logged.push({ action, entity, id, details, who: userId ?? superAdminId }) },
    },
}))

const { ExpenseService } = await import("./services/expense.service")
const { deleteClientExpense } = await import("./services/client-expense.service")
const { deleteClientFee } = await import("./services/client-fee.service")

const holding = (id: string, grants: Grants, companyId = "c1") => ({ id, role: "EMPLOYEE", companyId, grants: encodeGrants(grants) })
const NOBODY = holding("n1", {})
const ADDER = holding("e1", {})
const APPROVER = holding("a1", BUILT_IN_GRANTS.ADMIN)
const DELETER = holding("d1", { "costs.delete_waiting": "COMPANY" })
const ELSEWHERE = holding("d2", { "costs.delete_waiting": "COMPANY" }, "c2")
const SUPER = { id: "sa", role: "SUPER_ADMIN", companyId: null, grants: null }

const expense = (over: Row = {}) => ({
    companyId: "c1", userId: "e1", addedById: "e1", status: "WAITING", receiptUrl: "https://files/receipt.jpg", amount: money("180"), spentOn: new Date("2026-12-20T00:00:00Z"),
    purpose: "Taxi", details: "to the tax office", updatedAt: AT, ...over,
})
const clientExpense = (over: Row = {}) => ({
    id: "x", companyId: "c1", clientId: "noor", recordedById: "e1", approvedAt: null, receiptUrl: "https://files/filing.pdf", amount: money("500"), fee: money("70"),
    spentOn: new Date("2026-12-20T00:00:00Z"), purpose: "Government filing", details: null, updatedAt: AT, ...over,
})
const fee = (over: Row = {}) => ({
    id: "f", companyId: "c1", clientId: "noor", createdById: "e1", purpose: "Monthly bookkeeping", amount: money("3000"), everyMonths: 1, dayOfMonth: 5,
    startMonth: new Date("2026-12-01T00:00:00Z"), nextDueOn: new Date("2027-01-05T00:00:00Z"), approvedAt: null, rejectedAt: null, pausedAt: null, stoppedAt: null, updatedAt: AT, ...over,
})
const refusal = (p: Promise<unknown>) => p.then(() => "deleted", (e: Error) => e.message)
const remove = (user: Row, seenAt?: string | null) => refusal(ExpenseService.remove("x", { user } as never, seenAt))
const removeClient = (user: Row, seenAt: unknown = AT.toISOString()) => refusal(deleteClientExpense(user as never, "x", seenAt))
const removeFee = (user: Row, seenAt: unknown = AT.toISOString()) => refusal(deleteClientFee(user as never, "f", seenAt))

beforeEach(() => { Object.assign(state, { expense: null, clientExpense: null, fee: null, posted: 0, logged: [], removed: [], where: null, onClient: true }) })

describe("the permission", () => {
    it("is one, for the whole company, and in no built-in role", () => {
        expect(PERMISSIONS["costs.delete_waiting"].scopes).toEqual(["COMPANY"])
        expect(isHighRisk("costs.delete_waiting")).toBe(false)
        for (const [role, grants] of Object.entries(BUILT_IN_GRANTS)) expect(grants, role).not.toHaveProperty(["costs.delete_waiting"])
    })
})

describe("an expense", () => {
    it("is deleted before it's decided by whoever added it, by whoever holds the permission and by the Super Admin", async () => {
        for (const user of [ADDER, DELETER, SUPER]) {
            state.expense = expense()
            expect(await remove(user, AT.toISOString()), user.id).toBe("deleted")
            expect(state.expense).toBeNull()
        }
        expect(state.logged.map(l => l.who)).toEqual(["e1", "d1", "sa"])
    })

    it("isn't there to anyone else: whoever approves it, whose it is if someone else added it, or another company's holder", async () => {
        for (const user of [NOBODY, APPROVER, ELSEWHERE]) {
            state.expense = expense()
            expect(await remove(user), user.id).toBe("EXPENSE_NOT_FOUND")
        }
        state.expense = expense({ addedById: "a1" })
        expect(await remove(ADDER)).toBe("EXPENSE_NOT_FOUND")
        // The Super Admin's own addition has nobody as who added it: that's nobody's.
        state.expense = expense({ addedById: null })
        expect(await remove(ADDER)).toBe("EXPENSE_NOT_FOUND")
        expect(state.logged).toEqual([])
    })

    it("stays once it's approved, rejected or paid, whoever asks", async () => {
        for (const status of ["APPROVED", "REJECTED", "PAID"]) for (const user of [ADDER, DELETER, SUPER]) {
            state.expense = expense({ status })
            expect(await remove(user), `${status} ${user.id}`).toBe("EXPENSE_ALREADY_DECIDED")
        }
        expect(state.removed).toEqual([])
    })

    it("stays if it was changed since the list showed it", async () => {
        state.expense = expense()
        expect(await remove(DELETER, LATER)).toBe("EXPENSE_CHANGED")
        expect(state.expense).not.toBeNull()
    })

    it("takes its receipt with it, and the audit log keeps what it was", async () => {
        state.expense = expense()
        await remove(DELETER)
        expect(state.removed).toEqual(["https://files/receipt.jpg"])
        expect(state.logged).toEqual([{
            action: "DELETE_EXPENSE", entity: "EXPENSE", id: "x", who: "d1",
            details: { companyId: "c1", forUserId: "e1", amount: "180.00", date: "2026-12-20", purpose: "Taxi", details: "to the tax office", hasAttachment: true },
        }])
    })
})

describe("what the permission shows on the Expenses tab", () => {
    it("is what waits in the whole company, and one's own, nothing decided of anyone else's", async () => {
        await ExpenseService.waitingCount({ user: DELETER } as never)
        expect(state.where).toMatchObject({ companyId: "c1", OR: [{ userId: "d1" }, { status: "WAITING" }] })
    })

    it("adds what waits to a Team Leader's team, and nothing to whoever sees the company", async () => {
        await ExpenseService.waitingCount({ user: holding("t1", { "expenses.approve": "TEAM", "costs.delete_waiting": "COMPANY" }) } as never)
        expect(state.where.OR).toEqual([{ userId: "t1" }, { user: { teamLeaderId: "t1" } }, { status: "WAITING" }])
        await ExpenseService.waitingCount({ user: APPROVER } as never)
        expect(state.where).not.toHaveProperty("OR")
    })

    it("isn't the expense statement", async () => {
        expect(await refusal(ExpenseService.statement({ user: DELETER } as never, { locale: "en" }))).toBe("FORBIDDEN")
    })

    it("opens the Expenses and Client expenses tabs, and leaves My costs beside them", () => {
        const none = { pays: false, seesCharges: false, seesAdvances: false, seesExpenses: false, addsOwn: false, deletesWaiting: true }
        expect(costsPageTabs(none, undefined)).toEqual({ shown: ["expenses", "client-expenses"], tab: "expenses" })
        const own = { ...none, addsOwn: true }
        expect(costsPageTabs(own, "expenses")).toEqual({ shown: ["expenses", "client-expenses", "mine"], tab: "expenses" })
        expect(costsPageTabs(own, "mine")).toEqual({ shown: ["expenses", "client-expenses", "mine"], tab: "mine" })
    })
})

describe("a client expense", () => {
    it("is deleted before approval by whoever recorded it, by whoever holds the permission and by the Super Admin", async () => {
        for (const user of [ADDER, DELETER, SUPER]) {
            state.clientExpense = clientExpense()
            expect(await removeClient(user), user.id).toBe("deleted")
            expect(state.clientExpense).toBeNull()
        }
        expect(state.removed).toHaveLength(3)
        expect(state.logged[1]).toEqual({
            action: "DELETE_CLIENT_EXPENSE", entity: "CLIENT_EXPENSE", id: "x", who: "d1",
            details: {
                companyId: "c1", clientId: "noor", createdById: "e1", amount: "500.00", fee: "70.00", date: "2026-12-20",
                purpose: "Government filing", details: null, hasAttachment: true,
            },
        })
    })

    it("isn't by whoever may only approve it, nor from another company", async () => {
        state.clientExpense = clientExpense()
        expect(await removeClient(APPROVER)).toBe("CLIENT_EXPENSE_FORBIDDEN")
        expect(await removeClient(NOBODY)).toBe("CLIENT_EXPENSE_FORBIDDEN")
        expect(await removeClient(ELSEWHERE)).toBe("EXPENSE_NOT_FOUND")
        // Nor whoever isn't on its client, as if it weren't there (CLIENTS_PLAN.md §9.2).
        state.onClient = false
        for (const user of [ADDER, DELETER]) expect(await removeClient(user), user.id).toBe("EXPENSE_NOT_FOUND")
        expect(state.clientExpense).not.toBeNull()
    })

    it("stays once it's approved, or if it was changed since the list showed it, or without saying what was seen", async () => {
        state.clientExpense = clientExpense({ approvedAt: AT })
        for (const user of [ADDER, DELETER, SUPER]) expect(await removeClient(user), user.id).toBe("CLIENT_EXPENSE_APPROVED")
        state.clientExpense = clientExpense()
        expect(await removeClient(DELETER, LATER)).toBe("EXPENSE_CHANGED")
        expect(await removeClient(DELETER, null)).toBe("EXPENSE_CHANGED")
        expect(state.removed).toEqual([])
    })
})

describe("a recurring fee", () => {
    it("is deleted while it's pending and has added nothing, with the permission or by the Super Admin", async () => {
        for (const user of [DELETER, SUPER]) {
            state.fee = fee()
            expect(await removeFee(user), user.id).toBe("deleted")
            expect(state.fee).toBeNull()
        }
        expect(state.logged[0]).toMatchObject({
            action: "DELETE_CLIENT_FEE", entity: "CLIENT_FEE", id: "f", who: "d1",
            details: { companyId: "c1", clientId: "noor", createdById: "e1", amount: "3000.00", purpose: "Monthly bookkeeping", everyMonths: 1, dayOfMonth: 5, startMonth: "2026-12-01" },
        })
    })

    it("isn't by whoever made it or approves it without the permission", async () => {
        state.fee = fee()
        expect(await removeFee(ADDER)).toBe("CLIENT_FEE_FORBIDDEN")
        expect(await removeFee(APPROVER)).toBe("CLIENT_FEE_FORBIDDEN")
        expect(await removeFee(ELSEWHERE)).toBe("CLIENT_FEE_NOT_FOUND")
        state.onClient = false
        expect(await removeFee(DELETER)).toBe("CLIENT_FEE_NOT_FOUND")
        expect(state.fee).not.toBeNull()
    })

    it("stays once it's approved, once it has added a charge, or if it was changed since the list showed it", async () => {
        state.fee = fee({ approvedAt: AT })
        expect(await removeFee(SUPER)).toBe("CLIENT_FEE_CHANGED")
        state.fee = fee()
        state.posted = 1
        expect(await removeFee(SUPER)).toBe("CLIENT_FEE_POSTED")
        state.posted = 0
        expect(await removeFee(SUPER, LATER)).toBe("CLIENT_FEE_CHANGED")
        expect(await removeFee(SUPER, null)).toBe("CLIENT_FEE_CHANGED")
        expect(state.fee).not.toBeNull()
    })
})

describe("the words", () => {
    it("say Delete, and that it's for good, in both languages", () => {
        expect(en.perm_costs_delete_waiting).toBe("Delete expenses and fees before approval")
        expect(ar.perm_costs_delete_waiting).toBe("حذف المصروفات والأتعاب قبل الاعتماد")
        for (const words of [en, ar]) for (const key of ["expenses_delete_hint", "client_expense_delete_hint", "client_fee_delete_confirm"] as const) expect(words[key], key).toMatch(/for good|نهائيًا/)
        expect(en).not.toHaveProperty("expenses_withdraw")
    })
})

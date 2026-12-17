import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { stripComments } from "./strip-comments"
import { withGrants } from "@/lib/permissions/test-actors"
import { KNOWN_REFUSALS } from "./api-errors"
import { REFUSALS_AR } from "./api-errors-ar"
import { en } from "./translations/en"
import { ar } from "./translations/ar"
import { costStillToPay, paidOnlyForParts, partOf, partPending, partSettled, partsOf, shareWaitsOnPart } from "./former-parts"

/**
 * Task transfer in place, PR 2: the part someone taken off a task hands in.
 * They hand it in; whoever may review their work approves it, which pays
 * their costs then, returns it with a reason, the transfer standing, or
 * closes one not handed in, which pays them too. Their share isn't paid
 * until their part is approved, by any way of paying; the task isn't
 * approved while one with costs still to pay waits; and returning the work
 * to the people on it isn't held by what those taken off it were paid.
 */

const source = (path: string) => stripComments(readFileSync(path, "utf8"))
const tasks = source("lib/services/task.service.ts")
const between = (from: string, to: string) => tasks.slice(tasks.indexOf(from), tasks.indexOf(to, tasks.indexOf(from) + from.length))

describe("a part, read from the task", () => {
    it("is open until handed in, and settled only once approved", () => {
        expect(partOf(null, "a")).toEqual({ status: "OPEN" })
        expect(partOf({ a: { status: "SUBMITTED" } }, "a").status).toBe("SUBMITTED")
        expect(partSettled({ a: { status: "SUBMITTED" } }, "a")).toBe(false)
        expect(partSettled({ a: { status: "REJECTED" } }, "a")).toBe(false)
        expect(partSettled({ a: { status: "APPROVED" } }, "a")).toBe(true)
    })

    it("leaves out what it can't read, and never takes a name from the object's own", () => {
        expect(partsOf({ a: { status: "DONE" }, b: "x", c: { status: "OPEN" } })).toEqual({ c: { status: "OPEN" } })
        expect(partsOf([{ status: "OPEN" }])).toEqual({})
        expect(partOf({}, "constructor")).toEqual({ status: "OPEN" })
        expect(partOf({}, "toString")).toEqual({ status: "OPEN" })
    })

    it("holds back the share of someone taken off it, not anyone else's", () => {
        const parts = { gone: { status: "SUBMITTED" }, paid: { status: "APPROVED" } }
        expect(shareWaitsOnPart(parts, ["gone", "paid"], "gone")).toBe(true)
        expect(shareWaitsOnPart(parts, ["gone", "paid"], "paid")).toBe(false)
        expect(shareWaitsOnPart(parts, ["gone", "paid"], "stays")).toBe(false)
        // Taken off before parts were kept: paid with the task, as then.
        expect(shareWaitsOnPart({}, ["old"], "old")).toBe(false)
        expect(shareWaitsOnPart(null, ["old"], "old")).toBe(false)
        expect(partPending({ gone: { status: "OPEN" } }, "gone")).toBe(true)
        expect(partPending({ gone: { status: "REJECTED" } }, "gone")).toBe(true)
        expect(partPending({ gone: { status: "APPROVED" } }, "gone")).toBe(false)
        expect(partPending({}, "constructor")).toBe(false)
    })

    it("counts a cost still to pay as a task's review does", () => {
        const money = (n: number) => ({ gt: (other: unknown) => n > Number(other) })
        expect(costStillToPay({ payableAt: null, reimbursement: null, amount: money(50), fromAdvance: 0 })).toBe(true)
        expect(costStillToPay({ payableAt: new Date(), reimbursement: null, amount: money(50), fromAdvance: 0 })).toBe(false)
        expect(costStillToPay({ payableAt: null, reimbursement: { id: "r" }, amount: money(50), fromAdvance: 0 })).toBe(false)
        // Paid from an advance in full: nothing to pay back.
        expect(costStillToPay({ payableAt: null, reimbursement: null, amount: money(50), fromAdvance: 50 })).toBe(false)
    })
})

describe("a task paid as it was approved", () => {
    // Codex on PR 562: approved with only those taken off it to pay, it's marked
    // paid; returning the work then mustn't read it as the work's own payment.
    it("was paid only for parts when every share of its cost is theirs", () => {
        expect(paidOnlyForParts({ paymentStatus: "PAID", totalCost: "80", memberCosts: { gone: 80 } }, ["gone"])).toBe(true)
        expect(paidOnlyForParts({ paymentStatus: "PAID", totalCost: "80", memberCosts: { gone: 80, stays: 0 } }, ["gone"])).toBe(true)
    })
    it("wasn't, once the work itself had a cost, split or not, or nobody was taken off", () => {
        expect(paidOnlyForParts({ paymentStatus: "PAID", totalCost: "100", memberCosts: { gone: 80, stays: 20 } }, ["gone"])).toBe(false)
        expect(paidOnlyForParts({ paymentStatus: "PAID", totalCost: "100", memberCosts: { gone: 80 } }, ["gone"])).toBe(false)
        expect(paidOnlyForParts({ paymentStatus: "PAID", totalCost: "80", memberCosts: { gone: 80 } }, [])).toBe(false)
        expect(paidOnlyForParts({ paymentStatus: "PAID", totalCost: "0", memberCosts: {} }, ["gone"])).toBe(false)
        expect(paidOnlyForParts({ paymentStatus: "PENDING_PAYMENT", totalCost: "80", memberCosts: { gone: 80 } }, ["gone"])).toBe(false)
    })
})

describe("the transfer", () => {
    const transfer = between("static async transfer(", "static async transferPreview(")
    it("opens a part for each person taken off, and clears it for anyone put back", () => {
        expect(transfer).toContain("for (const person of removedIds) parts[person] = { status: \"OPEN\", openedAt: now.toISOString() }")
        expect(transfer).toContain("for (const person of addedIds) {")
        expect(transfer).toContain("else delete parts[person]")
        expect(transfer).toContain("formerParts: parts,")
    })
    // The owner's decision, on Codex on PR 562: someone paid for their part can
    // be put back on it; their approved part stays, marked with when they came
    // back, so what they spent before is never paid again with the work.
    it("puts back on it someone whose part was approved, keeping that part", () => {
        expect(transfer).toContain("if (parts[person]?.status === \"APPROVED\" && formerIds.includes(person)) parts[person] = { ...parts[person], rejoinedAt: now.toISOString() }")
        expect(transfer).not.toContain("TRANSFER_PART_PAID")
    })
})

describe("the task's review", () => {
    const review = between("static async review(", "static async applyPenalty(")
    it("waits for a part with costs still to pay, and closes one with none", () => {
        expect(review).toContain("if (theirs.some(costStillToPay)) throw new Error(\"FORMER_PARTS_PENDING\")")
        expect(review).toContain("status: \"APPROVED\", withTask: true,")
        // Rejecting the task leaves their parts as they are.
        expect(review).toContain("const unsettled = status !== 'REJECTED' ? oldTask.formerAssignees.filter(person => partPending(oldTask.formerParts, person.id)) : []")
    })

    it("approves one paid already in full straight to paid, never one with a cost not split by person", () => {
        expect(review).toContain("const paidAlready = Number(oldTask.totalCost) > 0 && Object.keys(shares).length > 0")
        // Whoever is on it now: someone paid for their part may be back on it.
        expect(review).not.toContain("oldTask.formerAssignees.length > 0 && Number(oldTask.totalCost)")
        expect(review).toContain("statusAfterApproval(Number(oldTask.totalCost) === 0 || paidAlready, ratingOptional)")
        expect(review).toContain("...(approving && paidAlready && { paymentStatus: 'PAID' as const }),")
    })

    it("answers the wait with its own refusal, not a 500", () => {
        expect(source("app/api/tasks/[id]/review/route.ts")).toContain("if (error.message === 'FORMER_PARTS_PENDING') throw error")
    })
})

describe("paying", () => {
    it("never pays a share whose part isn't approved: from the task's page, Mark all as paid, or the Costs page", () => {
        const pay = between("static async updatePayment(", "static async ")
        expect(pay).toContain("if (paying.some(person => shareWaitsOnPart(task.formerParts, formerIds, person))) throw new Error(\"PART_NOT_APPROVED\")")
        const bulk = tasks.slice(tasks.indexOf("static async bulkUpdatePayment("))
        expect(bulk).toContain("if (shareWaitsOnPart(task.formerParts, formerIds, memberId)) throw new Error(\"PART_NOT_APPROVED\")")
        expect(bulk).toContain("if (owed.some(uid => shareWaitsOnPart(task.formerParts, formerIds, uid))) throw new Error(\"PART_NOT_APPROVED\")")
        const quote = source("lib/services/task-cost-payment-query.ts")
        expect(quote).toContain("if (part.userId && shareWaitsOnPart(task.formerParts, formerIds, part.userId)) return []")
        expect(quote).toContain("formerParts: true,")
    })

    it("pays an approved part before the task's review as that person's share only", () => {
        const pay = tasks.slice(tasks.indexOf("static async updatePayment("))
        expect(pay).toContain("const partOnly = !!targetUserId && !isReviewed(task.status) && formerIds.includes(targetUserId) && partSettled(task.formerParts, targetUserId)")
        expect(pay).toContain("if (!isReviewed(task.status) && !partOnly) throw new Error(\"TASK_NOT_REVIEWED\")")
        expect(pay).toContain("if (partOnly) {")
        // Paid cost by cost, so what was paid is never paid again (Codex on PR 562).
        expect(pay).toContain("const partPayment = partOnly && paymentStatus === \"PAID\"")
        expect(pay).toContain("if (partPayment) await payPartCosts(tx, id, targetUserId, { id: userId, name: session.user.name, role: userRole })")
        expect(pay).toContain("if (!partPayment && reimbursements.some(")
        const part = source("lib/services/task-part-payment.ts")
        expect(part).toContain("if (rows.some(row => row.kind !== \"cost\" || row.reopenedReceiptId)) throw new Error(\"PART_COSTS_UNRECONCILED\")")
        expect(part).toContain("await updateReimbursedTaskShares(tx, [{ taskId: id, userId: personId }], payer)")
        const state = source("lib/services/task-cost-payment-state.ts")
        expect(state).toContain("const allPaid = isReviewed(task.status) && allSharesPaid(shares, paid, task.totalCost)")
    })

    it("marks only the share when a part is paid before the review, by whichever way pays it", async () => {
        const { updateReimbursedTaskShares } = await import("./services/task-cost-payment-state")
        const paidOn = async (status: string) => {
            const updates: any[] = []
            const tx: any = {
                $queryRaw: async () => [],
                task: {
                    findMany: async () => [{
                        id: "t", title: "Fix the gate", status, companyId: "c1", ratingDue: false, ratingOptional: false, completedUnratedAt: null,
                        totalCost: "100", memberCosts: { gone: 100 }, memberPaymentStatus: {}, assignees: [{ id: "new" }], _count: { ratings: 0 },
                        costs: [{ authorId: "gone", amount: "100", fromAdvance: "0", reimbursement: { status: "PAID", amount: "100", userId: "gone" } }],
                    }],
                    update: async (args: any) => { updates.push(args.data) },
                },
            }
            await updateReimbursedTaskShares(tx, [{ taskId: "t", userId: "gone" }], { id: "a1", name: "Admin", role: "ADMIN" } as any)
            return updates
        }
        // A payslip, a settlement or the Costs page pays the part while the work goes on: the task stays open.
        expect(await paidOn("IN_PROGRESS")).toEqual([{ memberPaymentStatus: { gone: "PAID" } }])
        expect(await paidOn("PENDING_CONFIRMATION")).toEqual([{ memberPaymentStatus: { gone: "PAID" } }])
        // Once the task is reviewed, the last share pays the task itself, as before.
        expect(await paidOn("APPROVED")).toEqual([expect.objectContaining({ memberPaymentStatus: { gone: "PAID" }, paymentStatus: "PAID" })])
    })

    it("passes the refusal on from each payment route", () => {
        expect(source("app/api/tasks/[id]/payment/route.ts")).toContain("error?.message === \"PART_NOT_APPROVED\" || error?.message === \"PART_COSTS_UNRECONCILED\") throw error")
        expect(source("app/api/tasks/payment/bulk/route.ts")).toContain("error?.message === \"PART_NOT_APPROVED\") throw error")
    })
})

describe("returning the work", () => {
    const revert = between("static async revert(", "static async updatePayment(")
    it("isn't held by what those taken off it were paid for their parts", () => {
        expect(revert).toContain("const workShares = Object.fromEntries(Object.entries(asRecord(work.memberPaymentStatus)).filter(([person]) => !partOnlyIds.includes(person)))")
        expect(revert).toContain("OR: [{ authorId: null }, { authorId: { notIn: formerIds } }]")
        // Nor by the task marked paid as it was approved for their parts alone; returned, it isn't paid.
        expect(revert).toContain("hasPaidTaskCosts({ paymentStatus: paidForParts ? \"PENDING_PAYMENT\" : work.paymentStatus, memberPaymentStatus: workShares })")
        expect(revert).toContain("...(paidForParts && { paymentStatus: 'PENDING_PAYMENT' as const }),")
    })
    it("nor by what someone put back on it was paid for their part before they came back", () => {
        expect(revert).toContain("const rejoined = rejoinedOf(work.formerParts, work.assignees.map(person => person.id))")
        expect(revert).toContain("createdAt: { gt: back.at }")
        expect(revert).toContain("const paidForParts = paidOnlyForParts(work, partOnlyIds)")
        expect(revert).toContain("...rejoined.map(back => ({ OR: [{ authorId: null }, { authorId: { not: back.person } }, { createdAt: { gt: back.at } }] })),")
    })
    it("opens again a part closed with the approval it undoes", () => {
        expect(revert).toContain("parts[person].withTask && formerIds.includes(person)")
        expect(revert).toContain("...(reopenedParts && { formerParts: reopenedParts as any }),")
    })
})

describe("its refusals and words", () => {
    const codes = ["PART_ACTION_INVALID", "PART_REASON_NEEDED", "NOT_A_FORMER_ASSIGNEE", "PART_REVIEW_FORBIDDEN", "PART_STATUS_CHANGED", "FORMER_PARTS_PENDING", "PART_NOT_APPROVED", "PART_COSTS_UNRECONCILED"]
    it("each says what it is, in both languages", () => {
        for (const code of codes) {
            expect(KNOWN_REFUSALS).toHaveProperty(code)
            expect(REFUSALS_AR).toHaveProperty(code)
        }
    })
    it("tells and logs it in both languages", () => {
        for (const key of ["notice_part_submitted", "notice_part_approved", "notice_part_rejected", "notice_part_closed",
            "task_log_part_submitted", "task_log_part_approved", "task_log_part_rejected", "task_log_part_closed"] as const) {
            expect(en[key]).toBeTruthy()
            expect(ar[key]).toBeTruthy()
        }
        const page = source("app/(dashboard)/dashboard/tasks/[id]/client.tsx")
        expect(page).toContain(": Object.prototype.hasOwnProperty.call(PART_LOG_KEYS, log.type) ? <PartLogLine log={log} />")
    })
})

// ---- The part itself, against a task held in memory ----

type Person = { id: string; teamLeaderId: string | null; firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null }
const person = (id: string, teamLeaderId: string | null = null): Person => ({ id, teamLeaderId, firstName: id, lastName: "", firstNameAr: null, lastNameAr: null })

const db = vi.hoisted(() => ({
    task: null as any,
    updates: [] as any[],
    notices: [] as any[],
    paid: [] as any[],
    locked: [] as string[],
    audits: [] as any[],
    method: null as string | null,
}))

vi.mock("@/lib/prisma", () => {
    const tx = {
        $queryRaw: async () => [],
        task: {
            findUnique: async ({ select }: any) => {
                if (!db.task) return null
                return select && Object.keys(select).length === 1 && select.companyId ? { companyId: db.task.companyId } : db.task
            },
            update: async ({ data }: any) => { db.updates.push(data); Object.assign(db.task, data); return db.task },
        },
        notification: {
            create: async ({ data }: any) => { db.notices.push(data) },
            createMany: async ({ data }: any) => { db.notices.push(...data) },
        },
    }
    return { prisma: { $transaction: async (fn: any) => fn(tx) } }
})
vi.mock("./services/task-cost-automatic-payment", () => ({
    taskReimbursementMethod: async () => db.method,
    autoReimburseNewTaskCosts: async (...args: any[]) => { db.paid.push(args) },
}))
vi.mock("./services/cash-advance.service", () => ({
    CashAdvanceService: {
        lockPerson: async (_tx: unknown, id: string) => { db.locked.push(id) },
        moveParts: async () => {},
    },
}))
vi.mock("./services/work-notices", () => ({ taskReviewersOf: async () => ["tl", "admin", "gone"] }))
vi.mock("./services/audit-log.service", () => ({ AuditLogService: { log: async (...args: any[]) => { db.audits.push(args) } } }))

const admin = { user: withGrants({ id: "admin", role: "ADMIN", companyId: "c1", name: "Admin" }) }
const leader = { user: withGrants({ id: "tl", role: "TEAM_LEADER", companyId: "c1", name: "Leader" }) }
const otherLeader = { user: withGrants({ id: "tl2", role: "TEAM_LEADER", companyId: "c1", name: "Other" }) }
const gone = { user: withGrants({ id: "gone", role: "EMPLOYEE", companyId: "c1", name: "Gone" }) }
const outsider = { user: withGrants({ id: "admin2", role: "ADMIN", companyId: "c2", name: "Elsewhere" }) }

function taskWith(part: object | null, status = "IN_PROGRESS") {
    db.task = {
        title: "Fix the pump", status, companyId: "c1", createdBy: "admin", comments: [],
        formerParts: part ? { gone: part } : null,
        assignees: [{ id: "stays" }],
        formerAssignees: [person("gone", "tl")],
    }
}

describe("handing in and deciding a part", () => {
    let act: (id: string, session: any, data: any) => Promise<any>
    beforeEach(async () => {
        Object.assign(db, { task: null, updates: [], notices: [], paid: [], locked: [], audits: [], method: null })
        act = (await import("./services/task-part.service")).TaskPartService.act
    })

    it("is handed in by the person taken off, and their reviewers are told, not them", async () => {
        taskWith(null)
        const done = await act("t", gone, { action: "SUBMIT", note: "  Done my visits  " })
        expect(done.part).toMatchObject({ status: "SUBMITTED", note: "Done my visits" })
        expect(db.task.formerParts.gone.status).toBe("SUBMITTED")
        expect(db.task.comments.at(-1)).toMatchObject({ type: "PART_SUBMITTED", authorId: "gone", note: "Done my visits" })
        expect(db.notices.map(n => n.userId).sort()).toEqual(["admin", "tl"])
        expect(db.paid).toEqual([])
    })

    it("can't be handed in by someone still on it, or twice", async () => {
        taskWith(null)
        await expect(act("t", { user: withGrants({ id: "stays", role: "EMPLOYEE", companyId: "c1" }) }, { action: "SUBMIT" })).rejects.toThrow("NOT_A_FORMER_ASSIGNEE")
        taskWith({ status: "SUBMITTED" })
        await expect(act("t", gone, { action: "SUBMIT" })).rejects.toThrow("PART_STATUS_CHANGED")
    })

    it("approved, pays that person's costs only", async () => {
        taskWith({ status: "SUBMITTED", openedAt: "2026-12-01T00:00:00.000Z" })
        db.method = "CUSTODY"
        await act("t", leader, { action: "APPROVE", userId: "gone" })
        expect(db.task.formerParts.gone).toMatchObject({ status: "APPROVED", decidedById: "tl", openedAt: "2026-12-01T00:00:00.000Z" })
        expect(db.locked).toEqual(["gone"])
        expect(db.paid).toHaveLength(1)
        expect(db.paid[0][2]).toBe("CUSTODY")
        expect(db.paid[0][4]).toEqual({ authorId: "gone" })
        expect(db.notices).toEqual([expect.objectContaining({ userId: "gone", type: "TASK_REVIEWED" })])
    })

    it("on a reviewed task, pays that person's costs the same way", async () => {
        taskWith({ status: "SUBMITTED" }, "REJECTED")
        await act("t", admin, { action: "APPROVE", userId: "gone" })
        expect(db.paid[0][4]).toEqual({ authorId: "gone" })
    })

    it("returned, needs a reason, pays nothing, and can be handed in again", async () => {
        taskWith({ status: "SUBMITTED" })
        await expect(act("t", leader, { action: "REJECT", userId: "gone", reason: "  " })).rejects.toThrow("PART_REASON_NEEDED")
        await expect(act("t", leader, { action: "REJECT", userId: "gone", reason: "x".repeat(501) })).rejects.toThrow("PART_REASON_NEEDED")
        await act("t", leader, { action: "REJECT", userId: "gone", reason: "Receipts missing" })
        expect(db.task.formerParts.gone).toMatchObject({ status: "REJECTED", reason: "Receipts missing" })
        expect(db.paid).toEqual([])
        await act("t", gone, { action: "SUBMIT" })
        expect(db.task.formerParts.gone.status).toBe("SUBMITTED")
    })

    it("closed for them when not handed in, pays them as an approval does", async () => {
        taskWith(null)
        await act("t", leader, { action: "CLOSE", userId: "gone" })
        expect(db.task.formerParts.gone).toMatchObject({ status: "APPROVED", closed: true })
        expect(db.paid[0][4]).toEqual({ authorId: "gone" })
        // One handed in is approved or returned, not closed.
        taskWith({ status: "SUBMITTED" })
        await expect(act("t", leader, { action: "CLOSE", userId: "gone" })).rejects.toThrow("PART_STATUS_CHANGED")
    })

    it("is decided only by whoever may review that person, never by them, and not from another company", async () => {
        taskWith({ status: "SUBMITTED" })
        await expect(act("t", otherLeader, { action: "APPROVE", userId: "gone" })).rejects.toThrow("PART_REVIEW_FORBIDDEN")
        await expect(act("t", gone, { action: "APPROVE", userId: "gone" })).rejects.toThrow("SELF_REVIEW_FORBIDDEN")
        await expect(act("t", outsider, { action: "APPROVE", userId: "gone" })).rejects.toThrow("ACCESS_DENIED")
        expect(db.updates).toEqual([])
        expect(db.paid).toEqual([])
    })

    it("isn't decided company-wide by someone on the task, or taken off it", async () => {
        taskWith({ status: "SUBMITTED" })
        db.task.assignees = [{ id: "admin" }]
        await expect(act("t", admin, { action: "APPROVE", userId: "gone" })).rejects.toThrow("SELF_REVIEW_FORBIDDEN")
    })

    it("refuses an act it doesn't know, or one naming nobody", async () => {
        taskWith(null)
        await expect(act("t", leader, { action: "PAY", userId: "gone" })).rejects.toThrow("PART_ACTION_INVALID")
        await expect(act("t", leader, { action: "APPROVE" })).rejects.toThrow("PART_ACTION_INVALID")
    })

    it("logs each act under its own name", async () => {
        taskWith({ status: "SUBMITTED" })
        await act("t", leader, { action: "APPROVE", userId: "gone" })
        expect(db.audits[0][0]).toBe("TASK_PART_APPROVED")
        expect(db.audits[0][3].details).toMatchObject({ targetUserId: "gone", status: { from: "SUBMITTED", to: "APPROVED" } })
    })
})

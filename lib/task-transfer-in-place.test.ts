import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { stripComments } from "./strip-comments"
import { checkAssignees, assignableWhere } from "./services/assignee-guard"
import { withGrants } from "@/lib/permissions/test-actors"
import { KNOWN_REFUSALS } from "./api-errors"
import { REFUSALS_AR } from "./api-errors-ar"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * Task transfer in place: a task moves to other people as the same task, with
 * no copy and nothing removed. Whoever's taken off it is kept as a former
 * assignee, their costs on it are still paid to them, and its log says who
 * left it and who joined it. With it, the four faults found reviewing the
 * transfer: one sent with nobody, one of a task no longer being worked on,
 * one to someone not at work, and the copy's files shared with the original.
 */

const source = (path: string) => stripComments(readFileSync(path, "utf8"))
const tasks = source("lib/services/task.service.ts")
const transfer = tasks.slice(tasks.indexOf("static async transfer("), tasks.indexOf("static async transferPreview("))

describe("the transfer", () => {
    it("keeps the same task: no copy, and its people set in place", () => {
        expect(transfer).not.toContain("Transfer Copy")
        expect(transfer).not.toContain("tx.task.create(")
        expect(transfer).toContain("assignees: { set: newAssigneeIds.map(person => ({ id: person })) },")
        expect(transfer).toContain("connect: removedIds.filter(person => !formerIds.includes(person)).map(person => ({ id: person })),")
        expect(transfer).toContain("disconnect: addedIds.filter(person => formerIds.includes(person)).map(person => ({ id: person })),")
        expect(transfer).toContain("return { taskId: id }")
    })

    it("refuses one with nobody, one that changes no one, and one of a task no longer being worked on", () => {
        expect(transfer).toContain("if (newAssigneeIds.length === 0) throw new Error(\"TRANSFER_EMPTY\")")
        expect(transfer).toContain("if (addedIds.length === 0 && removedIds.length === 0) throw new Error(\"TRANSFER_NO_CHANGE\")")
        expect(transfer).toContain("if (![\"PENDING\", \"IN_PROGRESS\"].includes(task.status)) throw new Error(\"TASK_NOT_TRANSFERABLE\")")
    })

    it("past its date, extends it as it's transferred, by whoever may extend it", () => {
        expect(transfer).toContain("if (extendDays === null) throw new Error(\"TRANSFER_EXTENSION_REQUIRED\")")
        expect(transfer).toContain("if (!mayExtendTask(session, task)) throw new Error(\"TRANSFER_EXTENSION_FORBIDDEN\")")
        expect(transfer).toContain("await extendTaskLocked(tx, task, {")
    })

    it("says in its log who left it and who joined it, and the reason given", () => {
        expect(transfer).toContain("type: \"TASK_TRANSFERRED\",")
        expect(transfer).toContain("...(reason ? { reason } : {}),")
        const page = source("app/(dashboard)/dashboard/tasks/[id]/client.tsx")
        expect(page).toContain(": log.type === 'TASK_TRANSFERRED' ? <TransferLogLine log={log} />")
        expect(page).toContain("const key = from && to ? 'task_log_transferred' : to ? 'task_log_transferred_to' : 'task_log_transferred_from'")
    })
})

describe("who it can go to", () => {
    const admin = { user: withGrants({ id: "a1", role: "ADMIN", companyId: "c1" }) }
    const rows: Record<string, any> = {
        on: { id: "on", companyId: "c1", role: "EMPLOYEE", teamLeaderId: null, status: "ACTIVE", ownerPeriods: [] },
        away: { id: "away", companyId: "c1", role: "EMPLOYEE", teamLeaderId: null, status: "OFFLINE", ownerPeriods: [] },
        stopped: { id: "stopped", companyId: "c1", role: "EMPLOYEE", teamLeaderId: null, status: "SUSPENDED", ownerPeriods: [] },
        archived: { id: "archived", companyId: "c1", role: "EMPLOYEE", teamLeaderId: null, status: "ARCHIVED", ownerPeriods: [] },
        idle: { id: "idle", companyId: "c1", role: "EMPLOYEE", teamLeaderId: null, status: "INACTIVE", ownerPeriods: [] },
    }
    const client = { user: { findMany: async ({ where }: any) => [...new Set<string>(where.id.in)].map(id => rows[id]).filter(Boolean) } }

    it("is someone at work, active or away", async () => {
        expect(await checkAssignees(["on", "away"], admin, "tasks.transfer", { client })).toEqual({ ok: true })
        for (const person of ["stopped", "archived", "idle"]) {
            expect(await checkAssignees([person], admin, "tasks.transfer", { client }), person).toEqual({ ok: false, reason: "NOT_AT_WORK" })
        }
    })

    it("leaves creating and reassigning as they were", async () => {
        expect(await checkAssignees(["stopped"], admin, "tasks.create", { client })).toEqual({ ok: true })
        expect(await checkAssignees(["stopped"], admin, "obligations.edit", { client })).toEqual({ ok: true })
    })

    it("offers only them in the picker", () => {
        expect(assignableWhere(admin, "tasks.transfer", "c1").status).toEqual({ in: ["ACTIVE", "OFFLINE"] })
        expect(assignableWhere(admin, "tasks.create", "c1").status).toEqual({ not: "DELETED" })
    })
})

describe("what someone taken off is still paid", () => {
    it("is read with the people on it, wherever costs are paid", () => {
        const automatic = source("lib/services/task-cost-automatic-payment.ts")
        expect(automatic).toContain("const everyone = [...task.assignees, ...task.formerAssignees]")
        expect(automatic).toContain("const due = taskCostsForPayment({ ...task, assignees: everyone })")
        expect(source("lib/services/task-cost-payment-query.ts")).toContain("const task = { ...listed, assignees: [...listed.assignees, ...listed.formerAssignees] }")
        expect(source("lib/services/costs-query.ts")).toContain("return { OR: [{ assignees: { some: person } }, { formerAssignees: { some: person } }] }")
        expect(source("app/api/tasks/payment/bulk/route.ts")).toContain("onTaskOrTakenOff({ companyId: userCompanyId }),")
        expect(tasks).toContain("const member = [...task.assignees, ...task.formerAssignees].find(a => a.id === targetUserId)")
    })

    // Codex on PR 561: paying in bulk, and paying a whole task, left them out.
    it("is paid in bulk and with the whole task, the team's work among it", () => {
        const bulk = tasks.slice(tasks.indexOf("static async bulkUpdatePayment("))
        expect(bulk).toContain("and(whereClause, onTaskOrTakenOff(teamMemberWhere(userId)))")
        expect(bulk).toContain("const member = [...task.assignees, ...task.formerAssignees].find((a: any) => a.id === memberId)")
        // Codex on PR 561: whole, only within the payer's scope.
        expect(bulk).toContain("const owed = Object.keys(mCosts).filter(uid => shareOwed(mCosts[uid], owing[uid]))")
        expect(bulk).toContain('if (!owed.every(uid => can(session.user, "tasks.pay", { companyId: task.companyId, userId: uid, teamLeaderId: people.find((a: any) => a.id === uid)?.teamLeaderId ?? null }))) throw new Error("OUTSIDE_TEAM")')
        expect(tasks).toContain("for (const a of [...task.assignees, ...task.formerAssignees]) newPayments[a.id] = 'PAID'")
        expect(tasks).toContain("for (const a of [...task.assignees, ...task.formerAssignees]) newPayments[a.id] = 'PENDING_PAYMENT'")
    })

    // Codex on PR 561: taken off, a reviewer could approve their own costs.
    it("isn't reviewed company-wide by someone taken off it", () => {
        expect(tasks).toContain('canCompanyWide(session.user, "tasks.review") && [...oldTask.assignees, ...oldTask.formerAssignees].some(a => a.id === userId)')
    })
})

describe("someone taken off, still on its record", () => {
    // Codex on PR 561: their reimbursement took their advance's lock out of order.
    it("has their advance held in review's one sorted order, with everyone else's", () => {
        expect(tasks).toContain("const people = [...new Set([...oldTask.assignees.map(person => person.id), ...oldTask.formerAssignees.map(person => person.id), ...holders.map(holder => holder.userId)])].sort()")
    })

    // Codex on PR 561: someone who moved a task off themselves could then delete it.
    it("can't delete it company-wide, as someone on it can't", () => {
        const remove = tasks.slice(tasks.indexOf("static async delete("))
        expect(remove).toContain("formerAssignees: { select: { id: true } }, attachments: true")
        expect(remove).toContain("const isSelfAssigned = [...task.assignees, ...task.formerAssignees].some((a: any) => a.id === userId)")
    })

    // Codex on PR 561: their share had no Mark as paid on the task's page.
    it("has their share settled one by one on the task's page", () => {
        const page = source("app/(dashboard)/dashboard/tasks/[id]/page.tsx")
        expect(page).toMatch(/formerAssignees: \{\s+select: \{ id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, status: true, role: true, teamLeaderId: true \}/)
        const costs = source("components/TaskCostsSection.tsx")
        expect(costs).toContain("const people: any[] = [...(task.assignees || []), ...(task.formerAssignees || [])]")
        expect(costs).toContain("isReviewed(task.status) && people.length > 1 &&")
        expect(costs).toContain("const assignee = people.find((a: any) => a.id === uid)")
    })

    // Codex on PR 561: a leader could not pay their share once the task left the team.
    it("has their share paid by their own team's leader, though the task moved on", () => {
        const gate = source("lib/security.ts")
        expect(gate).toContain("formerAssignees: { select: { id: true, teamLeaderId: true } }")
        expect(gate).toContain('const people = acting === "tasks.pay" ? [...task.assignees, ...task.formerAssignees] : task.assignees;')
        expect(gate).toContain("return isTeamWork(people, session.user.id);")
    })

    // Codex on PR 561: their work could no longer be rated at the task's end.
    it("is rated at the task's end, with everyone on it", () => {
        const ratings = source("lib/services/rating.service.ts")
        expect(ratings).toContain("? withTakenOff(await tx.task.findUnique({ where: { id }, select: { ...select, formerAssignees: select.assignees } }))")
        expect(ratings).toContain("return { ...rest, assignees: [...work.assignees, ...formerAssignees.filter(person => !seen.has(person.id))] }")
        expect(ratings).toContain("{ ...TASKS_AWAITING_RATING, ...where, formerAssignees: { none: { id: user.id } } }")
        expect(tasks).toContain('assignees: [...oldTask.assignees, ...oldTask.formerAssignees] }, userId)')
        expect(source("app/(dashboard)/dashboard/tasks/[id]/client.tsx")).toContain("people={[...(task.assignees ?? []), ...(task.formerAssignees ?? [])]}")
    })

    // Codex on PR 561: put back on by an edit, they were on both lists and rated twice.
    it("is on one list only, once put back on by an edit", () => {
        const edit = tasks.slice(tasks.indexOf("static async updateDetails("))
        expect(edit).toContain("const back = existingTask.formerAssignees.filter(person => assigneeIds.includes(person.id))")
        expect(edit).toContain("if (back.length > 0) updateData.formerAssignees = { disconnect: back.map(person => ({ id: person.id })) }")
    })

    // Codex on PR 561: a former team's payer could pay the whole task, the new team's shares too.
    it("lets a team payer pay the whole task only when everyone on it is theirs", () => {
        expect(tasks).toContain('} else if (![...task.assignees, ...task.formerAssignees].every(member => can(session.user, "tasks.pay", { companyId: task.companyId, userId: member.id, teamLeaderId: member.teamLeaderId }))) {')
    })

    // Codex on PR 561: their costs left their own costs history.
    it("keeps the task in their costs history", () => {
        const users = source("lib/services/user.service.ts")
        const history = users.slice(users.indexOf("static async getCostsHistory("))
        expect(history).toContain("OR: [{ assignees: { some: { id: userId } } }, { formerAssignees: { some: { id: userId } } }],")
    })
})

describe("the picker", () => {
    // Codex on PR 561: someone on it no longer at work couldn't be unticked.
    it("offers whoever's on it now, at work or not, to take off", () => {
        const page = source("app/(dashboard)/dashboard/tasks/[id]/client.tsx")
        expect(page).toContain("setTransferPeople([...offered, ...onIt])")
    })
})

describe("its words", () => {
    const codes = ["TASK_NOT_TRANSFERABLE", "TRANSFER_EMPTY", "TRANSFER_NO_CHANGE", "TRANSFER_ASSIGNEE_NOT_AT_WORK",
        "TRANSFER_REASON_TOO_LONG", "TRANSFER_EXTENSION_REQUIRED", "TRANSFER_EXTENSION_FORBIDDEN"]

    it("say each refusal in both languages", () => {
        for (const code of codes) {
            expect(KNOWN_REFUSALS[code], code).toBeTruthy()
            expect(REFUSALS_AR[code], code).toBeTruthy()
        }
    })

    it("are in both languages, each with what it's filled with", () => {
        for (const key of ["transfer_leaves", "transfer_joins", "transfer_reason_label", "transfer_overdue", "transfer_overdue_not_allowed",
            "task_log_transferred", "task_log_transferred_to", "task_log_transferred_from"] as const) {
            expect(en[key], key).toBeTruthy()
            expect(ar[key], key).toBeTruthy()
            for (const blank of en[key].match(/\{\w+\}/g) ?? []) expect(ar[key], `${key} ${blank}`).toContain(blank)
        }
    })
})

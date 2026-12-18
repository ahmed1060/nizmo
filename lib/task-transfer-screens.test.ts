import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { stripComments } from "./strip-comments"
import { KNOWN_REFUSALS } from "./api-errors"
import { REFUSALS_AR } from "./api-errors-ar"
import { en } from "./translations/en"
import { ar } from "./translations/ar"
import { partHoldsCost, partTakesCosts } from "./former-parts"

/**
 * Task transfer in place, PR 3: the screens. Someone taken off a task keeps a
 * read-only view of it, adds costs to their part while it's open or sent back
 * to them, and hands it in there; whoever reviews them approves, returns or
 * closes it from the card of everyone taken off it. Costs are paid from the
 * Costs page only, never from inside the task: an approved part is listed
 * there as soon as it's approved, before the task's own review.
 */

const source = (path: string) => stripComments(readFileSync(path, "utf8"))
const tasks = source("lib/services/task.service.ts")
const between = (from: string, to: string) => tasks.slice(tasks.indexOf(from), tasks.indexOf(to, tasks.indexOf(from) + from.length))

describe("a part, as its costs go", () => {
    it("takes costs while open or sent back, and not once handed in or approved", () => {
        expect(partTakesCosts({ a: { status: "OPEN" } }, "a")).toBe(true)
        expect(partTakesCosts({ a: { status: "REJECTED" } }, "a")).toBe(true)
        expect(partTakesCosts({ a: { status: "SUBMITTED" } }, "a")).toBe(false)
        expect(partTakesCosts({ a: { status: "APPROVED" } }, "a")).toBe(false)
        // Nobody's part: nobody adds to it.
        expect(partTakesCosts(null, "a")).toBe(false)
        expect(partTakesCosts({ a: { status: "OPEN" } }, "b")).toBe(false)
        expect(partTakesCosts({}, "toString")).toBe(false)
    })

    it("holds what was handed in or approved, but not what someone put back on it spends since", () => {
        expect(partHoldsCost({ a: { status: "SUBMITTED" } }, "a", "2026-12-01")).toBe(true)
        expect(partHoldsCost({ a: { status: "APPROVED" } }, "a", "2026-12-01")).toBe(true)
        expect(partHoldsCost({ a: { status: "OPEN" } }, "a", "2026-12-01")).toBe(false)
        expect(partHoldsCost({ a: { status: "REJECTED" } }, "a", "2026-12-01")).toBe(false)
        expect(partHoldsCost({ a: { status: "SUBMITTED" } }, null, "2026-12-01")).toBe(false)
        const back = { a: { status: "APPROVED", rejoinedAt: "2026-12-10T10:00:00Z" } }
        expect(partHoldsCost(back, "a", "2026-12-09T10:00:00Z")).toBe(true)
        expect(partHoldsCost(back, "a", "2026-12-11T10:00:00Z")).toBe(false)
        // Not known to be after they came back, it's their part's.
        expect(partHoldsCost(back, "a", null)).toBe(true)
    })
})

describe("someone taken off it, on the server", () => {
    it("adds only costs to their part, as a draft, while it takes them, and leaves the task's state alone", () => {
        const submit = between("static async submit(", "static async ")
        expect(submit).toContain("formerAssignees: { select: { id: true } }")
        expect(submit).toContain("const isFormer = !isAssignee && currentTask.formerAssignees.some(person => person.id === userId)")
        expect(submit).toContain("if (!isDraft || costs.length === 0 || note || location || (Array.isArray(newAttachments) && newAttachments.length > 0) || data.renewal != null) throw new Error(\"ACCESS_DENIED\")")
        expect(submit).toContain("if (!partTakesCosts(currentTask.formerParts, userId)) throw new Error(\"PART_LOCKED\")")
        expect(submit).toContain("status: isFormer ? currentTask.status : readyForReview ? 'PENDING_CONFIRMATION' : 'IN_PROGRESS'")
    })

    it("takes off only their own cost, never their check-ins, notes or files, and nobody takes off a cost a part holds", () => {
        const remove = between("static async deleteItem(", "static async ")
        expect(remove).toContain("if (takenOff && (type !== 'COST' && type !== 'COST_ADDITION')) throw new Error(\"UNAUTHORIZED_ITEM_DELETE\")")
        expect(remove).toContain("if (takenOff && !isAuthor) throw new Error(\"UNAUTHORIZED_ITEM_DELETE\")")
        expect(remove).toContain("if (isCost && partHoldsCost(task.formerParts, item.authorId, row?.createdAt ?? item.date)) throw new Error(\"PART_LOCKED\")")
    })

    it("reaches the task on a team, only for what takes no permission of its own", () => {
        expect(source("lib/security.ts")).toContain("if (!acting && task.formerAssignees.some(person => person.id === session.user.id)) return true;")
    })

    it("is told when the task is moved off them", () => {
        const transfer = between("static async transfer(", "static async ")
        expect(transfer).toContain("type: 'TASK_TRANSFERRED_AWAY'")
        expect(transfer).toContain("key: 'notice_task_transferred_away'")
    })

    it("is refused a locked part in words, in both languages", () => {
        expect(KNOWN_REFUSALS.PART_LOCKED?.status).toBe(409)
        expect(REFUSALS_AR.PART_LOCKED).toBeTruthy()
    })
})

describe("paying", () => {
    it("lists an approved part on the Costs page before the task's review, and nothing else of a task not reviewed", () => {
        expect(source("lib/services/costs-query.ts")).toContain("{ OR: options?.withApprovedParts ? [...reviewed, { formerAssignees: { some: {} } }] : reviewed }")
        const quote = source("lib/services/task-cost-payment-query.ts")
        expect(quote).toContain("withApprovedParts: true")
        expect(quote).toContain("if (!isReviewed(task.status) && !(part.userId && formerIds.includes(part.userId) && partSettled(task.formerParts, part.userId))) return []")
    })

    it("is never done from inside the task", () => {
        const client = source("app/(dashboard)/dashboard/tasks/[id]/client.tsx")
        expect(client).not.toContain("/payment`")
        expect(client).not.toContain("key: 'pay'")
        const costs = source("components/TaskCostsSection.tsx")
        expect(costs).not.toContain("mark_as_paid")
        expect(costs).not.toContain("onPaymentStatusChange")
        expect(source("components/TaskFormerParts.tsx")).not.toContain("/payment")
    })
})

describe("the task's page", () => {
    it("is read-only for someone taken off it, unless they see it anyway", () => {
        const page = source("app/(dashboard)/dashboard/tasks/[id]/page.tsx")
        expect(page).toContain("const isFormer = !isAssigned && task.formerAssignees.some(person => person.id === userId)")
        expect(page).toContain("const isRestricted = (!seesOthersTasks && !isAssigned) || (isFormer && !reachesByTeam)")
        expect(page).toContain("isFormer={isFormer}")
    })

    it("shows them their part, and a costs-only form while it takes costs", () => {
        const client = source("app/(dashboard)/dashboard/tasks/[id]/client.tsx")
        expect(client).toContain("<FormerPartCard task={task} userId={userId} saveCosts={() => handleUpload(true)} unsavedCosts={costEntries.length > 0} />")
        expect(client).toContain("{isFormer && partTakesCosts(task.formerParts, userId) && !DECIDED.includes(task.status) && (")
        expect(client).toContain("costsOnly")
        expect(client).toContain("<FormerPeopleCard task={task} userId={userId} />")
    })

    it("offers a part's review only to whoever may review that person, never their own", () => {
        const card = source("components/TaskFormerParts.tsx")
        expect(card).toContain("const mayDecide = (person: Person) => person.id !== userId")
        expect(card).toContain("&& canFor('tasks.review', person.id, person.teamLeaderId ?? null)")
        expect(card).toContain("&& !(companyWide('tasks.review') && worksOnIt)")
        expect(card).toContain("{decides && part?.status === 'SUBMITTED' &&")
        expect(card).toContain("{decides && (part?.status === 'OPEN' || part?.status === 'REJECTED') &&")
    })
})

describe("its words", () => {
    const keys = Object.keys(en).filter(key => /^(former_|part_status_|part_review|part_approve|part_reject|part_close|part_reason|part_(approved|returned|closed)_toast$)/.test(key))
    it("are in both languages", () => {
        expect(keys.length).toBeGreaterThan(30)
        for (const key of [...keys, "notice_task_transferred_away"]) {
            expect((en as any)[key], key).toBeTruthy()
            expect((ar as any)[key], key).toBeTruthy()
        }
    })
    it("say where costs are paid", () => {
        expect(en.part_review_pay).toContain("Employee costs")
        expect(ar.part_review_pay).toContain("تكاليف الموظفين")
    })
})

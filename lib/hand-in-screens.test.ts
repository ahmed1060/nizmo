import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { en } from "./translations/en"
import { ar } from "./translations/ar"
import { reopenAssigneeHandIns } from "./assignee-hand-ins"

/**
 * The individual hand-in screens to the owner's approved mockup (§7.52
 * follow-up, 14 Dec 2026): the progress card's count, bar, notes and the
 * reason each person was asked to resubmit; the resubmission dialog naming
 * who is asked; and "Hand in your part" where several people share the work.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }))
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: "en", t: (key: string) => en[key as keyof typeof en] ?? key }),
}))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/features/useFeatures", () => ({ useFeatures: () => ({ has: () => true }) }))
vi.mock("@/components/cash-advances/AdvanceBalanceHint", () => ({ default: () => null }))
vi.mock("@/components/lists/useListNames", () => ({ useListNames: () => ({ suggest: async () => [] }) }))

// Made-up people.
const MONA = { id: "mona", firstName: "Mona", lastName: "Samir", status: "ACTIVE" }
const OMAR = { id: "omar", firstName: "Omar", lastName: "Adel", status: "ACTIVE" }
const YOUSSEF = { id: "youssef", firstName: "Youssef", lastName: "Kamal", status: "ACTIVE" }

describe("a resubmission round", () => {
    it("keeps when it was asked for and why, for the person asked", () => {
        const at = new Date("2026-12-13T10:00:00Z")
        const events = reopenAssigneeHandIns(null, ["mona", "omar"], ["omar"], false, { at, reason: "Add the credit notes." })
        expect(events.at(-1)).toEqual({ assigneeId: "omar", submittedAt: null, resubmission: true, askedAt: at.toISOString(), reason: "Add the credit notes." })
    })

    it("is as before when no reason is given", () => {
        expect(reopenAssigneeHandIns(null, ["mona"], ["mona"], true)).toEqual([{ assigneeId: "mona", submittedAt: null, resubmission: true }])
    })

    it("is recorded with its reason by both the task and the obligation", () => {
        for (const file of ["lib/services/task.service.ts", "lib/services/obligation.service.ts"]) {
            expect(readFileSync(file, "utf8")).toContain(`reopenAssigneeHandIns(work.assigneeHandIns, assignees, selected, work.status === "IN_PROGRESS", { at: new Date(), reason })`)
        }
    })
})

async function progress(saved: unknown, status = "IN_PROGRESS", people = [MONA, OMAR, YOUSSEF]) {
    const { default: WorkHandInProgress } = await import("@/components/WorkHandInProgress")
    return renderToStaticMarkup(h(WorkHandInProgress, { people, saved, status }))
}

describe("the submission progress card", () => {
    const saved = [
        { assigneeId: "mona", submittedAt: "2026-12-12T13:40:00Z", note: "Invoices 1 to 140 checked." },
        { assigneeId: "omar", submittedAt: "2026-12-14T08:05:00Z", late: true },
        { assigneeId: "youssef", submittedAt: null, resubmission: true, askedAt: "2026-12-13T09:00:00Z", reason: "Add the credit notes." },
    ]

    it("puts the count beside the title and draws a bar of it", async () => {
        const html = await progress(saved)
        expect(html).toMatch(/class="ui-card-head"><h2 class="ui-card-title">Submission progress<\/h2><span class="ui-hint" role="status">2 of 3 submitted<\/span>/)
        expect(html).toContain('role="progressbar"')
        expect(html).toContain('aria-valuemax="3"')
        expect(html).toContain('aria-valuenow="2"')
        expect(html).toContain('class="ui-progress-fill"')
    })

    it("shows each person's note and why someone was asked to resubmit", async () => {
        const html = await progress(saved)
        expect(html).toContain("Note: Invoices 1 to 140 checked.")
        expect(html).toContain("Asked to resubmit on ")
        expect(html).toContain("Add the credit notes.")
        expect(html).toContain(en.work_hand_in_redo)
    })

    it("counts the history behind its summary", async () => {
        const html = await progress(saved)
        expect(html).toContain("<summary>Submission history (2)</summary>")
    })

    it("leaves out the reason for a round asked before reasons were kept", async () => {
        const html = await progress([{ assigneeId: "youssef", submittedAt: null, resubmission: true }])
        expect(html).not.toContain("Asked to resubmit on ")
        expect(html).toContain(en.work_hand_in_redo)
    })
})

describe("the resubmission dialog", () => {
    const src = readFileSync("components/ReturnToProgressDialog.tsx", "utf8")

    it("says when each person handed in, and lists those already asked, ticked and fixed", () => {
        expect(src).toContain("t(handedIn.late ? 'work_hand_in_late' : 'work_hand_in_done')")
        expect(src).toContain("<input type=\"checkbox\" className=\"ui-check\" checked disabled readOnly />")
        expect(src).toContain("t('work_resubmission_already_asked')")
    })

    it("names who is asked on its button and under the reason", () => {
        expect(src).toContain("t('work_resubmission_ask_one').replace('{name}'")
        expect(src).toContain("t('work_resubmission_ask_many').replace('{count}'")
        expect(src).toContain(">{sendLabel}</Button>")
        expect(src).toContain("hint={seen ?? undefined}")
    })

    it("says the deadline has passed before asking for days", () => {
        expect(src).toContain("t('work_revert_deadline_passed').replace('{date}', date.format(current))")
        expect(en.work_revert_deadline_passed).toBe("The deadline ({date}) has passed.")
    })
})

async function form(shared?: boolean) {
    const { default: TaskSubmissionForm } = await import("@/components/TaskSubmissionForm")
    return renderToStaticMarkup(h(TaskSubmissionForm, {
        pendingFiles: [], onAddFiles: () => {}, onRemoveFile: () => {}, uploading: false,
        costName: { text: "", entryId: null }, setCostName: () => {}, companyId: "c1", taskId: "k1", clientId: null, cost: "", setCost: () => {}, onAddCost: () => {},
        costReceipt: null, onCostReceipt: () => {}, onClearCostReceipt: () => {}, costEntries: [], onRemoveCostEntry: () => {},
        note: "", setNote: () => {}, capturingLocation: false, locationStatus: "", onCaptureLocation: () => {},
        onSaveDraft: () => {}, onSubmitRequest: () => {}, loadingType: null, locked: false, shared,
    }))
}

describe("handing in your part", () => {
    it("is what a task shared by several people asks of each of them", async () => {
        const html = await form(true)
        expect(html).toContain(en.work_hand_in_your_part)
        expect(html).toContain(en.task_hand_in_your_part_body)
        expect(html).toMatch(new RegExp(`ui-btn-primary[^>]*>.*${en.work_hand_in_my_part}`))
    })

    it("leaves a task for one person as it was", async () => {
        const html = await form()
        expect(html).toContain(en.submit_task_title)
        expect(html).not.toContain(en.work_hand_in_your_part)
    })

    it("is offered on a shared task and a shared obligation", () => {
        expect(readFileSync("app/(dashboard)/dashboard/tasks/[id]/client.tsx", "utf8")).toContain("shared={requiredAssigneeIds(task.assignees ?? []).length > 1}")
        const obligation = readFileSync("app/(dashboard)/dashboard/obligations/[id]/client.tsx", "utf8")
        expect(obligation).toContain("const sharedWork = requiredAssigneeIds(obligation.assignees ?? []).length > 1")
        expect(obligation).toContain("t(sharedWork ? 'work_hand_in_your_part' : 'obligation_your_submission')")
        expect(obligation).toContain("t(sharedWork ? 'work_hand_in_my_part' : 'submit_obligation')")
    })

    it("speaks to no one in the masculine in Arabic", () => {
        for (const key of ["task_hand_in_your_part_body", "obligation_hand_in_your_part_body", "work_resubmission_already_asked", "work_revert_reason_seen_one", "work_resubmission_select_all"] as const) {
            expect(ar[key]).not.toMatch(/(جزءه|منه|إليه|له)(\s|$|[،.])/)
        }
    })
})

describe("an opened task on the nested tasks page", () => {
    const css = readFileSync("components/ui/ui.css", "utf8")

    it("sits on the page's colour, its cards flat", () => {
        const body = css.slice(css.indexOf(".ui-nested-task-body {"), css.indexOf(".ui-progress {"))
        expect(body).toContain("background: var(--page);")
        expect(body).toContain(".ui-nested-task-body .ui-panel {\n  box-shadow: none;")
    })
})

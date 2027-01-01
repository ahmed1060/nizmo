import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"

/**
 * A task's page, part 2 (UI_PLAN.md §5 step 5): its costs, its location
 * history and its submission form on the building blocks, each a card of
 * its own, as the page's other blocks are (lib/task-page.test.ts), and its
 * edit window a dialog of the building blocks.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: viewer.locale, t: (key: string) => key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: (k: string) => k === "costs" ? "Costs" : k }) }))
const viewer = { can: true, locale: "en" }
vi.mock("@/lib/useCan", () => ({ useCan: () => ({ can: () => viewer.can, companyWide: () => viewer.can, scope: () => viewer.can ? "COMPANY" : null }) }))
vi.mock("@/lib/features/useFeatures", () => ({ useFeatures: () => ({ has: () => true }) }))
vi.mock("@/components/cash-advances/AdvanceBalanceHint", () => ({ default: () => null }))
vi.mock("@/components/lists/useListNames", () => ({ useListNames: () => ({ suggest: async () => [] }) }))

const mona = { id: "u2", firstName: "Mona", lastName: "Adel" }
const sami = { id: "u3", firstName: "Sami", lastName: "Nabil" }
const task = (fields: object = {}) => ({
    id: "t1", status: "IN_PROGRESS", assignees: [mona], comments: [], totalCost: 150, paymentStatus: "PENDING_PAYMENT",
    costs: [{ id: "c1", amount: 150, description: "Taxi to the site", authorId: "u2", authorName: "Mona Adel", receiptUrl: "https://files.test/r.jpg", fromAdvance: 0, createdAt: "2026-10-29T09:00:00Z" }],
    ...fields,
})
const noStyles = (html: string) => {
    expect(html).not.toContain("style=")
    expect(html).not.toContain("<style")
}

async function costs(t: ReturnType<typeof task>, { userId = "u2", locked = false, can = true } = {}) {
    viewer.can = can
    const { default: TaskCostsSection } = await import("@/components/TaskCostsSection")
    return renderToStaticMarkup(h(TaskCostsSection, {
        task: t, userId, locked, onDeleteItem: () => {},
        getMemberCosts: (x: any) => x.memberCosts ?? {}, getMemberPaymentStatus: (x: any) => x.memberPaymentStatus ?? {},
    }))
}

describe("a task's costs", () => {
    it("are a card of rows, each its description, receipt, who and when, and its amount", async () => {
        const html = await costs(task())
        expect(html).toContain('class="ui-panel ui-card"')
        expect(html).toMatch(/class="ui-card-title"[^>]*>Costs</)
        expect(html).toContain('class="ui-rows ui-cost-rows"')
        expect(html).toContain("Taxi to the site")
        expect(html).toContain('href="https://files.test/r.jpg"')
        expect(html).toContain("Mona Adel")
        expect(html).toMatch(/class="ui-num ui-nowrap"[^>]*>150\.00 egp</)
        noStyles(html)
    })

    it("say who, when and what's from custody each on its own line, with no dot between them", async () => {
        // A detail line lays its children side by side (an icon and its text): each part was a column of its own.
        expect(await costs(task({ costs: [{ ...task().costs[0], fromAdvance: 50 }] }))).toMatch(/class="ui-item-detail"><bdi>Mona Adel<\/bdi><\/span><span class="ui-item-detail">/)
        expect(await costs(task({ costs: [{ ...task().costs[0], fromAdvance: 50 }] }))).not.toContain(" · ")
        expect(await costs(task({ costs: [{ ...task().costs[0], fromAdvance: 50 }] }))).toMatch(/class="ui-item-detail"><span>advances_from_advance: /)
        expect(await places(task({ comments: [checkIn()] }))).toMatch(/class="ui-item-detail"><span><bdi>Mona Adel<\/bdi> · /)
    })

    it("total as a tile, with whether it's paid", async () => {
        const html = await costs(task())
        expect(html).toContain('<dl class="ui-tiles">')
        expect(html).toContain("total_cost")
        expect(html).toContain("ui-badge ui-badge-waiting")
        expect(html).toContain("payment_status_pending")
    })

    it("show someone on a shared task their own total beside the task's", async () => {
        const html = await costs(task({ assignees: [mona, sami], memberCosts: { u2: 150 } }))
        expect(html).toContain("my_total_cost")
        expect(html).toContain("grand_total_cost")
    })

    // Costs are paid from the Costs page only, never from a task's page (task transfer in place, PR 3).
    it("give whoever pays a row per person on a shared task once it's reviewed, with whether it's paid and no Mark as paid", async () => {
        const html = await costs(task({ status: "COMPLETED", assignees: [mona, sami], memberCosts: { u2: 150, u3: 0 } }), { userId: "admin" })
        expect(html).toContain("individual_settlements")
        expect(html).toContain("payment_status_pending")
        expect(html).not.toContain("mark_as_paid")
        expect(html).not.toContain("mark_as_unpaid")
        const src = readFileSync("components/TaskCostsSection.tsx", "utf8")
        expect(src).not.toContain("onPaymentStatusChange")
    })

    it("can be taken off by whoever may, while it's worked on and not locked", async () => {
        expect(await costs(task())).toContain("delete_cost_title")
        expect(await costs(task(), { locked: true })).not.toContain("delete_cost_title")
        expect(await costs(task({ status: "PENDING_CONFIRMATION" }))).not.toContain("delete_cost_title")
    })
})

async function places(t: object, { locked = false, can = true, userId = "u2", authorsAr = undefined as Record<string, string> | undefined, marks = undefined as Record<string, "FLAGGED" | "FINE" | "NO_DATA"> | null | undefined } = {}) {
    viewer.can = can
    const { default: TaskLocationHistorySection } = await import("@/components/TaskLocationHistorySection")
    return renderToStaticMarkup(h(TaskLocationHistorySection, { task: t, setTask: () => {}, authorsAr, userId, locked, marks, setLocationToDelete: () => {} }))
}
const checkIn = (fields: object = {}) => ({
    type: "LOCATION_ADDED", author: "Mona Adel", authorId: "u2", date: "2026-10-29T09:00:00Z",
    location: JSON.stringify({ latitude: 30.05, longitude: 31.23, accuracy: 12, address: "Tahrir Square" }), ...fields,
})

describe("a task's location history", () => {
    it("is a card of rows, each a map link that says it opens a new tab, with who and when", async () => {
        const html = await places(task({ comments: [checkIn()] }))
        expect(html).toContain('class="ui-panel ui-card"')
        expect(html).toContain("location_history_title")
        expect(html).toContain('href="https://www.google.com/maps?q=30.05,31.23"')
        // A link of the building blocks, as the Locations list's map links are, not the browser's own blue.
        expect(html).toMatch(/<a href="https:\/\/www\.google\.com\/maps[^"]*"[^>]*class="ui-item-link"/)
        expect(html).toContain("ui_opens_new_tab")
        expect(html).toContain("Tahrir Square")
        noStyles(html)
    })

    it("names whoever checked in in the page's language (LATER_CHANGES_PLAN.md §3.1, step 8s)", async () => {
        const authorsAr = { u2: "منى عادل" }
        expect(await places(task({ comments: [checkIn()] }), { authorsAr })).toContain("<bdi>Mona Adel</bdi>")
        viewer.locale = "ar"
        try {
            expect(await places(task({ comments: [checkIn()] }), { authorsAr })).toContain("<bdi>منى عادل</bdi>")
            expect(await places(task({ comments: [checkIn({ authorId: null })] }), { authorsAr })).toContain("<bdi>Mona Adel</bdi>")
        } finally {
            viewer.locale = "en"
        }
    })

    it("says how it was checked as a status, in words", async () => {
        expect(await places(task({ comments: [checkIn({ verificationStatus: "CORRECT" })] }))).toContain("ui-badge ui-badge-good")
        expect(await places(task({ comments: [checkIn({ verificationStatus: "WRONG" })] }))).toContain("ui-badge ui-badge-problem")
        expect(await places(task({ comments: [checkIn({ verificationStatus: "UNVERIFIED" })] }))).toContain("ui-badge ui-badge-waiting")
    })

    it("has one mark of the trial's checks beside each, only once the server sends them (LATER_CHANGES_PLAN.md §7.83)", async () => {
        const t = task({ comments: [checkIn(), checkIn({ date: "2026-10-30T09:00:00Z" }), checkIn({ date: "2026-10-31T09:00:00Z", authorId: "boss" })] })
        for (const marks of [undefined, null]) expect(await places(t, { userId: "boss", marks })).not.toContain("ui-check-mark")
        const html = await places(t, { userId: "boss", marks: { "u2 2026-10-29T09:00:00Z": "FLAGGED" } })
        // The second is from before they were kept; the reader's own has none.
        expect([...html.matchAll(/class="ui-check-mark" data-tone="(\w+)"/g)].map(m => m[1])).toEqual(["problem", "neutral"])
        expect(html).toContain("tloc_mark_flagged")
    })

    it("lets a reviewer mark it right or wrong once it's handed in", async () => {
        const html = await places(task({ status: "PENDING_CONFIRMATION", comments: [checkIn()] }), { userId: "admin" })
        expect(html).toContain("mark_correct_title")
        expect(html).toContain("mark_wrong_title")
        // Why one needs review is read, not only hovered (web interface audit).
        const unclear = await places(task({ status: "PENDING_CONFIRMATION", comments: [checkIn({ verificationStatus: "UNVERIFIED" })] }), { userId: "admin" })
        expect(unclear).toMatch(/class="ui-item-detail"[^>]*>verified_unclear_hint</)
        // One that didn't say how precise it was says that, not that it wasn't
        // precise enough (CLIENTS_PLAN.md §2.5), in the line and the badge's title.
        for (const location of [JSON.stringify({ latitude: 30.05, longitude: 31.23, address: "Tahrir Square" }), "30.05,31.23"]) {
            const unsaid = await places(task({ status: "PENDING_CONFIRMATION", comments: [checkIn({ verificationStatus: "UNVERIFIED", location })] }), { userId: "admin" })
            expect(unsaid).toMatch(/class="ui-item-detail"[^>]*>verified_no_accuracy_hint</)
            expect(unsaid).toContain('title="verified_no_accuracy_hint"')
            expect(unsaid).not.toContain("verified_unclear_hint")
        }
    })

    it("offers a lateness penalty, in a dialog, once the task is handed in", async () => {
        expect(await places(task({ status: "COMPLETED", comments: [checkIn()] }), { userId: "admin" })).toContain("task_penalty_button")
        expect(await places(task({ comments: [checkIn()] }), { userId: "admin" })).not.toContain("task_penalty_button")
        expect(readFileSync("components/TaskLocationHistorySection.tsx", "utf8")).toContain("<Dialog")
    })

    it("puts the penalty on the task, for the person picked, through the task's own penalty", () => {
        const src = readFileSync("components/TaskLocationHistorySection.tsx", "utf8")
        // It went to the salary route, which asks for another permission, and to the first assignee whoever was late.
        expect(src).toContain("fetch(`/api/tasks/${task.id}/penalty`")
        expect(src).not.toContain("/deduction")
        expect(src).not.toContain("task.assignees?.[0]?.id")
        expect(src).toContain("legend={t('task_penalty_who')}")
    })
})

async function form(fields: object = {}) {
    viewer.can = false
    const { default: TaskSubmissionForm } = await import("@/components/TaskSubmissionForm")
    return renderToStaticMarkup(h(TaskSubmissionForm, {
        pendingFiles: [], onAddFiles: () => {}, onRemoveFile: () => {}, uploading: false,
        costName: { text: "", entryId: null }, setCostName: () => {}, companyId: "c1", taskId: "k1", clientId: null, cost: "", setCost: () => {}, onAddCost: () => {},
        costReceipt: null, onCostReceipt: () => {}, onClearCostReceipt: () => {}, costEntries: [], onRemoveCostEntry: () => {},
        note: "", setNote: () => {}, capturingLocation: false, locationStatus: "", onCaptureLocation: () => {},
        onSaveDraft: () => {}, onSubmitRequest: () => {}, loadingType: null, locked: false,
        ...fields,
    }))
}

describe("what whoever it's for hands in", () => {
    it("is a card of fields, each with its label: files, costs, a note and where they are", async () => {
        const html = await form()
        expect(html).toContain('class="ui-panel ui-card"')
        expect(html).toContain("submit_task_title")
        expect(html).toContain('class="ui-file-drop"')
        for (const label of ["add_costs_label", "note_optional_label", "current_location_label"]) {
            expect(html).toMatch(new RegExp(`class="ui-label"[^>]*>${label}<`))
        }
        expect(html).toContain("ui_characters_used")
        // Where they are is said as it changes: the live region is there before it (web interface audit).
        expect(html).toContain('class="ui-hint" role="status"')
        noStyles(html)
    })

    it("names each cost it would take off (web interface audit)", async () => {
        const html = await form({ costEntries: [{ amount: 5, description: "Tea", receipt: null }] })
        expect(html).toContain('aria-label="ui_remove_file"')
    })

    it("is handed in with Submit task, the one primary button, or kept as a draft", async () => {
        const html = await form()
        expect(html.match(/ui-btn-primary/g)?.length).toBe(1)
        expect(html).toMatch(/ui-btn-primary[^>]*>.*submit_task_button/)
        expect(html).toContain("save_draft_button")
    })

    it("past the deadline, says so and adds or takes off nothing, but can still be handed in", async () => {
        const html = await form({ locked: true, pendingFiles: [new File(["x"], "a.jpg")], costEntries: [{ amount: 5, description: "Tea", receipt: null }] })
        expect(html).toContain("overdue_task_alert_msg")
        expect(html).not.toContain("ui_remove_file")
        expect(html).not.toMatch(/<button[^>]*>[^<]*remove</)
        expect(html).toMatch(/<button type="button" class="ui-btn ui-btn-primary"(?![^>]*disabled)[^>]*>.*submit_task_button/)
    })
})

describe("a cost's name where the company keeps them to its saved list (CLIENTS_PLAN.md §6.9; DESIGN.md §5.3)", () => {
    it("says so before anything is typed, and not otherwise", async () => {
        expect(await form({ listOnly: true })).toContain('placeholder="cost_name_from_list_placeholder"')
        expect(await form()).toContain('placeholder="cost_description_placeholder"')
    })

    it("checks the name on Add, says under the field what's wrong, and adds the cost under the list's name", () => {
        const src = readFileSync("components/TaskSubmissionForm.tsx", "utf8")
        expect(src).toContain("await nameOnList(costName, costNames.suggest)")
        expect(src).toContain("onAddCost(checked.name)")
        // Under the field, as the building blocks' field says a mistake.
        expect(src).toMatch(/<Field[^>]*error=\{problem\}/)
        expect(src).toContain("costNames.onAdd ? 'cost_name_not_listed_add' : 'cost_name_not_listed_ask'")
        // Typing again clears it.
        expect(src).toContain("onChange={v => { setNameProblem(null); setCostName(v) }}")
        // Said as it comes, the focus left on Add: on the field, its suggestions would cover the error (found in the browser).
        expect(src).toContain("const problem = nameProblem && <span role=\"alert\">{t(nameProblem.key).replace('{name}', nameProblem.typed)}</span>")
        expect(src).not.toContain(".focus()")
        // Busy, a button is disabled, which drops the focus: Add says it's busy and takes no second press instead (found in the browser).
        expect(src).toContain("if (checking) return")
        expect(src).toContain("aria-busy={checking || undefined}")
        expect(src).not.toContain("busy={checking}")
        // Saved or handed in while a name is being checked, the cost wasn't in it, or was cleared with what was (Codex on PR 238).
        expect(src).toContain("onClick={onSubmitRequest} disabled={uploading || checking}")
        expect(src).toContain("onClick={onSaveDraft} disabled={uploading || locked || checking}")
        // Nor is the cost changed while its name is checked: Add takes what it was clicked with, and clears the fields (Codex on PR 238).
        expect(src).toContain("maxLength={COST_DESCRIPTION_MAX}\n                                disabled={checking}")
        expect(src).toContain("onChange={e => setCost(e.target.value)} disabled={locked || checking}")
        expect(src).toContain("onRemove={locked || checking ? undefined : onClearCostReceipt}")
        expect(src).toContain("onFiles={onCostReceipt} disabled={uploading || locked || checking}")
        // The amount and Add stay level with the name, an error under it or not (found in the browser).
        expect(readFileSync("components/ui/ui.css", "utf8")).toMatch(/\.ui-cost-entry \{[^}]*align-items: flex-start;/)
    })

    it("comes with the task, its company's, so Add knows at once, and the page adds what Add was given", () => {
        // Asked of the side bar's settings after the page came, a cost added first wasn't checked (found in the browser).
        const server = readFileSync("app/(dashboard)/dashboard/tasks/[id]/page.tsx", "utf8")
        expect(server).toContain("company: { select: { costNamesFromListOnly: true, timezone: true, reimbursementMethods: true, taskRatingOptional: true } },")
        expect(server).toContain("costNamesFromList={!!task.company?.costNamesFromListOnly}")
        const src = readFileSync("app/(dashboard)/dashboard/tasks/[id]/client.tsx", "utf8")
        expect(src).toContain("listOnly={costNamesFromList}")
        expect(src).not.toContain("/api/company-settings/visible")
        expect(src).toContain("const handleAddCost = (name: PickedName = costName) => {")
        expect(src).toContain("description: name.text, nameEntryId: name.entryId")
    })
})

describe("its edit window", () => {
    it("is a dialog of the building blocks, its fields labelled, with its counts", () => {
        const src = readFileSync("components/TaskEditDetailsModal.tsx", "utf8")
        expect(src).not.toContain("@/components/Modal")
        expect(src).toContain("<Dialog")
        expect(src).toContain("<Field label={t('title_label')}")
        expect(src).toContain("<Field label={t('description_label')}")
        // Its deadline is a field as the others are: there's no other kind (PR 209).
        expect(src).toContain("<DateTimePicker label={t('deadline_label')}")
        expect(src).not.toContain("style=")
        // Save with a field to fix goes to it (web interface audit).
        expect(src).toContain(`querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()`)
    })
})

import { describe, it, expect, vi } from "vitest"
import { createElement as h, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { stripComments } from "./strip-comments"

/**
 * Extending a task's deadline on its page (LATER_CHANGES_PLAN.md §7.34,
 * 34a-2; DESIGN.md, Extending a task's deadline): Extend deadline beside the
 * details card's menu, once the date that counts has passed, while it's
 * Pending or In progress, for whoever holds Extend tasks' deadlines over it;
 * the deadline reads "extended to" once extended, and overdue goes by the
 * extension; its log says so, with the reason. The tasks list and Home go by
 * the date that counts.
 */

const viewer = { extend: true, reach: "COMPANY" as "COMPANY" | "TEAM" }
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, refresh: () => {}, back: () => {} }),
    useSearchParams: () => new URLSearchParams(""),
    usePathname: () => "/dashboard/tasks",
}))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: () => "Tasks" }) }))
vi.mock("@/lib/useCan", () => ({
    useCan: () => ({
        can: (p: string) => p === "tasks.extend" ? viewer.extend : true,
        companyWide: (p: string) => p === "tasks.extend" ? viewer.reach === "COMPANY" : true,
        scope: (p: string) => p === "tasks.extend" ? viewer.reach : "COMPANY",
    }),
}))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }))
vi.mock("@/components/DateRangePicker", () => ({ default: () => null }))
vi.mock("@/components/locations/usePlaceFilters", () => ({ usePlaceFilters: () => [] }))
vi.mock("@/components/lists/useNameFilter", () => ({ useNameFilter: () => [] }))
vi.mock("@/components/filters/useEmployeeOptions", () => ({ useEmployeeOptions: () => null }))
vi.mock("@/components/TaskCostsSection", () => ({ default: () => null }))
vi.mock("@/components/TaskLocationHistorySection", () => ({ default: () => null }))
vi.mock("@/components/TaskSubmissionForm", () => ({ default: () => null }))
vi.mock("@/components/TaskEditDetailsModal", () => ({ default: () => null }))
vi.mock("@/components/DiffViewer", () => ({ default: () => null }))
// Dates draw once in the browser; here, the instant each is drawn for.
vi.mock("@/components/SafeDate", () => ({ default: ({ date }: { date: string | Date }) => h("time", null, new Date(date).toISOString()) }))
// The dialog draws into a portal, which renders nothing on the server: its contents, here, in place.
vi.mock("@/components/ui", async importOriginal => {
    const ui = await importOriginal<typeof import("@/components/ui")>()
    const Dialog = ({ open, title, children, actions }: { open: boolean; title: ReactNode; children: ReactNode; actions?: ReactNode }) =>
        open ? h("section", { "data-dialog": "" }, h("h2", null, title), children, actions) : null
    return { ...ui, Dialog }
})

const read = (path: string) => stripComments(readFileSync(path, "utf8"))
// 30 Oct, 12:00 UTC (14:00 in Cairo).
const NOW = Date.parse("2026-10-30T12:00:00Z")
const mona = { id: "u2", firstName: "Mona", lastName: "Adel", status: "ACTIVE", role: "EMPLOYEE", teamLeaderId: "lead" }
const task = (fields: object = {}) => ({
    id: "t1", title: "Count the stock", description: "Count what is on the shelves.",
    status: "IN_PROGRESS", difficulty: 2, deadline: "2026-10-28T07:00:00Z", extendedTo: null as string | null, companyId: "c1",
    assignees: [mona], attachments: [], comments: [] as object[], costs: [], isEdited: false,
    totalCost: 0, paymentStatus: "PENDING_PAYMENT", memberCosts: null, memberPaymentStatus: null,
    client: null, clientId: null, place: null, location: null, locationId: null, lastStatusUpdateBy: null,
    company: { timezone: "Africa/Cairo" },
    ...fields,
})

async function page(t: ReturnType<typeof task>, { extend = true, reach = "COMPANY" as "COMPANY" | "TEAM", userId = "admin" } = {}) {
    viewer.extend = extend
    viewer.reach = reach
    const { default: TaskDetailClient } = await import("@/app/(dashboard)/dashboard/tasks/[id]/client")
    return renderToStaticMarkup(h(TaskDetailClient, {
        task: t, now: NOW, isRestricted: false, userRole: "ADMIN", userId, creator: { firstName: "Hana", lastName: "Saad" }, currentUserName: "Hana Saad",
    } as never))
}

describe("Extend deadline on a task's page", () => {
    it("is offered once the date that counts has passed, while it's Pending or In progress", async () => {
        expect(await page(task())).toContain("obligation_extend_button")
        expect(await page(task({ status: "PENDING" }))).toContain("obligation_extend_button")
        expect(await page(task({ deadline: "2026-11-02T07:00:00Z" }))).not.toContain("obligation_extend_button")
        expect(await page(task({ extendedTo: "2026-11-01T07:00:00Z" }))).not.toContain("obligation_extend_button")
        expect(await page(task({ extendedTo: "2026-10-29T07:00:00Z" }))).toContain("obligation_extend_button")
        for (const status of ["PENDING_CONFIRMATION", "APPROVED", "REJECTED", "COMPLETED", "AWAITING_RATING"])
            expect(await page(task({ status })), status).not.toContain("obligation_extend_button")
    })

    it("sits with the card's menu at the end of its head, not spread across it", async () => {
        // The button, then the menu's, both in the one group.
        expect(await page(task())).toMatch(/<div class="ui-card-actions"><button[^>]*>(?:(?!<\/div>).)*?obligation_extend_button<\/button><button[^>]*ui-menu-/)
    })

    it("is for whoever holds the permission over it: a team's reaches the team's only", async () => {
        expect(await page(task(), { extend: false })).not.toContain("obligation_extend_button")
        expect(await page(task(), { reach: "TEAM", userId: "lead" })).toContain("obligation_extend_button")
        expect(await page(task(), { reach: "TEAM", userId: "other-lead" })).not.toContain("obligation_extend_button")
    })

    it("opens on the task's own route, at its company's clock, drawn only while open", () => {
        const client = read("app/(dashboard)/dashboard/tasks/[id]/client.tsx")
        expect(client).toContain("{mayExtendThis && extending && (")
        expect(client).toContain("<ExtendDeadlineDialog item={task} endpoint={() => `/api/tasks/${task.id}/extend`} timeZone={task.company?.timezone || DEFAULT_TIME_ZONE}")
        const server = read("app/(dashboard)/dashboard/tasks/[id]/page.tsx")
        expect(server).toContain("company: { select: { costNamesFromListOnly: true, timezone: true, reimbursementMethods: true, taskRatingOptional: true } },")
    })

    it("reads the deadline as set, then \"extended to\" its extension, and goes by the extension for overdue", async () => {
        const html = await page(task({ extendedTo: "2026-11-01T07:00:00Z" }))
        expect(html).toContain("2026-10-28T07:00:00.000Z")
        expect(html).toContain("obligation_deadline_extended_to")
        expect(html).toContain('<span class="ui-due"><time>2026-11-01T07:00:00.000Z</time></span>')
        expect(html).not.toMatch(/<span class="ui-due">[^]*?2026-10-28T07:00:00.000Z[^]*?<\/span>/)
        expect(html).not.toContain("data-overdue")
        expect(await page(task())).toContain("data-overdue")
        expect(await page(task())).not.toContain("obligation_deadline_extended_to")
    })

    it("says so in its log, with the new date and the reason", async () => {
        const html = await page(task({
            comments: [{ type: "TASK_EXTENDED", author: "Hana Saad", authorId: "admin", date: "2026-10-30T11:00:00.000Z", to: "2026-11-02T07:00:00.000Z", reason: "Waiting on the parts" }],
        }))
        expect(html).toContain("task_log_extended")
        expect(html).toContain("<time>2026-11-02T07:00:00.000Z</time>")
        expect(html).toContain("obligation_history_reason")
        expect(html).toContain("<bdi>Waiting on the parts</bdi>")
        const bare = await page(task({
            comments: [{ type: "TASK_EXTENDED", author: "Hana Saad", authorId: "admin", date: "2026-10-30T11:00:00.000Z", to: "2026-11-02T07:00:00.000Z" }],
        }))
        expect(bare).toContain("task_log_extended")
        expect(bare).not.toContain("obligation_history_reason")
    })
})

describe("the tasks list", () => {
    async function list(fields: object) {
        const { default: TasksClient } = await import("@/app/(dashboard)/dashboard/tasks/TasksClient")
        const row = { ...task(), creator: { firstName: "Hana", lastName: "Saad" }, createdAt: "2026-10-20T09:00:00Z", updatedAt: "2026-10-20T09:00:00Z", ...fields }
        return renderToStaticMarkup(h(TasksClient, { tasks: [row], total: 1, page: 1, totalPages: 1, currentUserId: "u2", view: "active", now: NOW } as never))
    }

    it("shows the date that counts, and goes by it for overdue", async () => {
        const extended = await list({ extendedTo: "2026-11-01T07:00:00Z" })
        expect(extended).toContain("2026-11-01T07:00:00.000Z")
        expect(extended).not.toContain("2026-10-28T07:00:00.000Z")
        expect(extended).not.toContain("data-overdue")
        expect(await list({})).toContain("data-overdue")
    })

    it("orders by it, across the whole list", () => {
        const server = read("app/(dashboard)/dashboard/tasks/page.tsx")
        expect(server).toContain("deadlineFirst(keys,")
        expect(server).toContain("id: true, title: true, status: true, deadline: true, extendedTo: true,")
    })
})

describe("Home's tasks", () => {
    it("are overdue and due this week by the date that counts, and show it", () => {
        const home = read("app/(dashboard)/dashboard/page.tsx")
        // Overdue: lib/services/overdue.service.ts, as the lists' filter finds it.
        expect(read("lib/services/overdue.service.ts")).toContain("and(tasks.where, overdueWork(now))")
        // Due this week: lib/due-week.ts, as the lists' filter finds it.
        expect(read("lib/services/my-week.service.ts")).toContain("tasksDueInWeek(now, timeZone)")
        expect(read("lib/due-week.ts")).toContain("...countingWithin(now, end) }")
        expect(read("lib/services/overdue.service.ts")).toContain("due: countingDeadline(r)")
        expect(home).toContain("end={<DueDate overdue>{day(item.due, {")
        expect(read("lib/services/my-week.service.ts")).toContain("due: countingDeadline(r)")
        expect(home).toContain("calendarDateStr(item.due, timeZone) === today ? t('today') : dayThere(item.due,")
    })
})

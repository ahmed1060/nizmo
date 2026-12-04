import { describe, it, expect, vi } from "vitest"
import { createElement as h, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import type { FeedRow } from "@/lib/requests/kinds"
import { stripComments } from "./strip-comments"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * Asking for more time on a task, on its page and the Requests page
 * (LATER_CHANGES_PLAN.md §7.34, 34b-2; DESIGN.md, Asking for more time on a
 * task): Ask for more time beside Extend deadline, for its person holding Ask
 * for more time on tasks, once its deadline has passed, while it's open and
 * none of theirs waits; the obligation's dialog, sent to the task's route; the
 * note while it waits; and on the Requests page, its details naming the task,
 * as a link to it.
 */

vi.setConfig({ testTimeout: 60_000 })

const viewer = { askTime: true, extend: false }
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {}, back: () => {} }),
    useSearchParams: () => new URLSearchParams(""),
    usePathname: () => "/dashboard/tasks",
}))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: (k: string) => k }) }))
vi.mock("@/lib/useCan", () => ({
    useCan: () => ({
        can: (p: string) => p === "tasks.ask_time" ? viewer.askTime : p === "tasks.extend" ? viewer.extend : p === "tasks.view",
        companyWide: () => false,
        scope: () => null,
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

async function page(t: ReturnType<typeof task>, { askTime = true, extend = false, userId = "u2", moreTimeAsked = false } = {}) {
    viewer.askTime = askTime
    viewer.extend = extend
    const { default: TaskDetailClient } = await import("@/app/(dashboard)/dashboard/tasks/[id]/client")
    return renderToStaticMarkup(h(TaskDetailClient, {
        task: t, now: NOW, isRestricted: false, userRole: "EMPLOYEE", userId, creator: { firstName: "Hana", lastName: "Saad" }, moreTimeAsked,
    } as never))
}

describe("Ask for more time on a task's page", () => {
    it("is offered its person, holding the permission, once the date that counts has passed, while it's open", async () => {
        expect(await page(task())).toContain("more_time_ask_button")
        expect(await page(task({ status: "PENDING" }))).toContain("more_time_ask_button")
        expect(await page(task({ deadline: "2026-11-02T07:00:00Z" }))).not.toContain("more_time_ask_button")
        expect(await page(task({ extendedTo: "2026-11-01T07:00:00Z" }))).not.toContain("more_time_ask_button")
        expect(await page(task({ extendedTo: "2026-10-29T07:00:00Z" }))).toContain("more_time_ask_button")
        for (const status of ["PENDING_CONFIRMATION", "APPROVED", "REJECTED", "COMPLETED", "AWAITING_RATING"])
            expect(await page(task({ status })), status).not.toContain("more_time_ask_button")
        expect(await page(task(), { askTime: false })).not.toContain("more_time_ask_button")
        expect(await page(task(), { userId: "someone-else" })).not.toContain("more_time_ask_button")
    })

    it("while one of theirs waits, isn't offered, and the details card says it waits, in waiting's colours", async () => {
        const html = await page(task(), { moreTimeAsked: true })
        expect(html).not.toContain("more_time_ask_button")
        expect(html).toContain('<p class="ui-hint ui-hint-waiting" role="status">more_time_waiting</p>')
        expect(await page(task())).not.toContain("more_time_waiting")
    })

    it("sits beside Extend deadline, with the card's menu at the end of its head", async () => {
        expect(await page(task())).toMatch(/<div class="ui-card-actions"><button[^>]*>(?:(?!<\/div>).)*?more_time_ask_button<\/button>/)
        expect(await page(task(), { extend: true, userId: "u2" })).toMatch(/<div class="ui-card-actions"><button[^>]*>(?:(?!<\/div>).)*?obligation_extend_button<\/button><button[^>]*>(?:(?!<\/div>).)*?more_time_ask_button<\/button>/)
    })

    it("opens the obligation's dialog, sent to the task's own route, drawn only while open", () => {
        const client = read("app/(dashboard)/dashboard/tasks/[id]/client.tsx")
        expect(client).toContain("const mayAskTime = can('tasks.ask_time') && !!isOnTask && !moreTimeAsked && mayExtend(task, new Date(clock))")
        expect(client).toContain("{mayAskTime && askingTime && (")
        expect(client).toContain("<AskMoreTime item={task} askUrl={() => `/api/tasks/${task.id}/more-time`} timeZone={task.company?.timezone || DEFAULT_TIME_ZONE}")
        const dialog = read("components/obligations/AskMoreTime.tsx")
        expect(dialog).toContain("const res = await fetch(askUrl(), {")
        const obligationPage = read("app/(dashboard)/dashboard/obligations/[id]/client.tsx")
        expect(obligationPage).toContain("<AskMoreTime item={obligation} askUrl={() => `/api/obligations/${obligation.id}/more-time`}")
    })

    it("reads whether one waits from the server, for whoever's looking, and again when a request changes", () => {
        const server = read("app/(dashboard)/dashboard/tasks/[id]/page.tsx")
        expect(server).toContain(`prisma.deadlineRequest.count({ where: { taskId: id, userId: session.user.id, status: "PENDING" } })`)
        expect(server).toContain("moreTimeAsked={moreTimeAsked}")
        const client = read("app/(dashboard)/dashboard/tasks/[id]/client.tsx")
        expect(client).toContain("useLive('tasks', () => router.refresh())")
        expect(client).toContain("useLive('requests', () => router.refresh())")
    })
})

describe("on the Requests page", () => {
    const row = (fields: Partial<FeedRow> = {}): FeedRow => ({
        kind: "moreTime", id: "dr1", who: { id: "u2", name: "Mona Adel", nameAr: null }, what: "Count the stock", detail: "Waiting on the parts",
        asked: "2026-10-29T09:00:00.000Z", started: null, finished: null, status: "PENDING", sortAt: "2026-10-29T09:00:00.000Z",
        mayDecide: true, mayDelete: false, mayWithdraw: false,
        moreTime: { days: 4, item: "TASK", itemId: "t1", deadline: "2026-10-28T07:00:00.000Z", extendedTo: null, rejectionReason: null },
        ...fields,
    })

    it("is the same kind, named for its task, with Approve and Reject for whoever may decide it", async () => {
        const { default: RequestsClient } = await import("@/app/(dashboard)/dashboard/requests/RequestsClient")
        const html = renderToStaticMarkup(h(RequestsClient, {
            rows: [row()], total: 1, page: 1, totalPages: 1, kinds: ["moreTime", "internal"],
            tabs: { mine: true, review: true }, tab: "review", show: "waiting", superAdmin: false,
        } as never))
        expect(html).toContain("requests_kind_more_time")
        expect(html).toContain("Count the stock")
        expect(html).toMatch(/aria-label="approve_button: Count the stock, Mona Adel"/)
    })

    it("names the task in its details, as a link to it, where an obligation's names the obligation", () => {
        const client = read("app/(dashboard)/dashboard/requests/RequestsClient.tsx")
        expect(client).toContain("label: t(viewing.moreTime.item === 'TASK' ? 'requests_more_time_task' : 'requests_more_time_obligation')")
        expect(client).toContain("href={viewing.moreTime.item === 'TASK' ? `/dashboard/tasks/${viewing.moreTime.itemId}` : `/dashboard/obligations/${viewing.moreTime.itemId}`}")
    })
})

describe("in both languages", () => {
    it("says the task's own words in English and Arabic", () => {
        expect([en.requests_more_time_task, en.perm_tasks_ask_time]).toEqual(["Task", "Ask for more time on tasks"])
        expect([ar.requests_more_time_task, ar.perm_tasks_ask_time]).toEqual(["المهمة", "طلب مهلة إضافية للمهام"])
    })
})

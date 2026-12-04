import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createElement as h, Fragment, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import type { FeedRow } from "@/lib/requests/kinds"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * Asking for more time on an obligation, on its page and the Requests page
 * (LATER_CHANGES_PLAN.md §7.34, 34b-1; DESIGN.md, Asking for more time on an
 * obligation): Ask for more time for its person holding the permission, once
 * its deadline has passed, while it's open and none of theirs waits; its
 * dialog; the note while it waits; and on the Requests page, its row, Approve,
 * Reject and Withdraw, each through its own route.
 */

vi.setConfig({ testTimeout: 60_000 })

const ui = { locale: "en" as "en" | "ar" }
const viewer = { askTime: true }
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {}, back: () => {} }),
    useSearchParams: () => new URLSearchParams(""),
    usePathname: () => "/dashboard/requests",
}))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }))
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: ui.locale, t: (key: string) => key }),
}))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: (k: string) => k }) }))
vi.mock("@/lib/useCan", () => ({
    useCan: () => ({
        can: (p: string) => p === "obligations.ask_time" ? viewer.askTime : p === "obligations.view",
        companyWide: () => false,
        scope: () => null,
    }),
}))
// Dates draw once in the browser; here, the instant each is drawn for.
vi.mock("@/components/SafeDate", () => ({ default: ({ date }: { date: string | Date }) => h("time", null, new Date(date).toISOString()) }))
// The dialog draws into a portal, which renders nothing on the server: its contents, here, in place.
vi.mock("@/components/ui", async importOriginal => {
    const original = await importOriginal<typeof import("@/components/ui")>()
    const Dialog = ({ open, title, children, actions }: { open: boolean; title: ReactNode; children: ReactNode; actions?: ReactNode }) =>
        open ? h("section", { "data-dialog": "" }, h("h2", null, title), children, actions) : null
    return { ...original, Dialog }
})

// 30 Oct, 12:00 UTC (14:00 in Cairo).
const NOW = Date.parse("2026-10-30T12:00:00Z")
const mona = { id: "u2", firstName: "Mona", lastName: "Adel", status: "ACTIVE", teamLeaderId: "lead" }
const obligation = (fields: object = {}) => ({
    id: "o1", title: "Renew the fire licence", description: "Take the papers.",
    status: "IN_PROGRESS", difficulty: 3, recurrence: "ONE_TIME", companyId: "c1",
    deadline: "2026-10-28T07:00:00Z", extendedTo: null as string | null, createdAt: "2026-10-20T09:00:00Z",
    assignees: [mona], attachments: null, lastStatusUpdateBy: null, company: { timezone: "Africa/Cairo" },
    ...fields,
})
async function obligationPage(o: ReturnType<typeof obligation>, { askTime = true, userId = "u2", moreTimeAsked = false } = {}) {
    viewer.askTime = askTime
    const { default: Page } = await import("@/app/(dashboard)/dashboard/obligations/[id]/client")
    return renderToStaticMarkup(h(Page, {
        obligation: o, now: NOW, userRole: "EMPLOYEE", userId, userName: "Mona Adel",
        creator: { firstName: "Hana", lastName: "Saad" }, creatorUnknown: false, rating: null, moreTimeAsked,
    } as never))
}

describe("Ask for more time on an obligation's page", () => {
    it("is offered its person, holding the permission, once the date that counts has passed, while it's open", async () => {
        expect(await obligationPage(obligation())).toContain("more_time_ask_button")
        expect(await obligationPage(obligation({ status: "PENDING" }))).toContain("more_time_ask_button")
        expect(await obligationPage(obligation({ deadline: "2026-11-02T07:00:00Z" }))).not.toContain("more_time_ask_button")
        expect(await obligationPage(obligation({ extendedTo: "2026-11-01T07:00:00Z" }))).not.toContain("more_time_ask_button")
        for (const status of ["PENDING_CONFIRMATION", "APPROVED", "REJECTED", "COMPLETED"])
            expect(await obligationPage(obligation({ status })), status).not.toContain("more_time_ask_button")
        expect(await obligationPage(obligation(), { askTime: false })).not.toContain("more_time_ask_button")
        expect(await obligationPage(obligation(), { userId: "someone-else" })).not.toContain("more_time_ask_button")
    })

    it("while one of theirs waits, isn't offered, and the details card says it waits, in waiting's colours", async () => {
        const html = await obligationPage(obligation(), { moreTimeAsked: true })
        expect(html).not.toContain("more_time_ask_button")
        expect(html).toContain('<p class="ui-hint ui-hint-waiting" role="status">more_time_waiting</p>')
        expect(await obligationPage(obligation())).not.toContain("more_time_waiting")
    })

    it("sits with the card's menu at the end of its head", async () => {
        expect(await obligationPage(obligation())).toMatch(/<div class="ui-card-actions"><button[^>]*>(?:(?!<\/div>).)*?more_time_ask_button<\/button>/)
    })

    it("reads whether one waits from the server, for whoever's looking", () => {
        const server = readFileSync("app/(dashboard)/dashboard/obligations/[id]/page.tsx", "utf8")
        expect(server).toContain(`prisma.deadlineRequest.count({ where: { obligationId: id, userId: session.user.id, status: "PENDING" } })`)
        expect(server).toContain("moreTimeAsked={moreTimeAsked}")
    })
})

describe("the Ask for more time dialog", () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW) })
    afterEach(() => { vi.useRealTimers() })
    const dialog = async () => {
        const { default: AskMoreTime } = await import("@/components/obligations/AskMoreTime")
        return renderToStaticMarkup(h(Fragment, null, h(AskMoreTime, { item: obligation(), askUrl: () => "/api/obligations/o1/more-time", timeZone: "Africa/Cairo", now: NOW, open: true, onClose: () => {} })))
    }

    it("asks for days, 3 to start, from 1 to 30, and a reason, needed, up to 500 characters", async () => {
        const html = await dialog()
        expect(html).toContain("more_time_title")
        const days = html.match(/<input[^>]*name="days"[^>]*>/)![0]
        for (const attr of ['type="number"', 'min="1"', 'max="30"', 'step="1"', 'value="3"']) expect(days).toContain(attr)
        const reason = html.match(/<textarea[^>]*name="reason"[^>]*>/)![0]
        expect(reason).toContain('maxLength="500"')
        expect(reason).toContain("required")
        expect(html).toContain("more_time_send")
    })

    it("shows the date it would be if approved today: today on the company's clock, at the deadline's time, plus the days", async () => {
        const html = await dialog()
        expect(html).toContain("more_time_preview")
        expect(html).toContain("<time>2026-11-02T08:00:00.000Z</time>")
    })

    it("counts from today as it is, not the page's clock, which stops at its deadline", async () => {
        const { default: AskMoreTime } = await import("@/components/obligations/AskMoreTime")
        // The page drawn two days ago: the preview is still from today.
        const html = renderToStaticMarkup(h(AskMoreTime, { item: obligation(), askUrl: () => "/api/obligations/o1/more-time", timeZone: "Africa/Cairo", now: NOW - 2 * 86_400_000, open: true, onClose: () => {} }))
        expect(html).toContain("<time>2026-11-02T08:00:00.000Z</time>")
    })

    it("sends to its own route, and waits for a reason and days that fit", () => {
        const code = readFileSync("components/obligations/AskMoreTime.tsx", "utf8")
        expect(code).toContain("fetch(askUrl(), {")
        expect(readFileSync("app/(dashboard)/dashboard/obligations/[id]/client.tsx", "utf8")).toContain("askUrl={() => `/api/obligations/${obligation.id}/more-time`}")
        expect(code).toContain("const ready = counted !== null && !!moreTimeReasonOf(reason)")
        expect(code).toContain("aria-disabled={!ready || undefined}")
    })
})

describe("on the Requests page", () => {
    const row = (fields: Partial<FeedRow> = {}): FeedRow => ({
        kind: "moreTime", id: "dr1", who: { id: "u2", name: "Mona Adel", nameAr: null }, what: "Renew the fire licence", detail: "Waiting on the bank",
        asked: "2026-10-29T09:00:00.000Z", started: null, finished: null, status: "PENDING", sortAt: "2026-10-29T09:00:00.000Z",
        mayDecide: true, mayDelete: false, mayWithdraw: false,
        moreTime: { days: 4, item: "OBLIGATION", itemId: "o1", deadline: "2026-10-28T07:00:00.000Z", extendedTo: null, rejectionReason: null },
        ...fields,
    })
    const page = async (rows: FeedRow[]) => {
        ui.locale = "en"
        const { default: RequestsClient } = await import("@/app/(dashboard)/dashboard/requests/RequestsClient")
        return renderToStaticMarkup(h(RequestsClient, {
            rows, total: rows.length, page: 1, totalPages: 1, kinds: ["moreTime", "internal"],
            tabs: { mine: true, review: true }, tab: "review", show: "waiting", superAdmin: false,
        } as never))
    }

    it("is a kind of its own, named for its obligation, with the days asked, and Approve and Reject for whoever may decide it", async () => {
        const html = await page([row()])
        expect(html).toContain("requests_kind_more_time")
        expect(html).toContain("Renew the fire licence")
        // The days asked, under its name in the table, and on its card.
        expect(html.split("more_time_days_line").length - 1).toBe(2)
        expect(html).toMatch(/aria-label="approve_button: Renew the fire licence, Mona Adel"/)
        expect(html).toMatch(/aria-label="reject_button: Renew the fire licence, Mona Adel"/)
        expect(await page([row({ mayDecide: false })])).not.toContain("approve_button: Renew")
    })

    it("is decided and withdrawn through its own route", () => {
        const dialogs = readFileSync("app/(dashboard)/dashboard/requests/AttendanceDialogs.tsx", "utf8")
        expect(dialogs).toContain("if (request.kind === 'moreTime') {")
        expect(dialogs).toContain("fetch(`/api/deadline-requests/${request.id}`, {")
        expect(dialogs).toContain("body: JSON.stringify({ decision: approve ? 'APPROVE' : 'REJECT', reason }),")
        expect(dialogs).toContain("body: JSON.stringify({ decision: 'WITHDRAW' }),")
        const client = readFileSync("app/(dashboard)/dashboard/requests/RequestsClient.tsx", "utf8")
        expect(client).toContain("if (r.moreTime) return t('requests_more_time_reject_question')")
        expect(client).toContain(": `/dashboard/obligations/${viewing.moreTime.itemId}`}")
    })
})

describe("its notices", () => {
    it("open the Requests page at the request, asked for or decided", async () => {
        const { noticeTarget } = await import("./notice-target")
        for (const type of ["MORE_TIME_ASKED", "MORE_TIME_APPROVED", "MORE_TIME_REJECTED"])
            expect(noticeTarget({ id: "n1", type, relatedId: "dr1", messageKey: null, userId: "u2" }), type).toBe("/dashboard/requests?kind=moreTime&highlight=dr1")
    })

    // Codex's second review on PR 480: a decided one opened on Waiting, where it isn't.
    it("open it on its tab, Mine or To review, and on Waiting or Done by its status", () => {
        const page = readFileSync("app/(dashboard)/dashboard/requests/page.tsx", "utf8")
        const lookup = page.slice(page.indexOf("if (searchParams.highlight && (!tab || !show)) {"), page.indexOf("if (picked) {"))
        expect(lookup).toContain("?? await prisma.deadlineRequest.findUnique({ where: { id: searchParams.highlight }, select: { userId: true, status: true } })")
    })
})

describe("the obligation's page, left open", () => {
    it("reads again when a request changes, as well as when the obligation does", () => {
        const client = readFileSync("app/(dashboard)/dashboard/obligations/[id]/client.tsx", "utf8")
        expect(client).toContain("useLive('obligations', () => router.refresh())")
        expect(client).toContain("useLive('requests', () => router.refresh())")
    })
})

describe("in both languages", () => {
    it("says each in English and Arabic", () => {
        const keys = [
            "more_time_ask_button", "more_time_title", "more_time_days", "more_time_reason", "more_time_preview", "more_time_send", "more_time_sent",
            "more_time_waiting", "requests_kind_more_time", "more_time_days_line", "requests_more_time_reject_question", "requests_more_time_obligation",
            "requests_more_time_deadline", "requests_more_time_extended_to",
            "notice_more_time_asked", "notice_more_time_approved", "notice_more_time_rejected", "notice_more_time_rejected_plain", "perm_obligations_ask_time",
        ] as const
        for (const key of keys) {
            expect(en[key as keyof typeof en], key).toBeTruthy()
            expect(ar[key as keyof typeof ar], key).toBeTruthy()
        }
        expect([en.more_time_ask_button, en.more_time_waiting, en.notice_more_time_asked, en.notice_more_time_approved, en.notice_more_time_rejected]).toEqual([
            "Ask for more time", "More time asked for, waiting for a decision.", "{name} asked for more time on {title}.",
            "Your request for more time on {title} was approved: due {date}.", "Your request for more time on {title} was rejected: {reason}",
        ])
        expect([ar.more_time_ask_button, ar.more_time_waiting, ar.notice_more_time_asked, ar.notice_more_time_approved, ar.notice_more_time_rejected]).toEqual([
            "طلب مهلة إضافية", "طُلبت مهلة إضافية، بانتظار القرار.", "طُلبت مهلة إضافية على {title} من {name}.",
            "اعتُمد طلب المهلة على {title}: الموعد الجديد {date}.", "رُفض طلب المهلة على {title}: {reason}",
        ])
    })
})

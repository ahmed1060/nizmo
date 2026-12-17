import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createElement as h, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * Days to redo an obligation rejected past its deadline, and Handed in late
 * (LATER_CHANGES_PLAN.md §7.34, 34a-3; DESIGN.md, Days to redo a rejected
 * obligation, and Handed in late): the reject dialog's days, 3 to start, and
 * what happens next with them or none; "Handed in" on a task's and an
 * obligation's details while it's handed in or decided, "handed in late" when
 * it was; and the rating card saying so.
 */

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, refresh: () => {}, back: () => {} }),
    useSearchParams: () => new URLSearchParams(""),
    usePathname: () => "/dashboard/tasks",
}))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: () => "Work" }) }))
vi.mock("@/lib/useCan", () => ({ useCan: () => ({ can: () => true, companyWide: () => true, scope: () => "COMPANY" }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }))
vi.mock("@/components/TaskCostsSection", () => ({ default: () => null }))
vi.mock("@/components/TaskLocationHistorySection", () => ({ default: () => null }))
vi.mock("@/components/TaskSubmissionForm", () => ({ default: () => null }))
vi.mock("@/components/TaskEditDetailsModal", () => ({ default: () => null }))
vi.mock("@/components/DiffViewer", () => ({ default: () => null }))
// Dates draw once in the browser; here, the instant each is drawn for.
vi.mock("@/components/SafeDate", () => ({ default: ({ date }: { date: string | Date }) => h("time", null, new Date(date).toISOString()) }))
vi.mock("@/components/ui", async importOriginal => {
    const ui = await importOriginal<typeof import("@/components/ui")>()
    const Dialog = ({ open, title, children, actions }: { open: boolean; title: ReactNode; children: ReactNode; actions?: ReactNode }) =>
        open ? h("section", { "data-dialog": "" }, h("h2", null, title), children, actions) : null
    return { ...ui, Dialog }
})

// 30 Oct, 12:00 UTC (14:00 in Cairo).
const NOW = Date.parse("2026-10-30T12:00:00Z")
const DEADLINE = "2026-10-28T07:00:00Z"
const LATE = "2026-10-29T15:00:00Z"
const ON_TIME = "2026-10-27T15:00:00Z"
const mona = { id: "u2", firstName: "Mona", lastName: "Adel", status: "ACTIVE", role: "EMPLOYEE", teamLeaderId: "lead" }

const obligation = (fields: object = {}) => ({
    id: "o1", title: "Renew the fire licence", description: "Take the papers.",
    status: "PENDING_CONFIRMATION", difficulty: 3, recurrence: "ONE_TIME", companyId: "c1",
    deadline: DEADLINE, extendedTo: null as string | null, handedInAt: null as string | null, createdAt: "2026-10-20T09:00:00Z",
    assignees: [mona], attachments: null, lastStatusUpdateBy: null, company: { timezone: "Africa/Cairo" },
    ...fields,
})
const task = (fields: object = {}) => ({
    id: "t1", title: "Count the stock", description: "Count the shelves.",
    status: "PENDING_CONFIRMATION", difficulty: 2, deadline: DEADLINE, extendedTo: null as string | null, handedInAt: null as string | null, companyId: "c1",
    assignees: [mona], attachments: [], comments: [] as object[], costs: [], isEdited: false,
    totalCost: 0, paymentStatus: "PENDING_PAYMENT", memberCosts: null, memberPaymentStatus: null,
    client: null, clientId: null, place: null, location: null, locationId: null, lastStatusUpdateBy: null,
    company: { timezone: "Africa/Cairo" },
    ...fields,
})

async function obligationPage(o: ReturnType<typeof obligation>) {
    const { default: Page } = await import("@/app/(dashboard)/dashboard/obligations/[id]/client")
    return renderToStaticMarkup(h(Page, {
        obligation: o, now: NOW, userRole: "ADMIN", userId: "admin", userName: "Hana Saad",
        creator: { firstName: "Hana", lastName: "Saad" }, creatorUnknown: false, rating: null,
    } as never))
}
async function taskPage(t: ReturnType<typeof task>) {
    const { default: Page } = await import("@/app/(dashboard)/dashboard/tasks/[id]/client")
    return renderToStaticMarkup(h(Page, {
        task: t, now: NOW, isRestricted: false, userRole: "ADMIN", userId: "admin", creator: { firstName: "Hana", lastName: "Saad" }, currentUserName: "Hana Saad",
    } as never))
}
/** The "Handed in" row's value, as drawn. */
const handedRow = (html: string) => html.match(/handed_in_label<\/dt><dd[^>]*>(.*?)<\/dd>/)?.[1] ?? null

describe("Handed in, on an obligation's and a task's details", () => {
    for (const [kind, draw, make] of [["obligation", obligationPage, obligation], ["task", taskPage, task]] as const) {
        it(`${kind}: shows when it was handed in while it's handed in or decided, and "handed in late" when it was`, async () => {
            const late = handedRow(await draw(make({ handedInAt: LATE }) as never))
            expect(late).toContain(`<time>${new Date(LATE).toISOString()}</time>`)
            expect(late).toContain('<span class="ui-hint-waiting">handed_in_late</span>')
            const onTime = handedRow(await draw(make({ handedInAt: ON_TIME }) as never))
            expect(onTime).toContain(`<time>${new Date(ON_TIME).toISOString()}</time>`)
            expect(onTime).not.toContain("handed_in_late")
            for (const status of ["APPROVED", "AWAITING_RATING", "COMPLETED"])
                expect(handedRow(await draw(make({ status, handedInAt: LATE }) as never)), status).toContain("handed_in_late")
        })

        it(`${kind}: late is after the deadline as set, an extension's days or not`, async () => {
            expect(handedRow(await draw(make({ handedInAt: LATE, extendedTo: "2026-11-02T07:00:00Z" }) as never))).toContain("handed_in_late")
        })

        it(`${kind}: says nothing while it's being worked on, or with no hand-in kept`, async () => {
            expect(handedRow(await draw(make({ status: "IN_PROGRESS", handedInAt: LATE }) as never))).toBeNull()
            expect(handedRow(await draw(make({ handedInAt: null }) as never))).toBeNull()
        })
    }
})

describe("the rating card", () => {
    const ratingPage = { mayRate: true, ratings: [] }
    const card = async (handedIn?: { at: string | null; deadline: string }) => {
        const { default: WorkRating } = await import("@/components/rating/WorkRating")
        return renderToStaticMarkup(h(WorkRating, { kind: "TASK", workId: "t1", people: [mona], page: ratingPage, handedIn } as never))
    }

    it("says it was handed in late, when, and its deadline, under its intro, in waiting's colours", async () => {
        const html = await card({ at: LATE, deadline: DEADLINE })
        expect(html).toMatch(/rating_card_intro_task<\/p><p class="ui-card-note ui-hint-waiting">rating_handed_in_late/)
        const line = html.match(/<p class="ui-card-note ui-hint-waiting">(.*?)<\/p>/)![1]
        expect(line).toContain(`<time>${new Date(LATE).toISOString()}</time>`)
        expect(line).toContain(`<time>${new Date(DEADLINE).toISOString()}</time>`)
    })

    it("adds nothing on time, or with no hand-in kept", async () => {
        expect(await card({ at: ON_TIME, deadline: DEADLINE })).not.toContain("rating_handed_in_late")
        expect(await card({ at: null, deadline: DEADLINE })).not.toContain("rating_handed_in_late")
        expect(await card()).not.toContain("rating_handed_in_late")
    })

    it("is handed the hand-in on both pages", () => {
        // A task's people include those moved off it on the way, rated with the rest.
        for (const [path, kind, name, people] of [
            ["app/(dashboard)/dashboard/tasks/[id]/client.tsx", "TASK", "task", "[...(task.assignees ?? []), ...(task.formerAssignees ?? [])]"],
            ["app/(dashboard)/dashboard/obligations/[id]/client.tsx", "OBLIGATION", "obligation", "obligation.assignees ?? []"],
        ]) expect(readFileSync(path, "utf8")).toContain(`<WorkRating kind="${kind}" workId={${name}.id} people={${people}} page={rating} handedIn={{ at: ${name}.handedInAt ?? null, deadline: ${name}.deadline }} />`)
    })
})

describe("the reject dialog's days", () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW) })
    afterEach(() => { vi.useRealTimers() })
    const days = async (value: string, item = obligation()) => {
        const { default: RedoDays } = await import("@/components/obligations/RedoDays")
        return renderToStaticMarkup(h(RedoDays, { item, timeZone: "Africa/Cairo", now: NOW, value, onChange: () => {} }))
    }

    it("asks for days, from 1 to 30, with a hint that none keeps it rejected", async () => {
        const html = await days("3")
        expect(html).toContain("obligation_reject_days")
        const input = html.match(/<input[^>]*name="redoDays"[^>]*>/)![0]
        for (const attr of ['type="number"', 'min="1"', 'max="30"', 'step="1"', 'value="3"']) expect(input).toContain(attr)
        expect(html).toContain("obligation_reject_days_hint")
    })

    it("with days, says it goes back to In progress and by when: today on the company's clock, at the deadline's time", async () => {
        // 28 Oct at 10:00 Cairo, on summer time; today there is 30 Oct: 2 Nov at 10:00 Cairo, 08:00 UTC.
        const html = await days("3")
        expect(html).toContain("obligation_reject_back_by")
        expect(html).toContain("<time>2026-11-02T08:00:00.000Z</time>")
        expect(html).not.toContain("obligation_reject_stays")
    })

    it("counts from today as it shows, not from the page's clock, stopped once its deadline passed", async () => {
        // The page was drawn on 30 Oct and left open; the dialog opens on 31 Oct at 23:00 Cairo: 3 Nov.
        vi.setSystemTime(Date.parse("2026-10-31T21:00:00Z"))
        const html = await days("3")
        expect(html).toContain("<time>2026-11-03T08:00:00.000Z</time>")
    })

    it("with none, says it stays rejected; with days out of range, says neither", async () => {
        const none = await days("")
        expect(none).toContain("obligation_reject_stays")
        expect(none).not.toContain("obligation_reject_back_by")
        const bad = await days("31")
        expect(bad).not.toContain("obligation_reject_stays")
        expect(bad).not.toContain("obligation_reject_back_by")
    })

    it("is asked only past the date that counts, starts at 3, sends the days, and waits for days that fit", () => {
        const code = readFileSync("app/(dashboard)/dashboard/obligations/[id]/client.tsx", "utf8")
        expect(code).toContain("const [redoDays, setRedoDays] = useState('3')")
        expect(code).toContain("{!sendsBack && <RedoDays item={obligation} timeZone={obligation.company?.timezone || DEFAULT_TIME_ZONE} now={clock} value={redoDays} onChange={setRedoDays} />}")
        expect(code).toContain("JSON.stringify(status === 'REJECTED' ? { status, rejectionReason: reason, ...(sendsBack ? {} : { redoDays }) } : { status })")
        expect(code).toContain("const redoOk = sendsBack || redoDaysOf(redoDays) !== null")
        expect(code).toContain("aria-disabled={!reasonOk || !redoOk || undefined}")
        expect(code).toContain("onClick={() => { if (reasonOk && redoOk) void action.run('reject', handleReject) }}")
        // The toast: sent back with days, too.
        expect(code).toContain("const backAgain = sendsBack || !!redoDaysOf(redoDays)?.days")
    })
})

describe("the days, as a value", () => {
    it("none, when not given; whole days from 1 to 30; else refused", async () => {
        const { redoDaysOf } = await import("./deadline-extension")
        for (const none of [undefined, null, "", "  "]) expect(redoDaysOf(none), String(none)).toEqual({ days: null })
        expect(redoDaysOf(3)).toEqual({ days: 3 })
        expect(redoDaysOf("30")).toEqual({ days: 30 })
        for (const bad of [0, 31, 2.5, -1, "three", true]) expect(redoDaysOf(bad), String(bad)).toBeNull()
    })
})

describe("in both languages", () => {
    it("says each in English and Arabic", () => {
        expect([en.obligation_reject_days, en.obligation_reject_days_hint, en.obligation_reject_back_by, en.notice_obligation_sent_back_by]).toEqual([
            "Days to do it again", "From 1 to 30. With none, it stays rejected.", "It goes back to In progress, due {date}.",
            "Your obligation {title} was sent back to be done again by {date}: {reason}",
        ])
        expect([ar.obligation_reject_days, ar.obligation_reject_days_hint, ar.obligation_reject_back_by, ar.notice_obligation_sent_back_by]).toEqual([
            "أيام إعادة العمل", "من ١ إلى ٣٠. بلا أيام يبقى مرفوضًا.", "يعود إلى قيد التنفيذ، وموعده {date}.",
            "أُعيد إليك الالتزام {title} لإعادة العمل عليه حتى {date}: {reason}",
        ])
        expect([en.handed_in_label, en.handed_in_late, en.rating_handed_in_late]).toEqual([
            "Handed in", "handed in late", "Handed in late: on {date}, after its deadline of {deadline}.",
        ])
        expect([ar.handed_in_label, ar.handed_in_late, ar.rating_handed_in_late]).toEqual([
            "التسليم", "سُلِّم متأخرًا", "سُلِّم متأخرًا: في {date}، بعد موعده النهائي في {deadline}.",
        ])
    })
})

describe("the route", () => {
    it("says days out of range in the page's language", () => {
        const route = readFileSync("app/api/obligations/[id]/route.ts", "utf8")
        expect(route).toContain(`if (error.message === 'EXTEND_DAYS_INVALID') return ApiResponse.refused(400, "Days run from 1 to 30", error.message)`)
    })
})

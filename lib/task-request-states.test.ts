import { describe, expect, it } from "vitest"
import { readFileSync } from "fs"
import { TASK_REQUEST_STATES, taskRequestClose, taskRequestFiltersOf, taskRequestState, taskRequestStateOf } from "./task-request-values"

// Task requests as the approved mockup shows them (canvas KwRyaaZ6ZfZ7yeWRRX5TAf, §7.50):
// one list filtered by where a request stands, cards with who asked, when, the
// client and the money, a review page, and closing a request nobody will make.
describe("where a task request stands", () => {
    const at = new Date("2026-12-10T10:00:00Z")

    it("reads each state from the row", () => {
        expect(taskRequestState({ status: "PENDING", taskCreatedAt: null, closedAt: null })).toBe("waiting")
        expect(taskRequestState({ status: "REJECTED", taskCreatedAt: null, closedAt: null })).toBe("rejected")
        expect(taskRequestState({ status: "APPROVED", taskCreatedAt: null, closedAt: null })).toBe("ready")
        expect(taskRequestState({ status: "APPROVED", taskCreatedAt: at, closedAt: null })).toBe("created")
        expect(taskRequestState({ status: "APPROVED", taskCreatedAt: null, closedAt: at })).toBe("not_created")
    })

    it("takes only a known state from the address", () => {
        for (const state of TASK_REQUEST_STATES) expect(taskRequestStateOf(state)).toBe(state)
        expect(taskRequestStateOf("review")).toBeUndefined()
        expect(taskRequestStateOf(undefined)).toBeUndefined()
        // The filter's own choice, not a state a request can be in.
        expect(taskRequestStateOf("on_me")).toBeUndefined()
        expect(taskRequestFiltersOf({ state: "on_me" }).state).toBe("on_me")
    })

    it("reads the list's filters from its address, leaving out what isn't one", () => {
        expect(taskRequestFiltersOf({})).toEqual({ state: undefined, from: undefined, to: undefined, search: undefined })
        expect(taskRequestFiltersOf({ state: "ready", from: "2026-12-01", to: "2026-12-14", search: "  Krones " }))
            .toEqual({ state: "ready", from: "2026-12-01", to: "2026-12-14", search: "Krones" })
        expect(taskRequestFiltersOf({ state: "nope", from: "1 Dec", search: "   " }))
            .toEqual({ state: undefined, from: undefined, to: undefined, search: undefined })
    })

    it("asks for a reason to close one", () => {
        expect(taskRequestClose.safeParse({ reason: " " }).success).toBe(false)
        expect(taskRequestClose.safeParse({ reason: "x".repeat(501) }).success).toBe(false)
        expect(taskRequestClose.parse({ reason: " Filed by the client " })).toEqual({ reason: "Filed by the client" })
    })
})

describe("the task request screens follow the approved mockup", () => {
    const client = readFileSync("app/(dashboard)/dashboard/requests/task-requests/TaskRequestsClient.tsx", "utf8")
    const service = readFileSync("lib/services/task-request.service.ts", "utf8")
    const migration = readFileSync("prisma/migrations/20270326000000_task_request_not_created/migration.sql", "utf8")

    it("filters one list by state, counting what waits", () => {
        expect(client).toContain("TASK_REQUEST_STATES.map(stateOption)")
        expect(client).toContain('item === "waiting" ? counts.waiting : item === "ready" ? counts.ready : 0')
    })

    it("searches and filters by date like the other lists, with no tab per state (§7.55)", () => {
        expect(client).toContain("<FilterBar")
        expect(client).toContain("<SearchInput")
        expect(client).toContain("<DateRangePicker")
        expect(client).not.toContain("TabLinks")
    })

    it("tells whoever may review a new request that it's waiting (§7.55)", () => {
        expect(service).toContain('holdersOf("task_requests.approve", "COMPANY")')
        expect(service).toContain('"TASK_REQUEST_NEW"')
        expect(service).toContain('"notice_task_request_new"')
    })

    it("shows who asked and when, the client or none yet, and the money on each card", () => {
        expect(client).toContain('t("task_request_from")')
        expect(client).toContain('t("task_request_no_client_yet")')
        expect(client).toContain('t("task_request_money")')
    })

    it("shows the day it was sent, with its weekday, on the card and on the screen a reviewer decides on (§7.55)", () => {
        expect(client).toContain("const day = dayWithWeekday(row.day, locale)")
        expect(client).toContain('{request && <Details items={[{ label: t("requested_on"), value: dayWithWeekday(request.day, locale) }]} />}')
        const screen = readFileSync("app/(dashboard)/dashboard/requests/task-requests/[id]/page.tsx", "utf8")
        expect(screen).toContain("day: calendarDateStr(row.createdAt)")
    })

    it("reviews with the requester named, a reason to reject, and what happens after approving", () => {
        expect(client).toContain('t("task_request_review_hint").replace("{name}"')
        expect(client).toContain('"task_request_reject_with_reason"')
        expect(client).toContain('t("task_request_after_body")')
    })

    it("closes an approved request with a reason only while no task is made, and tells whoever asked", () => {
        expect(client).toContain("{request?.mayCreate && <CloseRequest")
        expect(service).toContain("mayCreate: canCreate && !row.taskCreatedAt && !row.closedAt")
        expect(service).toContain('"notice_task_request_not_created"')
        expect(migration).toContain('"closedAt" IS NULL OR ("status" = \'APPROVED\' AND "taskCreatedAt" IS NULL AND "closeReason" IS NOT NULL)')
    })

    it("lists the asker's own requests under the form", () => {
        expect(client).toContain('<Section title={t("task_request_yours")}>')
    })

    it("lets a reviewer of every request see them all, not only approved ones", () => {
        // Prisma drops {} inside OR, so a Super Admin's waiting list came back empty (Codex on 0f8a72b).
        const service = readFileSync("lib/services/task-request.service.ts", "utf8")
        expect(service).toContain("if (review && Object.keys(review).length === 0) return {}")
        expect(service.indexOf("return {}\n    const create")).toBeGreaterThan(service.indexOf("function viewerWhere"))
    })
})

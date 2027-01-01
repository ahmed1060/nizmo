import { Prisma } from "@prisma/client"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { stripComments } from "./strip-comments"
import { checkState, LOCATION_CHECKS, LOCATION_SHOWS, locationMark, type LocationFindings, type LocationSigns } from "./task-location-flags"

/**
 * The signs of a fake location, read out (LATER_CHANGES_PLAN.md §7.83): the
 * list is the Super Admin's alone, each check's count is of what that check
 * marks, and a task's reviewers are sent nothing while the mark is hidden.
 */
const state = vi.hoisted(() => ({ user: {} as any, rows: [] as any[], asked: [] as any[], shown: false }))
vi.mock("next-auth", () => ({ getServerSession: async () => ({ user: state.user }) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {}, logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))
vi.mock("@/lib/services/system-settings.service", () => ({ SystemSettingsService: { get: async () => ({ showTaskLocationSigns: state.shown }) } }))

/** What a filter takes, null left out of every comparison as the database leaves it. */
const takes = (where: any, row: any): boolean => Object.entries(where).every(([key, asked]: [string, any]) => {
    if (key === "AND") return asked.every((one: any) => takes(one, row))
    if (key === "OR") return asked.some((one: any) => takes(one, row))
    const value = row[key]
    if (key === "browserSigns") return "path" in asked ? !!value && value[asked.path[0]] === asked.equals : asked.equals === Prisma.DbNull && value === null
    if (key === "user" || key === "task") return takes(asked, value)
    if (asked === null || typeof asked !== "object") return value === asked
    return Object.entries(asked).every(([op, than]: [string, any]) => {
        if (op === "not") return than === null ? value !== null : value !== null && value !== than
        if (value === null) return false
        switch (op) {
            case "mode": return true
            case "contains": return value.toLowerCase().includes(than.toLowerCase())
            case "in": return than.includes(value)
            case "notIn": return !than.includes(value)
            case "lt": return value < than
            case "lte": return value <= than
            case "gte": return value >= than
            default: throw new Error(`${key}.${op}`)
        }
    })
})
vi.mock("@/lib/prisma", () => ({
    prisma: {
        taskLocationSign: {
            findMany: async (q: any) => { state.asked.push(q); return state.rows.filter(r => takes(q.where, r)).sort((a, b) => +b.sentAt - +a.sentAt).slice(q.skip ?? 0, (q.skip ?? 0) + (q.take ?? 1000))
                .map(r => ({ ...r, task: Object.fromEntries(Object.keys(q.select.task?.select ?? {}).map(k => [k, r.task[k]])) })) },
            findFirst: async (q: any) => state.rows.find(r => takes(q.where, r)) ?? null,
            count: async (q: any) => state.rows.filter(r => takes(q.where, r)).length,
        },
    },
}))

const FOUND: LocationFindings = { repeated: false, repeatOf: null, vpn: false, network: null, place: "Tahrir Square", verdict: "CORRECT", meters: 21, phone: null }
const SENT = "2027-01-12T08:42:00.000Z"
const row = (id: string, over: Record<string, unknown> = {}) => ({
    id, companyId: "c1", taskId: "t1", userId: "u1", sentAt: new Date(SENT), platform: null, mocked: null, verified: null, proofReason: null,
    latitude: 30.05, longitude: 31.23, accuracyMeters: 14.6, ip: "203.0.113.7", browserSigns: FOUND,
    user: { firstName: "Karim", lastName: "Adel", firstNameAr: "كريم", lastNameAr: "عادل" }, company: { name: "Nile", nameAr: null },
    task: { id: "t1", title: "VAT return", comments: [] }, ...over,
})
const get = async (query = "") => {
    const { GET } = await import("@/app/api/admin/task-locations/route")
    const res = await GET(new Request(`http://localhost/api/admin/task-locations${query}`) as never, { params: Promise.resolve({}) } as never)
    return { status: res.status, data: (await res.json()).data }
}
const ids = async (query: string) => (await get(query)).data.data.map((r: any) => r.id).sort()

beforeEach(() => { Object.assign(state, { user: { id: "sa", role: "SUPER_ADMIN", companyId: null }, rows: [], asked: [], shown: false }) })

// Every mix of what a row can hold, the ones from before the checks were kept included.
const APPS = [
    { platform: null, mocked: null, verified: null, proofReason: null },
    ...[null, true, false].flatMap(mocked => [
        { platform: "ANDROID", mocked, verified: null, proofReason: "OFF" },
        { platform: "IOS", mocked, verified: true, proofReason: null },
        { platform: "ANDROID", mocked, verified: false, proofReason: "MISSING" },
        { platform: "ANDROID", mocked, verified: false, proofReason: "UNAVAILABLE" },
    ]),
]
const FINDINGS = [null, FOUND, { ...FOUND, repeated: true }, { ...FOUND, vpn: true, network: { vpn: true, provider: null, country: null, service: null } }, { ...FOUND, network: { failed: true } }]
const MIXES = APPS.flatMap(app => [null, 0.01, 1, 14.6].flatMap(accuracyMeters => FINDINGS.map(browserSigns => ({ ...app, accuracyMeters, browserSigns }))))

describe("the list", () => {
    it("is the Super Admin's alone", async () => {
        for (const role of ["ADMIN", "TEAM_LEADER", "EMPLOYEE"]) {
            state.user = { id: "a1", role, companyId: "c1", permissions: ["tasks.review", "tasks.view"] }
            expect((await get()).status, role).toBe(403)
        }
        expect(state.asked).toEqual([])
        state.user = { id: "sa", role: "SUPER_ADMIN", companyId: null }
        expect((await get()).status).toBe(200)
    })

    it("counts under each check exactly what it marks, and under none the rest", async () => {
        state.rows = MIXES.map((mix, i) => row(`r${i}`, mix))
        const signsOf = (r: any): LocationSigns => ({ ...r, findings: r.browserSigns })
        const { counts } = (await get()).data
        for (const show of LOCATION_SHOWS) {
            const marked = state.rows.filter(r => show === "none"
                ? LOCATION_CHECKS.every(check => checkState(check, signsOf(r)) !== "FLAGGED") : checkState(show, signsOf(r)) === "FLAGGED")
            expect(marked.length, show).toBeGreaterThan(0)
            expect(counts[show], show).toBe(marked.length)
        }
    })

    it("is narrowed by check, source, company, day in Cairo and who or what it's of, the counts staying the company's", async () => {
        state.rows = [
            row("a"), row("b", { platform: "IOS", mocked: true, verified: true, companyId: "c2" }),
            row("c", { accuracyMeters: 0.01, sentAt: new Date("2027-01-10T22:30:00.000Z"), user: { firstName: "Nada", lastName: "Sherif", firstNameAr: null, lastNameAr: null }, task: { id: "t2", title: "Tax card", comments: [] } }),
        ]
        expect(await ids("?show=accuracy")).toEqual(["c"])
        expect(await ids("?show=none")).toEqual(["a"])
        expect(await ids("?from=app")).toEqual(["b"])
        expect(await ids("?from=browser")).toEqual(["a", "c"])
        expect(await ids("?companyId=c2")).toEqual(["b"])
        // 22:30 UTC on the 10th is the 11th there.
        expect(await ids("?startDate=2027-01-11&endDate=2027-01-11")).toEqual(["c"])
        expect(await ids("?startDate=2027-01-12")).toEqual(["a", "b"])
        expect(await ids("?search=nada%20sherif")).toEqual(["c"])
        expect(await ids(`?search=${encodeURIComponent("كريم")}`)).toEqual(["a", "b"])
        expect(await ids("?search=tax%20card")).toEqual(["c"])
        // What isn't one of its choices is no choice.
        expect(await ids("?show=all&from=phone")).toEqual(["a", "b", "c"])
        expect((await get("?companyId=c1&search=nada")).data).toMatchObject({ total: 1, counts: { accuracy: 1, simulated: 0, none: 1 } })
        expect((await get("?limit=2")).data).toMatchObject({ total: 3, totalPages: 2 })
    })

    it("says whether there's none yet, apart from none matching", async () => {
        expect((await get()).data).toMatchObject({ none: true, data: [], total: 0 })
        state.rows = [row("a")]
        expect((await get("?search=nobody")).data).toMatchObject({ none: false, data: [], total: 0 })
        expect((await get("?companyId=c9")).data).toMatchObject({ none: true })
    })

    it("shows what a reviewer has since decided, and as it was sent once it's off the task, and never the task's log", async () => {
        const entry = { type: "LOCATION_ADDED", authorId: "u1", date: SENT, location: "{}", verificationStatus: "WRONG" }
        const SECRET = { type: "SUBMISSION_NOTE", text: "a private note" }
        state.rows = [
            row("old", { sentAt: new Date("2027-01-05T08:00:00.000Z"), task: { id: "t0", title: "Collect papers", comments: [] } }),
            row("on", { task: { id: "t1", title: "VAT return", comments: [SECRET, entry] }, browserSigns: { ...FOUND, repeated: true, repeatOf: { id: "old", at: "2027-01-05T08:00:00.000Z" } } }),
            row("gone", { browserSigns: { ...FOUND, repeated: true, repeatOf: { id: "deleted", at: "2027-01-03T08:00:00.000Z" } } }),
        ]
        const { data } = (await get()).data
        const byId = Object.fromEntries(data.map((r: any) => [r.id, r]))
        expect(byId.on).toMatchObject({ verdict: "WRONG", repeats: { at: "2027-01-05T08:00:00.000Z", task: { id: "t0", title: "Collect papers" } } })
        expect(byId.gone).toMatchObject({ verdict: "CORRECT", place: "Tahrir Square", repeats: { at: "2027-01-03T08:00:00.000Z", task: null } })
        expect(JSON.stringify(data)).not.toMatch(/a private note|comments|userId/)
    })
})

describe("the one mark on a task's page", () => {
    const marks = async (reader = "boss") => (await import("./services/task-location-watch.service")).TaskLocationWatchService.marksOn("t1", reader)

    it("is sent to nobody, and nothing is read for it, while it's hidden", async () => {
        state.rows = [row("a", { accuracyMeters: 0.01 })]
        expect(await marks()).toBeNull()
        expect(state.asked).toEqual([])
    })

    it("says only whether anything was found, once it's shown, and never of the reader's own", async () => {
        state.shown = true
        state.rows = [
            row("a", { accuracyMeters: 0.01 }), row("b", { userId: "u2" }), row("c", { userId: "u3", browserSigns: null }),
            row("d", { userId: "boss", accuracyMeters: 0.01 }), row("e", { taskId: "t2", userId: "u4" }),
        ]
        expect(await marks()).toEqual({ [`u1 ${SENT}`]: "FLAGGED", [`u2 ${SENT}`]: "FINE", [`u3 ${SENT}`]: "NO_DATA" })
    })

    it("is flagged by any one check", () => {
        const fine: LocationSigns = { platform: "ANDROID", mocked: false, verified: true, proofReason: null, accuracyMeters: 12, findings: FOUND }
        expect(locationMark(fine)).toBe("FINE")
        for (const bad of [{ mocked: true }, { verified: false, proofReason: "MISSING" }, { accuracyMeters: 0.99 }, { findings: { ...FOUND, repeated: true } }]) expect(locationMark({ ...fine, ...bad }), JSON.stringify(bad)).toBe("FLAGGED")
        // Google couldn't be reached: that's no note on the location.
        expect(locationMark({ ...fine, verified: false, proofReason: "UNAVAILABLE" })).toBe("FINE")
    })

    it("is asked for by the task's page only for who reviews that task, as its locations route asks", () => {
        const page = stripComments(readFileSync("app/(dashboard)/dashboard/tasks/[id]/page.tsx", "utf8"))
        expect(page).toMatch(/const locationMarks = hasLocations && can\(viewer, 'tasks\.review'\) && await verifyResourceAccess\(session, id, 'TASK', 'tasks\.review'\)\s*\? await TaskLocationWatchService\.marksOn\(id, userId\) : null/)
        expect(page).toContain("locationMarks={locationMarks}")
    })
})

describe("the lookup of a network", () => {
    it("has no service yet, so no address leaves", async () => {
        const { NETWORK_LOOKUP, networkOf } = await import("./network-lookup")
        expect(NETWORK_LOOKUP).toBeNull()
        expect(await networkOf("203.0.113.7")).toBeNull()
        expect(stripComments(readFileSync("lib/network-lookup.ts", "utf8"))).not.toMatch(/fetch\(|https?:/)
    })
})

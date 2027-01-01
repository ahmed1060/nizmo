import { describe, it, expect, vi, beforeEach } from "vitest"
import { state, prismaMock, withBody, url } from "./permissions/employee-access.harness"
import { encodeGrants } from "./permissions/grants"
import { stepUpConfirmed } from "./permissions/test-actors"
import { BUILT_IN_GRANTS } from "./permissions/built-in"
import { serializeAccess, resolveBundles } from "./features/bundles"

vi.setConfig({ testTimeout: 60_000 })

/**
 * Who may ask and who may decide (P0.6). Everyone asks for themselves:
 * permission hours, a missing punch. Deciding is attendance.approve_permissions,
 * attendance.approve_overtime and attendance.correct, at their scope — never
 * on one's own. The company must hold attendance. The service is replaced;
 * what is checked is who reaches it.
 */

vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {}, logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))

const reached: string[] = []
/** Whom the viewer may turn an absent day into leave for, as the list is asked. */
const mayLeave: string[] = []
/** At what scope the list counts what "Deduct all per policy" would take, and for whom. */
const deducts: string[] = []
const record = (id: string, userId: string, companyId = "c1", teamLeaderId: string | null = null) => ({ id, companyId, userId, user: { teamLeaderId } })
const REQUESTS: Record<string, any> = {
    r1: record("r1", "emp", "c1", "tl"),
    rOwn: record("rOwn", "admin"),
    rOther: record("rOther", "other", "c2"),
    // A decision that turned the day into leave.
    rLeave: { ...record("rLeave", "emp", "c1", "tl"), leave: true },
}
vi.mock("@/lib/services/attendance-request.service", () => ({
    PermissionOutOfRange: class extends Error {},
    AttendanceRequestService: {
        todayIn: async () => "2026-10-20",
        permissions: async (companyId: string, _q: any, visible: any) => { reached.push(`permissions:${companyId}:${visible.kind}`); return [] },
        requestPermission: async (companyId: string, userId: string) => { reached.push(`ask:${companyId}:${userId}`); return { id: "new" } },
        permissionBalance: async (companyId: string, userId: string, month: string, date?: string | null) => { reached.push(`balance:${companyId}:${userId}:${month}${date ? `:${date}` : ""}`); return {} },
        // Around the day: no days to send (LATER_CHANGES_PLAN.md §7.4, 4b).
        permissionDays: async () => null,
        permissionEarliest: async () => null,
        requestDays: async () => ({ from: "2026-11-01", today: "2026-11-28" }),
        permissionOf: async (id: string) => REQUESTS[id] ?? null,
        cancelPermission: async (id: string, userId: string) => { reached.push(`cancel:${id}:${userId}`) },
        decidePermission: async (id: string, d: any) => { reached.push(`decide:${id}:${d.approve}`) },
        missingPunches: async (companyId: string, _q: any, visible: any) => { reached.push(`missing:${companyId}:${visible.kind}`); return [] },
        reportMissingPunch: async (companyId: string, userId: string) => { reached.push(`report:${companyId}:${userId}`); return { id: "new" } },
        missingPunchOf: async (id: string) => REQUESTS[id] ?? null,
        cancelMissingPunch: async (id: string, userId: string) => { reached.push(`cancelMissing:${id}:${userId}`) },
        decideMissingPunch: async (id: string, d: any) => { reached.push(`decideMissing:${id}:${d.approve}`) },
        overtime: async (companyId: string, _q: any, visible: any) => { reached.push(`overtime:${companyId}:${visible.kind}`); return { waiting: [], decisions: [] } },
        decideOvertime: async (companyId: string, input: any) => { reached.push(`overtime:${companyId}:${input.userId}:${input.status}`); return {} },
        decisionOf: async (id: string) => REQUESTS[id] ?? null,
        withdrawOvertime: async (id: string) => { reached.push(`withdraw:${id}`) },
    },
}))

vi.mock("@/lib/services/attendance-exception.service", () => ({
    AttendanceExceptionService: {
        list: async (companyId: string, q: any, visible: any, waiting: any) => {
            reached.push(`exceptions:${companyId}:${visible.kind}:${waiting.permissions?.kind ?? "-"}:${waiting.missing?.kind ?? "-"}:${waiting.unmatched}${q.userId ? `:${q.userId}` : ""}`)
            const day = (userId: string) => ({ userId, teamLeaderId: null, deductionMinor: 15000, overtimeMinor: 2000 })
            if (waiting.leave) for (const p of [{ userId: "emp", teamLeaderId: "tl" }, { userId: "loner", teamLeaderId: null }]) if (waiting.leave(p)) mayLeave.push(p.userId)
            return { late: [day("emp"), day("hr")], early: [], absent: [day("emp")], incomplete: [], overtime: [day("emp")], decided: [{ ...day("emp"), leave: { type: "SICK", days: 1, from: "SALARY" } }], counts: {} }
        },
        deductible: async (_companyId: string, _q: any, corrects: any, actorId: string) => { deducts.push(`${corrects.kind}:${actorId}`); return { lateness: 1, earlyLeave: 0, absence: 0, asked: false, own: false } },
        acceptAll: async (companyId: string, q: any, corrects: any, actorId: string) => { reached.push(`acceptAll:${companyId}:${q.from}:${q.to}:${q.userId ?? "-"}:${corrects.kind}:${actorId}`); return { lateness: 1, earlyLeave: 0, absence: 0 } },
        decide: async (companyId: string, input: any) => { reached.push(`dayDecision:${companyId}:${input.userId}:${input.subject}:${input.outcome}`); return {} },
        decisionOf: async (id: string) => REQUESTS[id] ?? null,
        withdraw: async (id: string) => { reached.push(`withdrawDay:${id}`) },
    },
}))

vi.mock("@/lib/services/attendance-absence-leave.service", () => ({
    AttendanceAbsenceLeaveService: { mark: async (companyId: string, input: any) => { reached.push(`leave:${companyId}:${input.userId}:${input.type}:${input.days}:${input.from}`); return {} } },
}))

vi.mock("@/lib/services/attendance-discrepancy.service", () => ({
    AttendanceDiscrepancyService: {
        list: async (companyId: string, page: { after?: string | null }) => { reached.push(`discrepancies:${companyId}${page.after ? `:${page.after}` : ""}`); return { open: [], openCount: 0, nextCursor: null, resolved: [] } },
        of: async (id: string) => ({ x1: { id: "x1", companyId: "c1", resolvedAt: null }, x2: { id: "x2", companyId: "c2", resolvedAt: null } } as any)[id] ?? null,
        resolve: async (id: string) => { reached.push(`resolve:${id}`) },
    },
}))

type Pkg = { hasCompanyManagement: boolean; hasHR: boolean; hasAttendanceTerminals?: boolean } | null
const ATTENDANCE: Pkg = { hasCompanyManagement: false, hasHR: true, hasAttendanceTerminals: true }
const HR_ONLY: Pkg = { hasCompanyManagement: false, hasHR: true }
const packages: Record<string, Pkg> = {}
const people: Record<string, { id: string; companyId: string; teamLeaderId: string | null }> = {
    emp: { id: "emp", companyId: "c1", teamLeaderId: "tl" },
    loner: { id: "loner", companyId: "c1", teamLeaderId: null },
    admin: { id: "admin", companyId: "c1", teamLeaderId: null },
    other: { id: "other", companyId: "c2", teamLeaderId: null },
}

beforeEach(() => {
    reached.length = 0
    mayLeave.length = 0
    deducts.length = 0
    packages.c1 = ATTENDANCE
    packages.c2 = ATTENDANCE
    packages.c3 = HR_ONLY
    prismaMock.company.findUnique = async ({ where }: any) => where.id in packages
        ? { id: where.id, adminSettingsEnabled: false, adminSettingsTabs: [], package: packages[where.id] } : null
    ;(prismaMock as any).user.findFirst = async ({ where }: any) => {
        const p = people[where.id]
        return p && p.companyId === where.companyId ? p : null
    }
})

function signIn(user: { id: string; role: string; companyId: string | null; grants?: Record<string, string> }, pkg: Pkg = ATTENDANCE) {
    state.session = {
        user: stepUpConfirmed({
            ...user,
            grants: user.grants ? encodeGrants(user.grants as any) : undefined,
            featureAccess: serializeAccess(resolveBundles(pkg, { isSuperAdmin: user.role === "SUPER_ADMIN" })),
        }),
    }
}
const admin = (pkg: Pkg = ATTENDANCE) => signIn({ id: "admin", role: "ADMIN", companyId: "c1", grants: BUILT_IN_GRANTS.ADMIN }, pkg)
const employee = () => signIn({ id: "emp", role: "EMPLOYEE", companyId: "c1", grants: BUILT_IN_GRANTS.EMPLOYEE })
const leader = () => signIn({ id: "tl", role: "EMPLOYEE", companyId: "c1", grants: {
    "attendance.approve_permissions": "TEAM", "attendance.approve_overtime": "TEAM", "attendance.correct": "TEAM",
} })
const superAdmin = () => signIn({ id: "sa", role: "SUPER_ADMIN", companyId: null })

const params = (id: string) => ({ params: Promise.resolve({ id }) }) as any
const PERMISSION = { date: "2026-10-21", type: "MIDDAY", start: "12:00", end: "13:00", reason: "Errand" }
const MISSING = { at: "2026-10-15T17:00", direction: "OUT", reason: "Forgot" }

const permissions = async (query = "") => (await import("@/app/api/attendance/permissions/route")).GET(new Request(url(`/api/attendance/permissions${query}`)))
const ask = async (body: unknown = PERMISSION) => (await import("@/app/api/attendance/permissions/route")).POST(withBody("POST", "/api/attendance/permissions", body))
const balance = async (query = "") => (await import("@/app/api/attendance/permissions/balance/route")).GET(new Request(url(`/api/attendance/permissions/balance${query}`)))
const cancel = async (id: string) => (await import("@/app/api/attendance/permissions/[id]/route")).DELETE(withBody("DELETE", `/api/attendance/permissions/${id}`, {}), params(id))
const decide = async (id: string, approve = true) =>
    (await import("@/app/api/attendance/permissions/[id]/decide/route")).POST(withBody("POST", `/api/attendance/permissions/${id}/decide`, { approve }), params(id))
const missing = async (query = "") => (await import("@/app/api/attendance/missing-punches/route")).GET(new Request(url(`/api/attendance/missing-punches${query}`)))
const report = async (body: unknown = MISSING) => (await import("@/app/api/attendance/missing-punches/route")).POST(withBody("POST", "/api/attendance/missing-punches", body))
const decideMissing = async (id: string, approve = true) =>
    (await import("@/app/api/attendance/missing-punches/[id]/decide/route")).POST(withBody("POST", `/api/attendance/missing-punches/${id}/decide`, { approve }), params(id))
const overtime = async (query = "from=2026-10-01&to=2026-10-31") => (await import("@/app/api/attendance/overtime/route")).GET(new Request(url(`/api/attendance/overtime?${query}`)))
const decideOvertime = async (userId: string, extra: Record<string, unknown> = {}) =>
    (await import("@/app/api/attendance/overtime/route")).POST(withBody("POST", "/api/attendance/overtime", { userId, date: "2026-10-18", status: "APPROVED", ...extra }))
const withdraw = async (id: string) => (await import("@/app/api/attendance/overtime/[id]/route")).DELETE(withBody("DELETE", `/api/attendance/overtime/${id}`, {}), params(id))

describe("asking for oneself", () => {
    it("is everybody's in a company with attendance: permission hours, the balance, a missing punch", async () => {
        employee()
        expect((await ask()).status).toBe(201)
        expect((await balance()).status).toBe(200)
        // For the day a request would be for: that day's month and policy (review on #14).
        expect((await balance("?date=2026-11-03")).status).toBe(200)
        expect((await report()).status).toBe(201)
        expect((await permissions("?mine=1")).status).toBe(200)
        expect((await missing("?mine=1")).status).toBe(200)
        expect((await cancel("r1")).status).toBe(200)
        expect(reached).toEqual(["ask:c1:emp", "balance:c1:emp:2026-10", "balance:c1:emp:2026-11:2026-11-03", "report:c1:emp", "permissions:c1:OWN", "missing:c1:OWN", "cancel:r1:emp"])
    })

    it("is nobody's in a company without attendance, and not the Super Admin's, who has none", async () => {
        admin(HR_ONLY)
        expect((await ask()).status).toBe(403)
        expect((await report()).status).toBe(403)
        superAdmin()
        expect((await ask()).status).toBe(403)
        expect((await report()).status).toBe(403)
        expect(reached).toEqual([])
    })

    it("refuses a body that isn't a request", async () => {
        employee()
        expect((await ask({ ...PERMISSION, type: "LUNCH" })).status).toBe(400)
        expect((await ask({ ...PERMISSION, start: "noon" })).status).toBe(400)
        expect((await report({ ...MISSING, at: "yesterday" })).status).toBe(400)
        expect(reached).toEqual([])
    })
})

describe("deciding", () => {
    it("is the Admin's, company-wide, for all three kinds", async () => {
        admin()
        expect((await permissions()).status).toBe(200)
        expect((await decide("r1")).status).toBe(200)
        expect((await missing()).status).toBe(200)
        expect((await decideMissing("r1", false)).status).toBe(200)
        expect((await overtime()).status).toBe(200)
        expect((await decideOvertime("emp")).status).toBe(200)
        expect((await withdraw("r1")).status).toBe(200)
        expect(reached).toEqual(["permissions:c1:COMPANY", "decide:r1:true", "missing:c1:COMPANY", "decideMissing:r1:false", "overtime:c1:COMPANY", "overtime:c1:emp:APPROVED", "withdraw:r1"])
    })

    it("is a team leader's for their team only", async () => {
        leader()
        expect((await permissions()).status).toBe(200)
        expect((await decide("r1")).status).toBe(200)
        expect((await decideOvertime("emp")).status).toBe(200)
        expect((await decideOvertime("loner")).status).toBe(403)
        expect((await decideMissing("rOwn")).status).toBe(403)
        expect(reached).toEqual(["permissions:c1:TEAM", "decide:r1:true", "overtime:c1:emp:APPROVED"])
    })

    it("is never anybody's on their own requests, the Admin's included", async () => {
        admin()
        expect((await decide("rOwn")).status).toBe(403)
        expect((await decideMissing("rOwn")).status).toBe(403)
        expect((await decideOvertime("admin")).status).toBe(403)
        expect((await withdraw("rOwn")).status).toBe(403)
        expect(reached).toEqual([])
    })

    it("is not an employee's, and never reaches into another company", async () => {
        employee()
        expect((await permissions()).status).toBe(403)
        expect((await missing()).status).toBe(403)
        expect((await overtime()).status).toBe(403)
        expect((await decide("r1")).status).toBe(403)
        admin()
        expect((await decide("rOther")).status).toBe(404)
        expect((await decideMissing("rOther")).status).toBe(404)
        expect((await withdraw("rOther")).status).toBe(404)
        expect((await decideOvertime("other")).status).toBe(404)
        expect((await decide("nope")).status).toBe(404)
        expect(reached).toEqual([])
    })

    it("lets the Super Admin decide in a company holding attendance, and only there", async () => {
        superAdmin()
        expect((await decide("r1")).status).toBe(200)
        expect((await decideOvertime("emp", { companyId: "c1" })).status).toBe(200)
        expect((await decideOvertime("emp", { companyId: "c3" })).status).toBe(404)
        expect(reached).toEqual(["decide:r1:true", "overtime:c1:emp:APPROVED"])
    })
})

describe("daily exceptions (§13.1)", () => {
    const exceptions = async (query = "from=2026-10-01&to=2026-10-19") => (await import("@/app/api/attendance/exceptions/route")).GET(new Request(url(`/api/attendance/exceptions?${query}`)))
    const decideDay = async (userId: string, extra: Record<string, unknown> = {}) =>
        (await import("@/app/api/attendance/decisions/route")).POST(withBody("POST", "/api/attendance/decisions", { userId, date: "2026-10-07", subject: "LATENESS", outcome: "EXCUSED", reason: "Metro strike", ...extra }))
    const withdrawDay = async (id: string) => (await import("@/app/api/attendance/decisions/[id]/route")).DELETE(withBody("DELETE", `/api/attendance/decisions/${id}`, {}), params(id))
    const teamViewer = () => signIn({ id: "tl", role: "EMPLOYEE", companyId: "c1", grants: { "attendance.view_team": "TEAM", "attendance.correct": "TEAM" } })

    it("are listed for whoever sees other people's attendance, at that scope, with what waits for them elsewhere", async () => {
        admin()
        expect((await exceptions()).status).toBe(200)
        teamViewer()
        expect((await exceptions()).status).toBe(200)
        employee()
        expect((await exceptions()).status).toBe(403)
        expect(reached).toEqual(["exceptions:c1:COMPANY:COMPANY:COMPANY:true", "exceptions:c1:TEAM:-:TEAM:false"])
    })

    it("are one person's when asked, still at the viewer's scope, with nothing of what waits elsewhere, which is everyone's", async () => {
        const one = "from=2026-10-01&to=2026-10-19&userId=emp"
        admin()
        const res = await exceptions(one)
        expect(res.status).toBe(200)
        expect((await res.json()).data.counts.faceOverdue).toBeNull()
        teamViewer()
        expect((await exceptions(one)).status).toBe(200)
        employee()
        expect((await exceptions(one)).status).toBe(403)
        expect(reached).toEqual(["exceptions:c1:COMPANY:-:-:false:emp", "exceptions:c1:TEAM:-:-:false:emp"])
    })

    it("show what a day cost only to whoever may see that person's pay (review on #15)", async () => {
        const money = async () => {
            const body = (await (await exceptions()).json()).data
            return [...body.late, ...body.absent, ...body.overtime].map((d: any) => [d.userId, d.deductionMinor, d.overtimeMinor])
        }
        admin()
        expect(await money()).toEqual([["emp", 15000, 2000], ["hr", 15000, 2000], ["emp", 15000, 2000], ["emp", 15000, 2000]])
        // Attendance at company scope, but no salary.view: minutes, not money — except one's own.
        signIn({ id: "hr", role: "EMPLOYEE", companyId: "c1", grants: { "attendance.view_team": "COMPANY", "attendance.correct": "COMPANY" } })
        expect(await money()).toEqual([["emp", null, null], ["hr", 15000, 2000], ["emp", null, null], ["emp", null, null]])
    })

    it("ask for real dates, in order, and at most two months", async () => {
        admin()
        expect((await exceptions("from=2026-10-19&to=2026-10-01")).status).toBe(400)
        expect((await exceptions("from=2026-01-01&to=2026-12-31")).status).toBe(400)
        expect(reached).toEqual([])
    })

    it("say what deducting all per policy would take only to whoever corrects somebody, at that scope (LATER_CHANGES_PLAN.md §7.85)", async () => {
        const deductible = async () => (await (await exceptions()).json()).data.deductible
        admin()
        expect(await deductible()).toMatchObject({ lateness: 1 })
        teamViewer()
        expect(await deductible()).toMatchObject({ lateness: 1 })
        signIn({ id: "hr", role: "EMPLOYEE", companyId: "c1", grants: { "attendance.view_team": "COMPANY" } })
        expect(await deductible()).toBeNull()
        expect(deducts).toEqual(["COMPANY:admin", "TEAM:tl"])
    })

    it("are deducted all at once by whoever corrects, for everyone that reaches or one person, over at most two months (LATER_CHANGES_PLAN.md §7.85)", async () => {
        const all = async (extra: Record<string, unknown> = {}) =>
            (await import("@/app/api/attendance/decisions/all/route")).POST(withBody("POST", "/api/attendance/decisions/all", { from: "2026-10-01", to: "2026-10-31", ...extra }))
        admin()
        const res = await all()
        expect(res.status).toBe(200)
        expect((await res.json()).data).toEqual({ lateness: 1, earlyLeave: 0, absence: 0 })
        expect((await all({ userId: "emp" })).status).toBe(200)
        expect((await all({ from: "2026-10-19", to: "2026-10-01" })).status).toBe(400)
        expect((await all({ from: "2026-01-01", to: "2026-12-31" })).status).toBe(400)
        expect((await all({ from: "October" })).status).toBe(400)
        teamViewer()
        expect((await all()).status).toBe(200)
        signIn({ id: "hr", role: "EMPLOYEE", companyId: "c1", grants: { "attendance.view_team": "COMPANY" } })
        expect((await all()).status).toBe(403)
        employee()
        expect((await all()).status).toBe(403)
        expect(reached).toEqual(["acceptAll:c1:2026-10-01:2026-10-31:-:COMPANY:admin", "acceptAll:c1:2026-10-01:2026-10-31:emp:COMPANY:admin", "acceptAll:c1:2026-10-01:2026-10-31:-:TEAM:tl"])
    })

    it("are decided by whoever corrects that person, never on their own day, never in another company", async () => {
        admin()
        expect((await decideDay("emp")).status).toBe(201)
        expect((await decideDay("emp", { subject: "ABSENCE", outcome: "ACCEPTED", reason: null })).status).toBe(201)
        expect((await decideDay("admin")).status).toBe(403)
        expect((await decideDay("other")).status).toBe(404)
        expect((await decideDay("emp", { subject: "LUNCH" })).status).toBe(400)
        expect((await withdrawDay("r1")).status).toBe(200)
        expect((await withdrawDay("rOwn")).status).toBe(403)
        expect((await withdrawDay("rOther")).status).toBe(404)
        teamViewer()
        expect((await decideDay("emp")).status).toBe(201)
        expect((await decideDay("loner")).status).toBe(403)
        employee()
        expect((await decideDay("loner")).status).toBe(403)
        expect(reached).toEqual(["dayDecision:c1:emp:LATENESS:EXCUSED", "dayDecision:c1:emp:ABSENCE:ACCEPTED", "withdrawDay:r1", "dayDecision:c1:emp:LATENESS:EXCUSED"])
    })
})

describe("an absent day turned into leave (§13.1, mark-leave)", () => {
    const LEAVE = { userId: "emp", date: "2026-10-07", type: "SICK", days: 1, from: "CREDIT", reason: "Sent a doctor's note" }
    const mark = async (extra: Record<string, unknown> = {}) => (await import("@/app/api/attendance/absence-leave/route")).POST(withBody("POST", "/api/attendance/absence-leave", { ...LEAVE, ...extra }))
    const exceptions = async () => (await import("@/app/api/attendance/exceptions/route")).GET(new Request(url("/api/attendance/exceptions?from=2026-10-01&to=2026-10-19")))
    const withdrawDay = async (id: string) => (await import("@/app/api/attendance/decisions/[id]/route")).DELETE(withBody("DELETE", `/api/attendance/decisions/${id}`, {}), params(id))
    const TEAM = { "attendance.view_team": "TEAM", "attendance.correct": "TEAM" }
    const lead = (grants: Record<string, string>) => signIn({ id: "tl", role: "EMPLOYEE", companyId: "c1", grants })

    it("takes both correcting their attendance and approving their leave, each at its scope", async () => {
        admin()
        expect((await mark()).status).toBe(201)
        lead({ ...TEAM, "dayoff.approve": "TEAM" })
        expect((await mark({ days: 0.5, from: "SALARY" })).status).toBe(201)
        expect((await mark({ userId: "loner" })).status).toBe(403)
        lead(TEAM)
        expect((await mark()).status).toBe(403)
        lead({ "attendance.view_team": "TEAM", "dayoff.approve": "TEAM" })
        expect((await mark()).status).toBe(403)
        employee()
        expect((await mark({ userId: "loner" })).status).toBe(403)
        expect(reached).toEqual(["leave:c1:emp:SICK:1:CREDIT", "leave:c1:emp:SICK:0.5:SALARY"])
    })

    it("is never one's own, another company's, or in a company with no leave", async () => {
        admin()
        expect((await mark({ userId: "admin" })).status).toBe(403)
        expect((await mark({ userId: "other" })).status).toBe(404)
        packages.c1 = { hasCompanyManagement: true, hasHR: false, hasAttendanceTerminals: true }
        expect((await mark()).status).toBe(403)
        expect(reached).toEqual([])
    })

    it("takes a type that can be asked for, days from 0 up, and a reason", async () => {
        admin()
        for (const wrong of [{ type: "UNPAID" }, { days: -1 }, { days: "1" }, { from: "BONUS" }, { reason: undefined }]) expect((await mark(wrong)).status, JSON.stringify(wrong)).toBe(400)
        expect(reached).toEqual([])
    })

    it("is offered on the list for the people both reach", async () => {
        admin()
        await exceptions()
        expect(mayLeave).toEqual(["emp", "loner"])
        mayLeave.length = 0
        lead({ ...TEAM, "dayoff.approve": "TEAM" })
        await exceptions()
        expect(mayLeave).toEqual(["emp"])
        mayLeave.length = 0
        lead(TEAM)
        await exceptions()
        expect(mayLeave).toEqual([])
    })

    it("is offered on one person's list as on everyone's", async () => {
        const GET = async () => (await import("@/app/api/attendance/exceptions/route")).GET(new Request(url("/api/attendance/exceptions?from=2026-10-01&to=2026-10-19&userId=emp")))
        lead({ ...TEAM, "dayoff.approve": "TEAM" })
        await GET()
        expect(mayLeave).toEqual(["emp"])
        mayLeave.length = 0
        lead(TEAM)
        await GET()
        expect(mayLeave).toEqual([])
    })

    it("says which leave it became only to whoever sees their leave, and that it's leave to the rest", async () => {
        const became = async () => (await (await exceptions()).json()).data.decided[0].leave
        admin()
        expect(await became()).toEqual({ type: "SICK", days: 1, from: "SALARY" })
        signIn({ id: "hr", role: "EMPLOYEE", companyId: "c1", grants: { "attendance.view_team": "COMPANY", "attendance.correct": "COMPANY" } })
        expect(await became()).toEqual({})
    })

    it("is undone by whoever holds both", async () => {
        admin()
        expect((await withdrawDay("rLeave")).status).toBe(200)
        lead(TEAM)
        expect((await withdrawDay("rLeave")).status).toBe(403)
        expect((await withdrawDay("r1")).status).toBe(200)
        expect(reached).toEqual(["withdrawDay:rLeave", "withdrawDay:r1"])
    })
})

describe("attendance changed after payroll (§12.3)", () => {
    const list = async () => (await import("@/app/api/attendance/discrepancies/route")).GET(new Request(url("/api/attendance/discrepancies")))
    const resolve = async (id: string, reason = "Refunded in October") =>
        (await import("@/app/api/attendance/discrepancies/[id]/resolve/route")).POST(withBody("POST", `/api/attendance/discrepancies/${id}/resolve`, { reason }), params(id))
    const payrollViewer = () => signIn({ id: "acc", role: "EMPLOYEE", companyId: "c1", grants: { "payroll.view": "COMPANY" } })

    it("is seen by whoever sees payroll, and settled by whoever prepares it, in their own company", async () => {
        admin()
        expect((await list()).status).toBe(200)
        // The next page of open ones follows from the last (review on #16).
        expect((await (await import("@/app/api/attendance/discrepancies/route")).GET(new Request(url("/api/attendance/discrepancies?after=2026-09-08_d1")))).status).toBe(200)
        expect((await resolve("x1")).status).toBe(200)
        expect((await resolve("x2")).status).toBe(404)
        expect((await resolve("nope")).status).toBe(404)
        payrollViewer()
        expect((await list()).status).toBe(200)
        expect((await resolve("x1")).status).toBe(403)
        employee()
        expect((await list()).status).toBe(403)
        expect(reached).toEqual(["discrepancies:c1", "discrepancies:c1:2026-09-08_d1", "resolve:x1", "discrepancies:c1"])
    })
})

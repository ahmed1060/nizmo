import { describe, it, expect, vi, beforeEach } from "vitest"
import { state, prismaMock, withBody, url } from "./permissions/employee-access.harness"
import { encodeGrants } from "./permissions/grants"
import { stepUpConfirmed } from "./permissions/test-actors"
import { BUILT_IN_GRANTS } from "./permissions/built-in"
import { serializeAccess, resolveBundles } from "./features/bundles"

vi.setConfig({ testTimeout: 60_000 })

/**
 * Who reaches a company's terminals and agents (ATTENDANCE_PLAN.md §16, §17).
 *
 * On the website they are on the Attendance settings tab, only for a company
 * holding the Terminals add-on, and since PR 277 (§17.10) only for the Super
 * Admin, unless the Super Admin lets the company set its own up: then for
 * those holding Set up fingerprint terminals. On the agent's side there is
 * no session: the token says which agent, and so which company. The services
 * are replaced; what is checked here is who reaches them.
 */

vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {}, logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))

const reached: string[] = []
const TOKENS: Record<string, any> = {
    "mka_good": { id: "ag1", companyId: "c1", name: "Office", timeZone: "Africa/Cairo" },
    "mka_revoked": { refused: "UNAUTHENTICATED" },
    "mka_banned": { refused: "COMPANY_BANNED" },
    "mka_unsold": { refused: "TERMINALS_NOT_INCLUDED" },
}
vi.mock("@/lib/services/attendance-agent.service", () => ({
    AttendanceAgentService: {
        list: async (companyId: string) => { reached.push(`agents:${companyId}`); return [] },
        create: async (companyId: string, name: string) => { reached.push(`createAgent:${companyId}:${name}`); return { agent: { id: "new" }, code: "K7QD-2MXP" } },
        agentOf: async (id: string) => ({ ag1: { id: "ag1", companyId: "c1", status: "ACTIVE" }, ag2: { id: "ag2", companyId: "c2", status: "ACTIVE" } } as any)[id] ?? null,
        revoke: async (id: string) => { reached.push(`revoke:${id}`) },
        reissueCode: async (id: string) => { reached.push(`reissue:${id}`); return { agent: { id }, code: "K7QD-2MXP" } },
        enrol: async (code: string) => {
            reached.push(`enrol:${code}`)
            if (code !== "K7QD-2MXP") throw new Error("ENROLMENT_CODE_INVALID")
            return { token: "mka_new", agentId: "ag1", name: "Office", company: "One", timeZone: "Africa/Cairo" }
        },
        authenticate: async (token: string) => TOKENS[token] ?? { refused: "UNAUTHENTICATED" },
        rotate: async (agent: { id: string }) => { reached.push(`rotate:${agent.id}`); return { token: "mka_next" } },
    },
}))

vi.mock("@/lib/services/attendance-device.service", () => ({
    AttendanceDeviceService: {
        list: async (companyId: string) => { reached.push(`devices:${companyId}`); return [] },
        directAllowed: async () => false,
        add: async (companyId: string, input: any) => { reached.push(`addDevice:${companyId}:${input.serialNumber}:${input.connection}`); return { device: { id: "new" }, path: input.connection === "DIRECT" ? "/api/terminals/hikvision/shown-once" : null } },
        issueAddress: async (id: string) => { reached.push(`address:${id}`); return { device: { id }, path: "/api/terminals/hikvision/shown-once" } },
        deviceOf: async (id: string) => ({ d1: { id: "d1", companyId: "c1" }, d2: { id: "d2", companyId: "c2" } } as any)[id] ?? null,
        update: async (id: string, input: any) => { reached.push(`updateDevice:${id}:${input.mode ?? ""}`); return {} },
        retire: async (id: string) => { reached.push(`retire:${id}`) },
        restore: async (id: string) => { reached.push(`restore:${id}`) },
        heartbeat: async (agent: { id: string; companyId: string }, beat: any) => { reached.push(`heartbeat:${agent.companyId}:${beat.devices.length}`); return { devices: [] } },
    },
}))

vi.mock("@/lib/services/terminal-first-contact.service", () => ({
    TerminalFirstContactService: {
        list: async (id: string) => { reached.push(`contacts:${id}`); return id === "d1" ? { name: "Lobby", firstContactAt: null, keptUntil: null, keeping: true, contacts: [] } : null },
    },
}))

vi.mock("@/lib/services/refused-scan.service", () => ({
    RefusedScanService: {
        list: async (agent: { id: string; companyId: string }) => { reached.push(`refused:${agent.companyId}:${agent.id}`); return { total: 0, scans: [], damaged: null } },
        damaged: async (agent: { id: string; companyId: string }) => { reached.push(`damaged:${agent.companyId}:${agent.id}`); return { timeZone: "Africa/Cairo", total: 0, records: [] } },
    },
}))

vi.mock("@/lib/services/attendance-ingest.service", () => ({
    AttendanceIngestService: {
        punches: async (agent: { companyId: string }, batch: any) => { reached.push(`punches:${agent.companyId}:${batch.punches.length}`); return { accepted: batch.punches.length, duplicates: 0, refused: [] } },
    },
}))

type Pkg = { hasCompanyManagement: boolean; hasHR: boolean; hasAttendanceTerminals?: boolean; hasAttendanceMobile?: boolean } | null
const TERMINALS: Pkg = { hasCompanyManagement: false, hasHR: true, hasAttendanceTerminals: true }
const MOBILE_ONLY: Pkg = { hasCompanyManagement: false, hasHR: true, hasAttendanceMobile: true }
const companies: Record<string, { adminSettingsEnabled: boolean; adminSettingsTabs: string[]; package: Pkg; terminalsSetupByCompany: boolean }> = {}

beforeEach(() => {
    reached.length = 0
    // Both let the company set its own terminals up; the tests that turn it off say so.
    companies.c1 = { adminSettingsEnabled: true, adminSettingsTabs: ["attendance"], package: TERMINALS, terminalsSetupByCompany: true }
    companies.c2 = { adminSettingsEnabled: true, adminSettingsTabs: ["attendance"], package: TERMINALS, terminalsSetupByCompany: true }
    prismaMock.company.findUnique = async ({ where }: any) => companies[where.id] ? { id: where.id, ...companies[where.id] } : null
})

function signIn(user: { id: string; role: string; companyId: string | null; grants?: Record<string, string> }, pkg: Pkg = TERMINALS) {
    state.session = {
        user: stepUpConfirmed({
            ...user,
            grants: user.grants ? encodeGrants(user.grants as any) : undefined,
            featureAccess: serializeAccess(resolveBundles(pkg, { isSuperAdmin: user.role === "SUPER_ADMIN" })),
        }),
    }
}
const admin = (pkg: Pkg = TERMINALS) => signIn({ id: "admin", role: "ADMIN", companyId: "c1", grants: BUILT_IN_GRANTS.ADMIN }, pkg)
const employee = () => signIn({ id: "emp", role: "EMPLOYEE", companyId: "c1", grants: BUILT_IN_GRANTS.EMPLOYEE })
const viewer = () => signIn({ id: "hr", role: "EMPLOYEE", companyId: "c1", grants: { "settings.view": "COMPANY" } })
// Saves every shown tab, but wasn't given Set up fingerprint terminals.
const settingsEditor = () => signIn({ id: "hr", role: "EMPLOYEE", companyId: "c1", grants: { "settings.view": "COMPANY", "settings.edit": "COMPANY" } })
// Given Set up fingerprint terminals, and with it settings.view, but not settings.edit.
const installer = () => signIn({ id: "it", role: "EMPLOYEE", companyId: "c1", grants: { "attendance.manage_terminals": "COMPANY", "settings.view": "COMPANY" } })
const superAdmin = () => signIn({ id: "sa", role: "SUPER_ADMIN", companyId: null })
/** Signed in as before, with no step-up code entered this session. */
const unconfirmed = () => { state.session.user = { ...state.session.user, stepUpAt: null } }

const params = (id: string) => ({ params: Promise.resolve({ id }) }) as any
const list = async (query = "") => (await import("@/app/api/attendance/agents/route")).GET(new Request(url(`/api/attendance/agents${query}`)))
const add = async (body: unknown) => (await import("@/app/api/attendance/agents/route")).POST(withBody("POST", "/api/attendance/agents", body))
const revoke = async (id: string) => (await import("@/app/api/attendance/agents/[id]/route")).DELETE(new Request(url(`/api/attendance/agents/${id}`), { method: "DELETE" }), params(id))
const reissue = async (id: string) => (await import("@/app/api/attendance/agents/[id]/code/route")).POST(new Request(url(`/api/attendance/agents/${id}/code`), { method: "POST" }), params(id))

const refused = async (id: string) => (await import("@/app/api/attendance/agents/[id]/refused/route")).GET(new Request(url(`/api/attendance/agents/${id}/refused`)), params(id))
const damaged = async (id: string) => (await import("@/app/api/attendance/agents/[id]/refused/damaged/route")).GET(new Request(url(`/api/attendance/agents/${id}/refused/damaged?locale=ar`)), params(id))

describe("on the website: the Attendance settings tab, with the Terminals add-on", () => {
    it("whoever reaches the terminals reads what was refused from their own company's agents, and its file, and nobody else does (§17.15)", async () => {
        for (const [name, ask] of [["refused", refused], ["damaged", damaged]] as const) {
            reached.length = 0
            companies.c1.package = TERMINALS
            for (const who of [admin, installer]) {
                who()
                expect((await ask("ag1")).status).toBe(200)
                expect((await ask("ag2")).status).toBe(404)
            }
            for (const who of [employee, viewer, settingsEditor]) {
                who()
                expect((await ask("ag1")).status).toBe(404)
            }
            superAdmin()
            expect((await ask("ag2")).status).toBe(200)
            expect((await ask("nobody")).status).toBe(404)
            companies.c1.package = MOBILE_ONLY
            expect((await ask("ag1")).status).toBe(403)
            expect(reached).toEqual([`${name}:c1:ag1`, `${name}:c1:ag1`, `${name}:c2:ag2`])
        }
        superAdmin()
        expect((await damaged("ag2")).headers.get("content-disposition")).toBe('attachment; filename="damaged-scans-ar.xlsx"')
    })

    it("an Admin with the tab, the company setting its own terminals up, adds, lists, re-codes and revokes its agents", async () => {
        admin()
        expect((await list()).status).toBe(200)
        const created = await add({ name: "Head office" })
        expect(created.status).toBe(201)
        expect((await created.json()).data.code).toBe("K7QD-2MXP")
        expect((await reissue("ag1")).status).toBe(200)
        expect((await revoke("ag1")).status).toBe(200)
        expect(reached).toEqual(["agents:c1", "createAgent:c1:Head office", "reissue:ag1", "revoke:ag1"])
    })

    it("is held to their own company: another's agent is as if absent", async () => {
        admin()
        expect((await add({ name: "Theirs", companyId: "c2" })).status).toBe(201)
        expect((await revoke("ag2")).status).toBe(404)
        expect((await reissue("ag2")).status).toBe(404)
        expect((await revoke("nope")).status).toBe(404)
        expect(reached).toEqual(["createAgent:c1:Theirs"])
    })

    it("shows nothing to whoever only sees or saves settings, without Set up fingerprint terminals (PR 277)", async () => {
        for (const who of [viewer, settingsEditor]) {
            who()
            expect((await list()).status).toBe(404)
            expect((await add({ name: "Mine" })).status).toBe(404)
            expect((await revoke("ag1")).status).toBe(404)
            expect((await reissue("ag1")).status).toBe(404)
        }
        expect(reached).toEqual([])
    })

    it("lets someone given Set up fingerprint terminals do everything there, without saving settings (PR 277)", async () => {
        installer()
        expect((await list()).status).toBe(200)
        expect((await add({ name: "Annex" })).status).toBe(201)
        expect((await reissue("ag1")).status).toBe(200)
        expect((await revoke("ag1")).status).toBe(200)
        expect(reached).toEqual(["agents:c1", "createAgent:c1:Annex", "reissue:ag1", "revoke:ag1"])
    })

    it("shows nothing to the company, its Admin included, until the Super Admin lets it set its own terminals up (PR 277)", async () => {
        companies.c1.terminalsSetupByCompany = false
        for (const who of [() => admin(), installer]) {
            who()
            expect((await list()).status).toBe(404)
            expect((await add({ name: "Mine" })).status).toBe(404)
            expect((await reissue("ag1")).status).toBe(404)
            expect((await revoke("ag1")).status).toBe(404)
        }
        expect(reached).toEqual([])
    })

    it("shows nothing where the company isn't shown the Attendance tab, whatever its people hold (PR 277)", async () => {
        companies.c1.adminSettingsTabs = ["general"]
        admin()
        expect((await list()).status).toBe(404)
        expect((await add({ name: "Mine" })).status).toBe(404)
        expect(reached).toEqual([])
    })

    it("asks for the step-up code to add an agent or issue its code again, not to look or revoke one (PR 277)", async () => {
        admin()
        unconfirmed()
        const added = await add({ name: "Head office" })
        expect(added.status).toBe(403)
        expect((await added.json()).code).toBe("STEP_UP_REQUIRED")
        expect((await reissue("ag1")).status).toBe(403)
        expect((await list()).status).toBe(200)
        expect((await revoke("ag1")).status).toBe(200)
        expect(reached).toEqual(["agents:c1", "revoke:ag1"])
    })

    it("shows nothing to an employee", async () => {
        employee()
        expect((await list()).status).toBe(404)
        expect((await add({ name: "Mine" })).status).toBe(404)
        expect(reached).toEqual([])
    })

    it("is closed to a company with attendance from the app only", async () => {
        companies.c1.package = MOBILE_ONLY
        admin(MOBILE_ONLY)
        expect((await list()).status).toBe(403)
        expect((await add({ name: "Head office" })).status).toBe(403)
        expect(reached).toEqual([])
    })

    it("lets the Super Admin act for a company they name, its switch off or on", async () => {
        companies.c2.terminalsSetupByCompany = false
        superAdmin()
        expect((await list()).status).toBe(400)
        expect((await list("?companyId=c2")).status).toBe(200)
        expect((await revoke("ag2")).status).toBe(200)
        expect(reached).toEqual(["agents:c2", "revoke:ag2"])
    })
})

const devices = async () => (await import("@/app/api/attendance/devices/route")).GET(new Request(url("/api/attendance/devices")))
const patchDevice = async (id: string, body: unknown) => (await import("@/app/api/attendance/devices/[id]/route")).PATCH(withBody("PATCH", `/api/attendance/devices/${id}`, body), params(id))
const retire = async (id: string) => (await import("@/app/api/attendance/devices/[id]/route")).DELETE(new Request(url(`/api/attendance/devices/${id}`), { method: "DELETE" }), params(id))
const restore = async (id: string) => (await import("@/app/api/attendance/devices/[id]/restore/route")).POST(new Request(url(`/api/attendance/devices/${id}/restore`), { method: "POST" }), params(id))
// A terminal added by hand, and its address issued again (§17.7, PR 292).
const TERMINAL = { name: "Lobby", serialNumber: "SN-9", brandId: "b1", mode: "ANY" }
const addDevice = async (body: unknown) => (await import("@/app/api/attendance/devices/route")).POST(withBody("POST", "/api/attendance/devices", body))
const newAddress = async (id: string) => (await import("@/app/api/attendance/devices/[id]/address/route")).POST(new Request(url(`/api/attendance/devices/${id}/address`), { method: "POST" }), params(id))

describe("terminals on the website", () => {
    it("are listed, renamed, given a mode, retired and restored by whoever may set terminals up", async () => {
        admin()
        expect((await devices()).status).toBe(200)
        expect((await patchDevice("d1", { name: "Front door", mode: "ENTRANCE" })).status).toBe(200)
        expect((await patchDevice("d1", { mode: "SIDEWAYS" })).status).toBe(400)
        expect((await retire("d1")).status).toBe(200)
        expect((await restore("d1")).status).toBe(200)
        expect(reached).toEqual(["devices:c1", "updateDevice:d1:ENTRANCE", "retire:d1", "restore:d1"])
    })

    it("are absent to whoever only sees or saves settings, and another company's to anyone (PR 277)", async () => {
        for (const who of [viewer, settingsEditor]) {
            who()
            expect((await devices()).status).toBe(404)
            expect((await patchDevice("d1", { name: "Mine" })).status).toBe(404)
            expect((await retire("d1")).status).toBe(404)
        }
        admin()
        expect((await patchDevice("d2", { name: "Mine" })).status).toBe(404)
        expect((await restore("d2")).status).toBe(404)
        expect(reached).toEqual([])
    })

    it("are absent to the company while the Super Admin sets them up (PR 277)", async () => {
        companies.c1.terminalsSetupByCompany = false
        admin()
        expect((await devices()).status).toBe(404)
        expect((await retire("d1")).status).toBe(404)
        expect(reached).toEqual([])
    })

    it("ask for the step-up code to retire one, not to rename it, set its mode or put it back (PR 277)", async () => {
        admin()
        unconfirmed()
        const retired = await retire("d1")
        expect(retired.status).toBe(403)
        expect((await retired.json()).code).toBe("STEP_UP_REQUIRED")
        expect((await patchDevice("d1", { name: "Front door", mode: "ENTRANCE" })).status).toBe(200)
        expect((await restore("d1")).status).toBe(200)
        expect(reached).toEqual(["updateDevice:d1:ENTRANCE", "restore:d1"])
    })

    it("are closed to a company with attendance from the app only", async () => {
        companies.c1.package = MOBILE_ONLY
        admin(MOBILE_ONLY)
        expect((await devices()).status).toBe(403)
        expect((await retire("d1")).status).toBe(403)
        expect((await addDevice({ ...TERMINAL, connection: "AGENT" })).status).toBe(403)
        expect((await newAddress("d1")).status).toBe(403)
        expect(reached).toEqual([])
    })

    it("are added by hand, and given a new address, by whoever may set terminals up (PR 292)", async () => {
        for (const who of [() => admin(), installer]) {
            who()
            const added = await addDevice({ ...TERMINAL, connection: "DIRECT" })
            expect(added.status).toBe(201)
            // The address, with its secret, is in the answer once.
            expect((await added.json()).data.path).toBe("/api/terminals/hikvision/shown-once")
            const through = await addDevice({ ...TERMINAL, connection: "AGENT" })
            expect((await through.json()).data.path).toBeNull()
            expect((await (await newAddress("d1")).json()).data.path).toBe("/api/terminals/hikvision/shown-once")
        }
        expect(reached).toEqual(["addDevice:c1:SN-9:DIRECT", "addDevice:c1:SN-9:AGENT", "address:d1", "addDevice:c1:SN-9:DIRECT", "addDevice:c1:SN-9:AGENT", "address:d1"])
    })

    it("are added only in the right shape, to the person's own company (PR 292)", async () => {
        admin()
        for (const bad of [{ ...TERMINAL }, { ...TERMINAL, connection: "SIDEWAYS" }, { ...TERMINAL, connection: "AGENT", mode: "SIDEWAYS" }, { ...TERMINAL, connection: "AGENT", brandId: "" }, { connection: "AGENT" }]) {
            expect((await addDevice(bad)).status).toBe(400)
        }
        // A company named in the body is ignored for anyone but the Super Admin.
        expect((await addDevice({ ...TERMINAL, connection: "AGENT", companyId: "c2" })).status).toBe(201)
        expect((await newAddress("d2")).status).toBe(404)
        expect((await newAddress("nope")).status).toBe(404)
        expect(reached).toEqual(["addDevice:c1:SN-9:AGENT"])
    })

    it("ask for the step-up code where a terminal's address is issued, not to add one through the agent (PR 292)", async () => {
        admin()
        unconfirmed()
        const direct = await addDevice({ ...TERMINAL, connection: "DIRECT" })
        expect(direct.status).toBe(403)
        expect((await direct.json()).code).toBe("STEP_UP_REQUIRED")
        const again = await newAddress("d1")
        expect(again.status).toBe(403)
        expect((await again.json()).code).toBe("STEP_UP_REQUIRED")
        expect((await addDevice({ ...TERMINAL, connection: "AGENT" })).status).toBe(201)
        expect(reached).toEqual(["addDevice:c1:SN-9:AGENT"])
    })

    it("aren't added, or given an address, by anyone else (PR 292)", async () => {
        for (const who of [viewer, settingsEditor, employee]) {
            who()
            expect((await addDevice({ ...TERMINAL, connection: "AGENT" })).status).toBe(404)
            expect((await addDevice({ ...TERMINAL, connection: "DIRECT" })).status).toBe(404)
            expect((await newAddress("d1")).status).toBe(404)
        }
        companies.c1.terminalsSetupByCompany = false
        admin()
        expect((await addDevice({ ...TERMINAL, connection: "AGENT" })).status).toBe(404)
        expect((await newAddress("d1")).status).toBe(404)
        expect(reached).toEqual([])
        // The Super Admin does, for the company they name, its switch off or on.
        superAdmin()
        expect((await addDevice({ ...TERMINAL, connection: "AGENT" })).status).toBe(400)
        expect((await addDevice({ ...TERMINAL, connection: "DIRECT", companyId: "c1" })).status).toBe(201)
        expect((await newAddress("d1")).status).toBe(200)
        expect(reached).toEqual(["addDevice:c1:SN-9:DIRECT", "address:d1"])
    })
})

describe("the Super Admin's view of every company's terminals", () => {
    it("is the Super Admin's alone", async () => {
        const overview = async () => (await import("@/app/api/admin/terminals/route")).GET(new Request(url("/api/admin/terminals")))
        prismaMock.company.findMany = async () => []
        superAdmin()
        expect((await overview()).status).toBe(200)
        admin()
        expect((await overview()).status).toBe(403)
    })

    it("reads a terminal's first contacts alone: a company's own people are refused, whatever they hold (PR 294)", async () => {
        const contacts = async (id: string) => (await import("@/app/api/attendance/devices/[id]/first-contacts/route")).GET(new Request(url(`/api/attendance/devices/${id}/first-contacts`)), params(id))
        superAdmin()
        expect((await contacts("d1")).status).toBe(200)
        expect((await contacts("nobody")).status).toBe(404)
        // Its own company's Admin, and whoever may set its terminals up, see what the terminal sends nowhere.
        for (const who of [admin, installer, settingsEditor, viewer, employee]) {
            who()
            expect((await contacts("d1")).status).toBe(403)
        }
        state.session = null
        expect((await contacts("d1")).status).toBe(401)
        expect(reached).toEqual(["contacts:d1", "contacts:nobody"])
    })
})

const agentCall = async (token: string | null, body: unknown = {}, extra: Record<string, string> = {}) =>
    (await import("@/app/api/agent/token/route")).POST(new Request(url("/api/agent/token"), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra },
        body: typeof body === "string" ? body : JSON.stringify(body),
    }))
const enrol = async (body: unknown) => (await import("@/app/api/agent/enrol/route")).POST(withBody("POST", "/api/agent/enrol", body))

describe("on the agent's side: the token is the identity", () => {
    it("enrols with a valid code, and says nothing more for a wrong one", async () => {
        const ok = await enrol({ code: "K7QD-2MXP", hostname: "OFFICE-PC" })
        expect(ok.status).toBe(201)
        expect((await ok.json()).data.token).toBe("mka_new")
        const bad = await enrol({ code: "AAAA-AAAA" })
        expect(bad.status).toBe(400)
        expect((await bad.json()).code).toBe("ENROLMENT_CODE_INVALID")
        expect((await enrol({})).status).toBe(400)
        expect(reached).toEqual(["enrol:K7QD-2MXP", "enrol:AAAA-AAAA"])
    })

    it("refuses a request with no token, a malformed one, or one that is not an agent's", async () => {
        state.session = null
        for (const token of [null, "abc", "mka_revoked"]) {
            const res = await agentCall(token)
            expect(res.status).toBe(401)
            expect((await res.json()).code).toBe("UNAUTHENTICATED")
        }
        expect(reached).toEqual([])
    })

    it("refuses a banned company's agent, and one whose company no longer has terminals", async () => {
        expect((await (await agentCall("mka_banned")).json()).code).toBe("COMPANY_BANNED")
        expect((await agentCall("mka_unsold")).status).toBe(403)
        expect(reached).toEqual([])
    })

    it("lets an enrolled agent through, with no session at all", async () => {
        state.session = null
        const res = await agentCall("mka_good")
        expect(res.status).toBe(200)
        expect((await res.json()).data.token).toBe("mka_next")
        expect(reached).toEqual(["rotate:ag1"])
    })

    it("records a heartbeat for the agent's own company, and refuses one in the wrong shape", async () => {
        const heartbeat = async (body: unknown) => (await import("@/app/api/agent/heartbeat/route")).POST(new Request(url("/api/agent/heartbeat"), {
            method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer mka_good" }, body: JSON.stringify(body),
        }))
        const ok = { agentVersion: "1.0.0", queueDepth: 0, clock: "2026-10-01T08:00:00Z", devices: [{ serialNumber: "SN1", reachable: true }], companyId: "c2" }
        expect((await heartbeat(ok)).status).toBe(200)
        const bad = await heartbeat({ ...ok, queueDepth: -1 })
        expect(bad.status).toBe(400)
        expect((await bad.json()).code).toBe("INVALID_BODY")
        // A company in the body is ignored: the agent's is c1.
        expect(reached).toEqual(["heartbeat:c1:1"])
    })

    it("takes punches for the agent's own company, and refuses a batch in the wrong shape", async () => {
        const deliver = async (token: string, body: unknown) => (await import("@/app/api/agent/punches/route")).POST(new Request(url("/api/agent/punches"), {
            method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
        }))
        const punch = { serialNumber: "SN1", userNumber: "7", at: "2026-09-14T09:05:00" }
        expect((await deliver("mka_good", { punches: [punch], companyId: "c2" })).status).toBe(200)
        expect((await deliver("mka_good", { punches: [] })).status).toBe(400)
        // What's no batch at all is refused whole, and said in the log with no more than its code and the field (PR 686).
        const warned = vi.spyOn(console, "warn").mockImplementation(() => {})
        try {
            expect((await deliver("mka_good", { punches: punch })).status).toBe(400)
            expect(warned.mock.calls.map(c => String(c[0]))).toEqual([expect.stringContaining("/api/agent/punches from agent ag1 refused: 400 INVALID_BODY (punches ")])
        } finally {
            warned.mockRestore()
        }
        // A damaged record is no reason to refuse the scans it came with: the service refuses it alone.
        expect((await deliver("mka_good", { punches: [punch, { ...punch, userNumber: "" }, { ...punch, at: "14/09/2026 09:05" }] })).status).toBe(200)
        expect((await deliver("mka_revoked", { punches: [punch] })).status).toBe(401)
        expect(reached).toEqual(["punches:c1:1", "punches:c1:3"])
    })

    it("holds every agent while maintenance mode is on, to try again later (review on #17)", async () => {
        const routes = {
            punches: () => import("@/app/api/agent/punches/route"), heartbeat: () => import("@/app/api/agent/heartbeat/route"),
            token: () => import("@/app/api/agent/token/route"), enrol: () => import("@/app/api/agent/enrol/route"),
        }
        const post = async (route: keyof typeof routes, token: string | null, body: unknown) => (await routes[route]()).POST(new Request(url(`/api/agent/${route}`), {
            method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
        }))
        prismaMock.systemSettings.findUnique = async () => ({ id: "default", maintenanceMode: true })
        try {
            for (const [route, token, body] of [
                ["punches", "mka_good", { punches: [{ serialNumber: "SN1", userNumber: "7", at: "2026-09-14T09:05:00" }] }],
                ["heartbeat", "mka_good", { agentVersion: "1.0.0", queueDepth: 0, clock: "2026-10-01T08:00:00Z", devices: [] }],
                ["token", "mka_good", {}],
                ["enrol", null, { code: "K7QD-2MXP" }],
            ] as const) {
                const res = await post(route, token, body)
                // A 5xx: the agent keeps what it holds and tries again next round.
                expect(res.status, route).toBe(503)
                expect((await res.json()).code, route).toBe("MAINTENANCE")
            }
            expect(reached).toEqual([])
        } finally {
            prismaMock.systemSettings.findUnique = async () => null
        }
        expect((await agentCall("mka_good")).status).toBe(200)
    })

    it("refuses a body that is not a JSON object, or too large", async () => {
        expect((await (await agentCall("mka_good", "[1,2]")).json()).code).toBe("INVALID_BODY")
        expect((await (await agentCall("mka_good", "{nope")).json()).code).toBe("INVALID_BODY")
        expect((await agentCall("mka_good", {}, { "Content-Length": String(3 * 1024 * 1024) })).status).toBe(413)
        expect(reached).toEqual([])
    })
})

import { describe, it, expect, vi } from "vitest"
import { state, prismaMock, onClients, as, url, withBody, type ActorName } from "./permissions/client-access.harness"

vi.setConfig({ testTimeout: 120_000 })

/**
 * A client someone isn't on (CLIENTS_PLAN.md §9.2), through the real routes
 * and services: whatever they ask of it, or of its sections and records, is
 * answered as if there were no such client, so a link doesn't confirm it's
 * there. For whoever is on it, and for whoever sees every client, nothing
 * changes: lib/permissions/client-access.characterization.test.ts.
 */

vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))
vi.mock("@/lib/storage", () => ({ supabase: { storage: { from: () => ({ remove: async () => ({}) }) } } }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {}, logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notify: async () => {}, notifyMany: async () => {} } }))

const records = () => import("@/app/api/records/route")
const sections = () => import("@/app/api/records/sections/route")
const clients = () => import("@/app/api/clients/route")
const accountant = () => import("@/app/api/clients/accountant/route")
const staff = () => import("@/app/api/clients/staff/route")
const P = { params: {} }
const GET = (path: string) => new Request(url(path))
const DEL = (path: string) => new Request(url(path), { method: "DELETE" })

type Fixture = { client: string; section: string; record: string }
/** One that's there, in the caller's own company, and one that isn't. */
const THERE: Fixture = { client: "v-1", section: "s-1", record: "r-1" }
const GONE: Fixture = { client: "v-9", section: "s-9", record: "r-9" }

const ASKED: [string, (f: Fixture) => Promise<Response>][] = [
    ["its sections", async f => (await sections()).GET(GET(`/api/records/sections?clientId=${f.client}`), P)],
    ["adding a section", async f => (await sections()).POST(withBody("POST", "/api/records/sections", { clientId: f.client, title: "New" }), P)],
    ["renaming a section", async f => (await sections()).PUT(withBody("PUT", "/api/records/sections", { id: f.section, title: "Renamed" }), P)],
    ["a record", async f => (await records()).GET(GET(`/api/records?id=${f.record}`), P)],
    ["adding a record", async f => (await records()).POST(withBody("POST", "/api/records", { sectionId: f.section, content: "Hello" }), P)],
    ["adding a record to a new section", async f => (await records()).POST(withBody("POST", "/api/records", { clientId: f.client, sectionTitle: "Notes", sectionKind: "TEXT", content: "Hello" }), P)],
    ["editing a record", async f => (await records()).PUT(withBody("PUT", "/api/records", { id: f.record, content: "Edited", filesBefore: [] }), P)],
    ["its details", async f => (await clients()).GET(GET(`/api/clients?id=${f.client}`), P)],
    ["who's responsible for it", async f => (await staff()).GET(GET(`/api/clients/staff?clientId=${f.client}`), P)],
    ["who may be picked for it", async f => (await accountant()).GET(GET(`/api/clients/accountant?clientId=${f.client}`), P)],
    ["picking its accountant", async f => (await accountant()).PUT(withBody("PUT", "/api/clients/accountant", { clientId: f.client, userId: "emp" }), P)],
    ["adding someone to it", async f => (await staff()).POST(withBody("POST", "/api/clients/staff", { clientId: f.client, userIds: ["emp"] }), P)],
    ["taking someone off it", async f => (await staff()).DELETE(DEL(`/api/clients/staff?clientId=${f.client}&userId=emp`), P)],
]

describe("a client someone isn't on", () => {
    for (const actor of ["leader", "employee"] as ActorName[]) for (const [what, ask] of ASKED) {
        it(`answers ${actor} on ${what} as one that isn't there`, async () => {
            as(actor)
            onClients.has = () => false
            const [there, gone] = [await ask(THERE), await ask(GONE)]
            // 403 where the role doesn't open it at all, before anything is looked up.
            expect([403, 404]).toContain(there.status)
            expect({ status: there.status, body: await there.json() }).toEqual({ status: gone.status, body: await gone.json() })
        })
    }

    it("opens for a leader who's on it", async () => {
        onClients.has = (userId, clientId) => userId === "tl" && clientId === "v-1"
        as("leader")
        for (const [what, ask] of ASKED.slice(0, 7)) expect((await ask(THERE)).status, what).toBeLessThan(300)
        as("employee")
        expect((await ASKED[3][1](THERE)).status).toBe(404)
    })

    it("opens for the Admin, who sees every one", async () => {
        onClients.has = () => false
        as("admin")
        for (const [what, ask] of ASKED.slice(0, 7)) expect((await ask(THERE)).status, what).toBeLessThan(300)
    })
})

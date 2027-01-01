import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { attestedText, taskLocationChallenge } from "./attendance/signed-text"
import { fakeAppAttestKey } from "./attendance/fixtures/fake-app-attest"
import { stripComments } from "./strip-comments"
import { updateSystemSettingsSchema } from "./validations/system-settings.schema"
import { takeAppSigns } from "./validations/task-location-signs.schema"

/**
 * The signs of a fake location sent from a task (LATER_CHANGES_PLAN.md
 * §7.83), through the submit route: kept for each new location, judged after
 * the sender has their answer, and out of everything but their own table.
 */
const KEY = "a".repeat(64)
const NONCE = "a-one-time-number-from-the-server"
const READING = { latitude: 30.0444, longitude: 31.2357, accuracy: 12.5 }
const LOCATION = JSON.stringify({ ...READING, address: "Cairo" })
const SENT_AT = "2027-01-02T08:00:00.123Z"
const APP_ID = "TEAM123456.com.shsd.nizmo"

const state = vi.hoisted(() => ({
    role: "EMPLOYEE", settings: {} as Record<string, unknown>, signs: [] as any[], audits: [] as any[], submitted: [] as any[], later: [] as (() => unknown)[],
    numbers: [] as { purpose: string; userId: string; used: boolean }[], phone: null as any, phoneMoved: 0, broken: false, access: true, lookup: null as null | (() => Promise<unknown>),
}))
vi.mock("next-auth", () => ({ getServerSession: async () => ({ user: { id: "e1", role: state.role, companyId: state.role === "SUPER_ADMIN" ? null : "c1", name: "Ehab" } }) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("next/server", async original => ({ ...(await original<typeof import("next/server")>()), after: (run: () => unknown) => { state.later.push(run) } }))
vi.mock("@/lib/security", () => ({ verifyResourceAccess: async () => state.access }))
vi.mock("@/lib/permissions/shape", () => ({ shapeTask: (_: unknown, task: unknown) => task }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {}, logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))
vi.mock("@/lib/services/system-settings.service", () => ({ SystemSettingsService: { get: async () => state.settings } }))
vi.mock("@/lib/services/task.service", () => ({
    TaskService: {
        submit: async (id: string, userId: string, _session: unknown, data: any) => {
            state.submitted.push(structuredClone(data))
            const before = [{ type: "LOCATION_ADDED", authorId: userId, date: "2027-01-01T08:00:00.000Z", location: "{}" }]
            return { id, companyId: "c1", comments: data.location
                ? [...before, { type: "LOCATION_ADDED", authorId: userId, date: SENT_AT, location: data.location }, { type: "LOCATION_ADDED", authorId: "other", date: "2027-01-02T09:00:00.000Z", location: "{}" }]
                : before }
        },
    },
}))
// proxycheck.io, when a test gives it an answer: nobody is asked by default, as in the app with no key.
vi.mock("@/lib/network-lookup", async original => {
    const real = await original<typeof import("./network-lookup")>()
    return { ...real, networkOf: (ip: string | null) => real.networkOf(ip, (state.lookup ?? null) as never, 20) }
})
vi.mock("@/lib/prisma", () => {
    const prisma: any = {
        task: { findUnique: async () => ({ companyId: "c1", location: null, place: { latitude: 30.0444, longitude: 31.2357, radiusMeters: null }, company: { timezone: "Africa/Cairo" } }) },
        auditLog: { create: async ({ data }: any) => { state.audits.push(data) } },
        taskLocationSign: {
            create: async ({ data }: any) => { if (state.broken) throw new Error("db"); state.signs.push({ id: `s${state.signs.length}`, ...data }); return state.signs.at(-1) },
            // An earlier one of theirs with the very same numbers, the latest first.
            findFirst: async ({ where }: any) => state.signs
                .filter(s => s.userId === where.userId && s.latitude === where.latitude && s.longitude === where.longitude && s.accuracyMeters === where.accuracyMeters && s.sentAt < where.sentAt.lt)
                .sort((a, b) => +b.sentAt - +a.sentAt)[0] ?? null,
            updateMany: async ({ where, data }: any) => { for (const s of state.signs) if (s.id === where.id) Object.assign(s, data) },
        },
        checkInPhone: { findFirst: async ({ where }: any) => (state.phone && where.userId === "e1" && where.keyFingerprint === KEY ? state.phone : null), updateMany: async () => { state.phoneMoved++ } },
        attendanceChallenge: {
            deleteMany: async () => {},
            create: async ({ data }: any) => { state.numbers.push({ purpose: data.purpose, userId: data.userId, used: false }) },
            updateMany: async ({ where }: any) => {
                const found = state.numbers.find(n => !n.used && n.purpose === where.purpose && n.userId === where.userId)
                if (!found) return { count: 0 }
                found.used = true
                return { count: 1 }
            },
        },
        $queryRaw: async () => [],
        $transaction: async (run: any) => run(prisma),
    }
    return { prisma }
})

const ctx = { params: Promise.resolve({ id: "t1" }) } as never
const json = (body: unknown, method = "PUT", headers: Record<string, string> = {}) => new Request("http://localhost/api/tasks/t1/submit", { method, headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7", ...headers }, body: JSON.stringify(body) })
async function send(appSigns?: unknown, over: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
    const { PUT } = await import("@/app/api/tasks/[id]/submit/route")
    const res = await PUT(json({ note: "", costEntries: [], location: LOCATION, isDraft: true, ...(appSigns === undefined ? {} : { appSigns }), ...over }, "PUT", headers), ctx)
    return { status: res.status, body: await res.json() }
}
const answered = async () => { for (const run of state.later.splice(0)) await run() }
const challenge = (over: Partial<Parameters<typeof taskLocationChallenge>[0]> = {}) => attestedText("TASK_LOCATION", taskLocationChallenge({ nonce: NONCE, taskId: "t1", ...READING, mocked: false, ...over }))

beforeEach(() => {
    Object.assign(state, { role: "EMPLOYEE", settings: { taskLocationAppCheck: true }, signs: [], audits: [], submitted: [], later: [], numbers: [{ purpose: "TASK_LOCATION", userId: "e1", used: false }], phone: null, phoneMoved: 0, broken: false, access: true, lookup: null })
    process.env.APP_ATTEST_APP_ID = APP_ID
    delete process.env.PLAY_INTEGRITY_SERVICE_ACCOUNT
    delete process.env.FCM_SERVICE_ACCOUNT
})

describe("a new location from a task", () => {
    it("keeps the phone's word that it was simulated, and accepts the location all the same", async () => {
        const res = await send({ platform: "ANDROID", mocked: true })
        expect(res.status).toBe(200)
        expect(state.signs).toHaveLength(1)
        expect(state.signs[0]).toMatchObject({ companyId: "c1", taskId: "t1", userId: "e1", platform: "ANDROID", mocked: true, proofReason: "WAITING" })
        expect(state.signs[0].sentAt.toISOString()).toBe(SENT_AT)
    })

    it("keeps that it wasn't, and that the phone couldn't say: an old build, or no answer in time", async () => {
        await send({ platform: "ANDROID", mocked: false })
        await send({ platform: "IOS", mocked: null })
        expect(state.signs.map(s => [s.platform, s.mocked])).toEqual([["ANDROID", false], ["IOS", null]])
    })

    it("from a browser is kept as a browser's, with nothing said of a phone or an app", async () => {
        await send()
        await answered()
        expect(state.signs).toHaveLength(1)
        expect(state.signs[0]).toMatchObject({ platform: null, mocked: null, proofReason: null })
        expect(state.signs[0].verified).toBeUndefined()
    })

    it("is saved whatever becomes of its signs", async () => {
        state.broken = true
        expect((await send({ platform: "ANDROID", mocked: true })).status).toBe(200)
        state.broken = false
        // Not as the app sends them: a location all the same, kept as a browser's.
        for (const junk of ["x", 5, null, [], { platform: "WINDOWS", mocked: true }, { platform: "IOS", mocked: "no" }]) expect((await send(junk)).status).toBe(200)
        expect(state.signs.every(s => s.platform === null)).toBe(true)
    })

    it("keeps the reading and the address it came from as sent, and looks at them once the sender has their answer", async () => {
        await send()
        expect(state.signs[0]).toMatchObject({ latitude: READING.latitude, longitude: READING.longitude, accuracyMeters: READING.accuracy, ip: "203.0.113.7" })
        expect(state.signs[0].browserSigns).toBeUndefined()
        await answered()
        expect(state.signs[0].browserSigns).toEqual({ repeated: false, repeatOf: null, vpn: false, network: null, place: "Cairo", verdict: null, meters: 0, phone: null })
    })

    it("has no address where there's none to read, and no coordinates where it has none", async () => {
        await send(undefined, { location: "the office" }, { "x-forwarded-for": "not an address" })
        await answered()
        expect(state.signs[0]).toMatchObject({ latitude: null, longitude: null, accuracyMeters: null, ip: null })
        expect(state.signs[0].browserSigns).toMatchObject({ repeated: false, meters: null, place: null })
    })

    it("is repeated when it's digit for digit an earlier one of theirs from another day, not a double press", async () => {
        const row = (over: Record<string, unknown>) => ({ id: "old", userId: "e1", latitude: READING.latitude, longitude: READING.longitude, accuracyMeters: READING.accuracy, sentAt: new Date("2027-01-01T08:00:00.000Z"), ...over })
        const repeats = async (...earlier: any[]) => { state.signs = earlier; await send(); await answered(); return state.signs.at(-1).browserSigns }
        expect(await repeats(row({}))).toMatchObject({ repeated: true, repeatOf: { id: "old", at: "2027-01-01T08:00:00.000Z" } })
        // The same day in Cairo, from 22:00 UTC the evening before: a second press.
        expect(await repeats(row({ sentAt: new Date("2027-01-01T22:30:00.000Z") }))).toMatchObject({ repeated: false, repeatOf: null })
        expect(await repeats(row({ sentAt: new Date("2027-01-01T21:59:00.000Z") }))).toMatchObject({ repeated: true })
        for (const other of [{ userId: "e2" }, { latitude: 30.04440001 }, { accuracyMeters: 12.51 }]) expect(await repeats(row(other)), JSON.stringify(other)).toMatchObject({ repeated: false })
    })

    it("asks no service of its network while none is picked, and one that fails or hangs stops nothing", async () => {
        const asked = vi.spyOn(globalThis, "fetch")
        await send(); await answered()
        expect(asked).not.toHaveBeenCalled()
        asked.mockRestore()
        const network = async (lookup: () => Promise<unknown>) => { state.lookup = lookup; expect((await send()).status).toBe(200); await answered(); return state.signs.at(-1).browserSigns }
        const vpn = { vpn: true, provider: "A host", country: "NL", service: null }
        expect(await network(async () => vpn)).toMatchObject({ vpn: true, network: vpn })
        expect(await network(async () => { throw new Error("down") })).toMatchObject({ vpn: false, network: { failed: true }, repeated: false })
        expect(await network(() => new Promise(() => {}))).toMatchObject({ vpn: false, network: { failed: true } })
    })

    it("is the only thing that makes a row, and never a Super Admin's", async () => {
        await send({ platform: "ANDROID", mocked: true }, { location: undefined, note: "Done" })
        state.role = "SUPER_ADMIN"
        await send({ platform: "ANDROID", mocked: true })
        expect(state.signs).toEqual([])
    })
})

describe("Google's and Apple's check", () => {
    const key = fakeAppAttestKey(APP_ID)
    const iphone = (text: string, over: Record<string, unknown> = {}) => ({ platform: "IOS", mocked: false, nonce: NONCE, keyFingerprint: KEY, token: JSON.stringify({ assertion: key.assertion(text, 8) }), ...over })
    beforeEach(() => { state.phone = { appAttestKey: key.publicKey, appAttestCounter: 7, appAttestEnvironment: "production" } })
    const result = async () => { await answered(); return [state.signs.at(-1).verified, state.signs.at(-1).proofReason] }

    it("runs after the sender has their answer, and passes a proof over that very location", async () => {
        await send(iphone(challenge()))
        expect(state.signs[0]).toMatchObject({ proofReason: "WAITING" })
        expect(state.numbers[0].used).toBe(false)
        expect(await result()).toEqual([true, null])
    })

    it("leaves the phone's counter to its check-ins", async () => {
        await send(iphone(challenge()))
        await answered()
        expect(state.phoneMoved).toBe(0)
    })

    it("doesn't pass a proof of another place, task, accuracy or word of the phone's", async () => {
        for (const over of [{ latitude: 30.05 }, { taskId: "t2" }, { accuracy: 5 }, { mocked: true }, { nonce: "another-number-from-the-server" }]) {
            state.numbers = [{ purpose: "TASK_LOCATION", userId: "e1", used: false }]
            await send(iphone(challenge(over)))
            expect(await result(), JSON.stringify(over)).toEqual([false, "BAD_SIGNATURE"])
        }
    })

    it("takes a number once, and not one given for a check-in", async () => {
        await send(iphone(challenge()))
        await answered()
        await send(iphone(challenge()))
        expect(await result()).toEqual([false, "CHALLENGE_INVALID"])
        state.numbers = [{ purpose: "CHECK_IN", userId: "e1", used: false }]
        await send(iphone(challenge()))
        expect(await result()).toEqual([false, "CHALLENGE_INVALID"])
        expect(state.numbers[0].used).toBe(false)
    })

    it("says why for a phone not registered, one that sent no proof, and a server not set up, none of them stopped", async () => {
        state.phone = null
        expect((await send(iphone(challenge()))).status).toBe(200)
        expect(await result()).toEqual([false, "NO_ATTESTED_KEY"])
        expect((await send({ platform: "IOS", mocked: false, nonce: NONCE })).status).toBe(200)
        expect(await result()).toEqual([false, "MISSING"])
        state.numbers = [{ purpose: "TASK_LOCATION", userId: "e1", used: false }]
        expect((await send({ platform: "ANDROID", mocked: false, nonce: NONCE, token: "token" })).status).toBe(200)
        expect(await result()).toEqual([false, "NOT_CONFIGURED"])
    })

    it("turned off, judges nothing and gives the app no number to prove, and keeps the phone's word", async () => {
        state.settings = { taskLocationAppCheck: false }
        await send(iphone(challenge(), { mocked: true }))
        await answered()
        expect(state.signs[0]).toMatchObject({ mocked: true, proofReason: "OFF" })
        expect(state.numbers[0].used).toBe(false)
        expect(await number()).toEqual({ nonce: null })
    })

    const number = async () => {
        const { POST } = await import("@/app/api/tasks/[id]/location-proof/route")
        const res = await POST(json({}, "POST"), ctx)
        return res.status === 200 ? (await res.json()).data : res.status
    }
    it("turned on, gives a number for a task's location alone, to whoever may open the task", async () => {
        state.numbers = []
        expect((await number()).nonce.length).toBeGreaterThanOrEqual(20)
        expect(state.numbers).toEqual([{ purpose: "TASK_LOCATION", userId: "e1", used: false }])
        state.access = false
        expect(await number()).toBe(403)
    })
})

describe("the signs are the Super Admin's alone, until they're shown", () => {
    it("so they're not on the task, in the answer, or in the audit log a company's own people may read", async () => {
        const res = await send({ platform: "ANDROID", mocked: true, nonce: NONCE, token: "the-token" })
        await answered()
        expect(state.audits).toHaveLength(1)
        for (const [where, kept] of Object.entries({ task: state.submitted, answer: res.body, audit: state.audits })) {
            expect(JSON.stringify(kept), where).not.toMatch(/appSigns|mocked|the-token|ANDROID|proofReason|browserSigns|203\.0\.113/)
        }
        expect(state.audits[0].details).toMatchObject({ location: LOCATION })
    })

    it("and nothing but the two services for them reads their table", () => {
        const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
            const path = join(dir, name)
            return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
        })
        const reading = ["app", "lib", "components"].flatMap(files).filter(path => /\b(taskLocationSigns?|locationSigns)\b\s*[.:]|"TaskLocationSign"/.test(stripComments(readFileSync(path, "utf8"))))
        expect(reading).toEqual(["lib/services/task-location-sign.service.ts", "lib/services/task-location-watch.service.ts"])
        // Kept off the browsers' live updates too: no trigger of theirs is on the table.
        for (const m of readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml")) {
            expect(readFileSync(`prisma/migrations/${m}/migration.sql`, "utf8"), m).not.toMatch(/TRIGGER[^;]*ON "TaskLocationSign"/)
        }
    })

    it("taken out of the body even when they aren't what the app sends", () => {
        const body: Record<string, unknown> = { note: "x", appSigns: { mocked: true } }
        expect(takeAppSigns(body)).toBeNull()
        expect(body).toEqual({ note: "x" })
        expect(takeAppSigns(null)).toBeNull()
    })
})

describe("its two switches and its table", () => {
    const sql = readFileSync("prisma/migrations/20270427000000_task_location_signs/migration.sql", "utf8")

    it("start with the check on and the signs hidden, and are the system settings' to change", () => {
        expect(sql).toContain('"taskLocationAppCheck" BOOLEAN NOT NULL DEFAULT true')
        expect(sql).toContain('"showTaskLocationSigns" BOOLEAN NOT NULL DEFAULT false')
        expect(readFileSync("lib/services/system-settings.service.ts", "utf8")).toContain("taskLocationAppCheck: true, showTaskLocationSigns: false")
        for (const field of ["taskLocationAppCheck", "showTaskLocationSigns"]) {
            expect(updateSystemSettingsSchema.safeParse({ [field]: false }).success).toBe(true)
            expect(updateSystemSettingsSchema.safeParse({ [field]: "off" }).success).toBe(false)
            expect(readFileSync("app/api/system-settings/route.ts", "utf8")).toContain(`changes.${field} = `)
        }
    })

    it("only add to the database, closed to the public API", () => {
        expect(sql).toContain('ALTER TABLE "TaskLocationSign" ENABLE ROW LEVEL SECURITY;')
        const statements = sql.replace(/--.*$/gm, "").split(";").map(s => s.trim()).filter(Boolean)
        for (const line of statements) expect(line, line).toMatch(/^(CREATE (TABLE|UNIQUE INDEX|INDEX) |ALTER TABLE "TaskLocationSign" (ADD CONSTRAINT|ENABLE)|ALTER TABLE "SystemSettings" ADD COLUMN)/)
    })
})

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "@/lib/permissions/test-actors"
import { readClientSent, type ClientSent } from "@/lib/tax-server/received"

/**
 * What the office's tax server sends (TAX_SERVER_BUILD_PLAN.md, Tasks 6 and
 * 7), against a real Postgres and through its own routes: a client's claims,
 * the run's end, refused passwords, silence, and clients not matched.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const mail = vi.hoisted(() => ({ sent: [] as { to: { address: string } }[] }))
vi.mock("@/lib/email", async original => ({ ...await original<object>(), sendOfficeEmail: vi.fn(async (message: any) => { mail.sent.push(message); return "SENT" }) }))

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now()), ('c2', 'Two', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'), ('a2', 'a2@x', 'p', 'Basma', 'One', 'ADMIN', 2026, 'a2', 'c1'), ('e1', 'e1@x', 'p', 'Essam', 'One', 'EMPLOYEE', 2026, 'e1', 'c1'), ('b1', 'b1@x', 'p', 'Badr', 'Two', 'ADMIN', 2026, 'b1', 'c2');
`
const CLAIM = {
    claimNumber: "0012", item: "Income tax", taxType: null, registrationType: null, originalAmount: 100, paidAmount: 0, remainingAmount: 100,
    currency: null, status: null, periodStart: null, periodEnd: null, dueDate: "2027-01-31",
}
const admin = withGrants({ id: "a1", role: "ADMIN", companyId: "c1", name: "Amal One" }) as any
const employee = withGrants({ id: "e1", role: "EMPLOYEE", companyId: "c1", name: "Essam One" }) as any
const DAY = 86_400_000
const dayOf = (at: Date) => at.toISOString().slice(0, 10)

describe.skipIf(!ADMIN_URL)("what the tax server sends, in Postgres", () => {
    const dbName = `tax_receive_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let S: typeof import("@/lib/services/tax-server.service").TaxServerService
    let alerts: typeof import("@/lib/services/tax-server-alerts").TaxServerAlerts
    let receive: typeof import("@/lib/services/tax-server-receive.service")
    let runs: typeof import("@/lib/services/tax-server-run.service")
    let settings: typeof import("@/lib/services/client-message-template.service")
    let clients: typeof import("@/lib/services/client.service").ClientService
    let tax: typeof import("@/lib/services/tax-claim.service")
    let token = ""
    let serverId = ""

    const post = async (path: "clients" | "runs", body: unknown, as = token) => {
        const { POST } = path === "clients" ? await import("@/app/api/tax-server/clients/route") : await import("@/app/api/tax-server/runs/route")
        const res = await (POST as any)(new Request(`http://localhost/api/tax-server/${path}`, { method: "POST", headers: { authorization: `Bearer ${as}`, "content-type": "application/json" }, body: JSON.stringify(body) }))
        return { status: res.status as number, body: await res.json() }
    }
    const today = () => dayOf(new Date())
    const one = (over: Record<string, unknown> = {}, claims: unknown = { ok: true, items: [CLAIM] }) => ({ runId: "r1", taxNumber: "100200300", name: "Delta on the portal", readOn: today(), sections: { claims }, ...over })
    const claims = async (id = "k1") => (await db.query(`SELECT "claimNumber" FROM "TaxClaim" WHERE "clientId" = $1 ORDER BY 1`, [id])).rows.map(r => r.claimNumber)
    const count = async (sql: string) => Number((await db.query(sql)).rows[0].count)
    const entries = () => count(`SELECT count(*) FROM "AuditLog" WHERE action = 'UPDATE_TAX_POSITION'`)
    const told = async (type: string) => (await db.query(`SELECT "userId", "superAdminId" FROM "Notification" WHERE type = $1 AND NOT read ORDER BY 1, 2`, [type])).rows.map(r => r.userId ?? r.superAdminId)

    beforeAll(async () => {
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`CREATE DATABASE ${dbName}`)
        await a.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const m of MIGRATIONS) {
            await db.query(readFileSync(`prisma/migrations/${m}/migration.sql`, "utf8"))
            if (m === "20260920000000_team_leader") await db.query(PEOPLE)
        }
        await db.query(`INSERT INTO "Package"(id, name, "hasCompanyManagement", "hasClientPortal", "updatedAt") VALUES ('portal', 'Portal', true, true, now());
            UPDATE "Company" SET "packageId" = 'portal';
            INSERT INTO "SuperAdmin"(id, email, password, "firstName", "lastName", username, "updatedAt") VALUES ('s1', 's1@x.co', 'p', 'Sam', 'One', 's1', now());`)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        prisma = (await import("@/lib/prisma")).prisma
        S = (await import("@/lib/services/tax-server.service")).TaxServerService
        alerts = (await import("@/lib/services/tax-server-alerts")).TaxServerAlerts
        receive = await import("@/lib/services/tax-server-receive.service")
        runs = await import("@/lib/services/tax-server-run.service")
        settings = await import("@/lib/services/client-message-template.service")
        clients = (await import("@/lib/services/client.service")).ClientService
        tax = await import("@/lib/services/tax-claim.service")
    }, 180_000)

    beforeEach(async () => {
        mail.sent.length = 0
        await db.query(`DELETE FROM "Client"; DELETE FROM "TaxServerClient"; DELETE FROM "TaxServer"; DELETE FROM "Notification"; DELETE FROM "RateLimit"; DELETE FROM "AuditLog";
            UPDATE "Company" SET "taxClaimsSource" = 'OFFICE_SERVER', "taxServerSetupByCompany" = false, "taxUpdateEmails" = false, "isBanned" = false;
            INSERT INTO "Client"(id, "companyId", name, "ownerName", "mobileNumber", "locationName", "taxNumber", "taxNumberKey", "archivedAt", "updatedAt") VALUES
             ('k1', 'c1', 'Delta', 'Omar', '0100', 'Cairo', '00100-200-300', '100200300', NULL, now()),
             ('k2', 'c1', 'Nile', 'Omar', '0100', 'Cairo', NULL, NULL, NULL, now()),
             ('k3', 'c1', 'Closed', 'Omar', '0100', 'Cairo', '777', '777', now(), now()),
             ('k9', 'c2', 'Delta too', 'Omar', '0100', 'Cairo', '100200300', '100200300', NULL, now());`)
        const { code, server } = await S.create("c1", "Office", "s1")
        serverId = server.id
        token = (await S.enrol(code, {}) as { token: string }).token
    })

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    describe("a client", () => {
        it("is found by its number whatever its zeros, in the server's own company alone", async () => {
            expect(await post("clients", one({ companyId: "c2" }))).toEqual({ status: 200, body: { success: true, data: { matched: true, sections: { claims: "saved" } } } })
            expect(await claims()).toEqual(["0012"])
            expect(await claims("k9")).toEqual([])
            const now = await tax.taxPositionOf(admin, "k1", { page: 1, limit: 5, skip: 0 })
            expect(now.position).toMatchObject({ asOf: today(), uploadedBy: null })
            expect(now.position!.sentAt).toBeTruthy()
        })

        it("keeps nothing but its number where no client has it, and leaves an archived one alone", async () => {
            expect((await post("clients", one({ taxNumber: "999" }))).body.data).toEqual({ matched: false, sections: { claims: "kept" } })
            expect((await post("clients", one({ taxNumber: "0777" }))).body.data).toEqual({ matched: true, sections: { claims: "kept" } })
            expect(await count(`SELECT count(*) FROM "TaxClaim"`)).toBe(0)
            expect(await count(`SELECT count(*) FROM "ClientTaxPosition"`)).toBe(0)
            expect((await db.query(`SELECT "taxNumberKey" FROM "TaxServerClient" ORDER BY 1`)).rows.map(r => r.taxNumberKey)).toEqual(["777", "999"])
        })

        it("keeps yesterday's claims where today's weren't read whole, and says why", async () => {
            const yesterday = dayOf(new Date(Date.now() - DAY))
            await post("clients", one({ readOn: yesterday }))
            expect((await post("clients", one({ runId: "r2" }, { ok: false, error: "NO_ANSWER" }))).body.data.sections).toEqual({ claims: "kept" })
            expect((await post("clients", one({ runId: "r2" }, { ok: true, items: [{ ...CLAIM, claimNumber: "0044", remainingAmount: 90 }] }))).body.data.sections).toEqual({ claims: "refused" })
            expect(await claims()).toEqual(["0012"])
            await post("runs", { runId: "r2", failed: [] })
            expect(await runs.runState("c1")).toMatchObject({ updated: 0, unfinished: [{ id: "k1", asOf: yesterday, problems: [{ section: "CLAIMS", code: "CLAIM_AMOUNTS", claim: "0044" }] }] })
        })

        it("keeps what was wrong with a section that isn't in the next request, until it's sent again", async () => {
            const problems = async () => (await db.query(`SELECT problems FROM "TaxServerClient" WHERE "taxNumberKey" = '100200300'`)).rows[0].problems.map((p: { section: string }) => p.section)
            await post("clients", one({}, { ok: true, items: [{ ...CLAIM, paidAmount: null, remainingAmount: null, originalAmount: null }] }))
            expect(await problems()).toEqual(["CLAIMS"])
            const bell = { sections: { bell: { ok: true, items: [] } } }
            await post("clients", one({ runId: "r2", ...bell }))
            expect(await problems()).toEqual(["CLAIMS"])
            await post("clients", one({ runId: "r3" }))
            expect(await problems()).toEqual([])
            // What stopped the client whole is over once anything of it arrives.
            await post("runs", { runId: "r4", failed: [{ taxNumber: "100200300", name: "Delta", error: "NO_ANSWER" }] })
            expect(await problems()).toEqual(["ALL"])
            await post("clients", one({ runId: "r5", ...bell }))
            expect(await problems()).toEqual([])
        })

        it("clears the claims when the portal shows none, and never goes back a day", async () => {
            await post("clients", one())
            expect((await post("clients", one({ readOn: dayOf(new Date(Date.now() - DAY)) }, { ok: true, items: [] }))).body.data.sections).toEqual({ claims: "kept" })
            expect(await claims()).toEqual(["0012"])
            expect((await post("clients", one({ runId: "r2" }, { ok: true, items: [] }))).body.data.sections).toEqual({ claims: "saved" })
            expect(await claims()).toEqual([])
        })

        it("is refused from a day that hasn't come, unreadable, and with the bookmark chosen", async () => {
            expect(await post("clients", one({ readOn: dayOf(new Date(Date.now() + 2 * DAY)) }))).toMatchObject({ status: 400, body: { code: "TAX_DAY_AHEAD" } })
            expect(await post("clients", { runId: "r1" })).toMatchObject({ status: 400, body: { code: "INVALID_BODY" } })
            await settings.setTaxClaimsSource({ id: "s1", role: "SUPER_ADMIN" } as any, "c1", "BOOKMARK")
            expect(await post("clients", one())).toMatchObject({ status: 409, body: { code: "TAX_FROM_BOOKMARK" } })
            expect(await post("runs", { runId: "r1", failed: [] })).toMatchObject({ status: 409, body: { code: "TAX_FROM_BOOKMARK" } })
            expect(await count(`SELECT count(*) FROM "TaxServerClient"`)).toBe(0)
            expect(await claims()).toEqual([])
        })

        it("tells its people when something changed, never the first time, and once a day at most", async () => {
            await db.query(`INSERT INTO "ClientAccount"(id, "clientId", "companyId", email, name, password, "activatedAt", "updatedAt") VALUES ('p1', 'k1', 'c1', 'p1@x.co', 'Pia', 'p', now(), now());
                UPDATE "Company" SET "taxUpdateEmails" = true;`)
            await post("clients", one())
            expect(mail.sent).toHaveLength(0)
            await post("clients", one({ runId: "r2" }))
            expect(mail.sent).toHaveLength(0)
            await post("clients", one({ runId: "r3" }, { ok: true, items: [CLAIM, { ...CLAIM, claimNumber: "0013" }] }))
            expect(mail.sent.map(m => m.to.address)).toEqual(["p1@x.co"])
            await post("clients", one({ runId: "r4" }, { ok: true, items: [CLAIM] }))
            expect(mail.sent).toHaveLength(1)
        })

        it("changes nothing when the same request comes again, and logs only what changed", async () => {
            await post("clients", one())
            const before = (await db.query(`SELECT * FROM "ClientTaxPosition"`)).rows
            expect((await post("clients", one())).body.data.sections).toEqual({ claims: "saved" })
            expect((await db.query(`SELECT * FROM "ClientTaxPosition"`)).rows).toEqual(before)
            await post("clients", one({ runId: "r2" }))
            expect(await entries()).toBe(1)
            await post("clients", one({ runId: "r3" }, { ok: true, items: [] }))
            expect(await entries()).toBe(2)
        })
    })

    describe("a run's end", () => {
        it("counts who was updated, who wasn't finished, and who isn't matched", async () => {
            await post("clients", one())
            await post("clients", one({ taxNumber: "999", name: "Stranger" }))
            await db.query(`UPDATE "Client" SET "taxNumber" = '555', "taxNumberKey" = '555' WHERE id = 'k2'`)
            const end = await post("runs", { runId: "r1", failed: [{ taxNumber: "555", name: "Nile", error: "NO_ANSWER" }] })
            expect(end.body.data).toEqual({ unfinished: 1, notMatched: 1 })
            expect((await S.current("c1"))!).toMatchObject({ health: "PROBLEMS", run: { updated: 1, unfinished: 1, notMatched: 1 } })
            // Archived since: no longer counted.
            await db.query(`UPDATE "Client" SET "archivedAt" = now() WHERE id = 'k2'`)
            expect((await S.current("c1"))!.run).toEqual({ updated: 1, unfinished: 0, notMatched: 1 })
        })

        it("tells of a number no client has once, in one notice for all of them", async () => {
            await post("clients", one({ taxNumber: "998" }))
            await post("clients", one({ taxNumber: "999" }))
            await post("runs", { runId: "r1", failed: [] })
            expect(await told("TAX_NOT_MATCHED")).toEqual(["a1", "a2"])
            await post("clients", one({ runId: "r2", taxNumber: "999" }))
            await post("runs", { runId: "r2", failed: [] })
            expect(await count(`SELECT count(*) FROM "Notification" WHERE type = 'TAX_NOT_MATCHED'`)).toBe(2)
            expect((await runs.notMatched("c1")).map(s => s.taxNumber)).toEqual(["998", "999"])
            expect(await runs.notMatched("c1", new Date(Date.now() + 31 * DAY))).toEqual([])
        })

        it("drops what an earlier run said of a client the office took off the server", async () => {
            await post("clients", one({}, { ok: false, error: "PASSWORD_REFUSED" }))
            await post("runs", { runId: "r1", failed: [] })
            expect(await told("TAX_PASSWORD")).toEqual(["a1", "a2", "s1"])
            await post("runs", { runId: "r2", failed: [] })
            expect(await told("TAX_PASSWORD")).toEqual([])
            expect((await runs.runState("c1"))!.unfinished).toEqual([])
        })
    })

    describe("a refused password", () => {
        const refuse = (runId: string) => post("runs", { runId, failed: [{ taxNumber: "100200300", name: "Delta", error: "PASSWORD_REFUSED" }] })
        const since = async () => (await tax.taxPositionOf(admin, "k1", { page: 1, limit: 5, skip: 0 })).passwordRefusedAt

        it("stands through a run whose failures come in several requests, the run ending with the last", async () => {
            await db.query(`UPDATE "Client" SET "taxNumber" = '555', "taxNumberKey" = '555' WHERE id = 'k2'`)
            const first = { taxNumber: "100200300", name: "Delta", error: "PASSWORD_REFUSED" }, second = { taxNumber: "555", name: "Nile", error: "PASSWORD_REFUSED" }
            await post("runs", { runId: "r1", failed: [first, second] })
            const ids = async () => (await db.query(`SELECT id FROM "Notification" WHERE type = 'TAX_PASSWORD' AND NOT read ORDER BY 1`)).rows.map(r => r.id)
            const was = await ids()
            expect(was).toHaveLength(6)
            expect((await post("runs", { runId: "r2", failed: [second], more: true })).status).toBe(200)
            expect(await ids()).toEqual(was)
            expect((await db.query(`SELECT "lastRunId" FROM "TaxServer"`)).rows).toEqual([{ lastRunId: "r1" }])
            expect((await post("runs", { runId: "r2", failed: [first] })).body.data).toEqual({ unfinished: 2, notMatched: 0 })
            expect(await ids()).toEqual(was)
            expect((await db.query(`SELECT "lastRunId", "lastRunFailed" FROM "TaxServer"`)).rows).toEqual([{ lastRunId: "r2", lastRunFailed: 2 }])
        })

        it("is told once, to the accountant and whoever sets the server up, until the portal takes it", async () => {
            await db.query(`UPDATE "Company" SET "taxServerSetupByCompany" = true; UPDATE "Client" SET "responsibleAccountantId" = 'e1' WHERE id = 'k1'`)
            await refuse("r1")
            expect(await told("TAX_PASSWORD")).toEqual(["a1", "a2", "e1"])
            const first = await since()
            expect(first).toBeTruthy()
            await refuse("r2")
            expect(await told("TAX_PASSWORD")).toEqual(["a1", "a2", "e1"])
            expect(await since()).toBe(first)
            // No answer says nothing of the password.
            await post("clients", one({ runId: "r3" }, { ok: false, error: "NO_ANSWER" }))
            expect(await since()).toBe(first)
            // Taken, though the claims didn't come.
            await post("clients", one({ runId: "r4" }, { ok: false, error: "SUBSCRIPTION" }))
            expect(await since()).toBeNull()
            expect(await told("TAX_PASSWORD")).toEqual([])
        })

        it("is told to the Super Admin where the company doesn't set its server up, saying which company", async () => {
            await db.query(`UPDATE "Client" SET "responsibleAccountantId" = 'e1' WHERE id = 'k1'`)
            await refuse("r1")
            expect(await told("TAX_PASSWORD")).toEqual(["e1", "s1"])
            const keys = (await db.query(`SELECT "messageKey" FROM "Notification" WHERE type = 'TAX_PASSWORD' ORDER BY "userId" NULLS LAST`)).rows.map(r => r.messageKey)
            expect(keys).toEqual(["notice_tax_password_refused", "notice_tax_password_in_company"])
            await post("clients", one({ runId: "r2" }))
            expect(await told("TAX_PASSWORD")).toEqual([])
        })

        it("isn't told of a client archived while the run's end is being saved", async () => {
            await db.query(`BEGIN; UPDATE "Client" SET "archivedAt" = now() WHERE id = 'k1'`)
            const end = refuse("r1")
            await new Promise(resolve => setTimeout(resolve, 1_000))
            await db.query("COMMIT")
            expect((await end).status).toBe(200)
            expect(await told("TAX_PASSWORD")).toEqual([])
        })

        it("is over when the client is archived, its number changes, the bookmark is chosen, or the server is revoked", async () => {
            const over: [string, () => Promise<unknown>][] = [
                ["number", () => clients.update({ id: "k1", taxNumber: "100200301" } as any, { user: admin } as any)],
                ["bookmark", () => settings.setTaxClaimsSource({ id: "s1", role: "SUPER_ADMIN" } as any, "c1", "BOOKMARK")],
                ["archived", () => clients.delete("k1", { user: admin }, { archive: true })],
                ["revoked", () => S.revoke(serverId, "s1")],
            ]
            for (const [why, end] of over) {
                await db.query(`UPDATE "Company" SET "taxClaimsSource" = 'OFFICE_SERVER'; UPDATE "Client" SET "taxNumberKey" = '100200300', "archivedAt" = NULL WHERE id = 'k1'`)
                await refuse(`r-${why}`)
                expect(await told("TAX_PASSWORD"), why).toEqual(["a1", "a2", "s1"])
                await end()
                expect(await told("TAX_PASSWORD"), why).toEqual([])
                expect(await since(), why).toBeNull()
            }
        })
    })

    describe("a server revoked while its request is being saved", () => {
        // Past the token's check, so its request is on its way when it's revoked.
        const server = () => ({ id: serverId, companyId: "c1", timeZone: "Africa/Cairo" })
        const sent = (body: unknown) => readClientSent(body) as ClientSent

        it("keeps nothing of it, and raises nothing that no one could clear", async () => {
            await S.revoke(serverId, "s1")
            await expect(receive.receiveClient(server(), sent(one({}, { ok: false, error: "PASSWORD_REFUSED" })), new Date(), "http://localhost")).rejects.toThrow("TAX_SERVER_REVOKED")
            await expect(receive.receiveClient(server(), sent(one()), new Date(), "http://localhost")).rejects.toThrow("TAX_SERVER_REVOKED")
            await expect(receive.finishRun(server(), { runId: "r1", failed: [{ taxNumber: "100200300", key: "100200300", name: "Delta", error: "PASSWORD_REFUSED" }] }, new Date())).rejects.toThrow("TAX_SERVER_REVOKED")
            expect(await claims()).toEqual([])
            expect(await told("TAX_PASSWORD")).toEqual([])
        })
    })

    describe("a server not heard from", () => {
        const silent = (days = 4) => db.query(`UPDATE "TaxServer" SET "lastHeardAt" = now() - make_interval(days => $1)`, [days])

        it("is told once by two checks at once, to the Super Admin, until it calls", async () => {
            await silent(2)
            await alerts.check()
            expect(await told("TAX_SERVER")).toEqual([])
            await silent()
            await Promise.all([alerts.check(), alerts.check()])
            await alerts.check()
            expect(await told("TAX_SERVER")).toEqual(["s1"])
            await post("clients", one())
            expect(await told("TAX_SERVER")).toEqual([])
        })

        it("is over when it calls as the check is telling of it, and when it's paired again", async () => {
            await silent()
            await alerts.check()
            // The check's last step again, still being saved as the server calls.
            await db.query(`UPDATE "TaxServer" SET "alertedAt" = NULL`)
            await db.query(`BEGIN; UPDATE "TaxServer" SET "alertedAt" = now()`)
            const call = post("clients", one())
            await new Promise(resolve => setTimeout(resolve, 1_000))
            await db.query("COMMIT")
            expect((await call).status).toBe(200)
            expect(await told("TAX_SERVER")).toEqual([])

            await silent()
            await alerts.check()
            expect(await told("TAX_SERVER")).toEqual(["s1"])
            await S.enrol((await S.reissueCode(serverId, "s1")).code, {})
            expect(await told("TAX_SERVER")).toEqual([])
        })

        it("isn't told of where the bookmark is chosen, or it's named to someone else to set up, as the check runs", async () => {
            const during = async (change: string) => {
                await silent()
                await db.query(`BEGIN; UPDATE "Company" SET ${change} WHERE id = 'c1'`)
                const check = alerts.check()
                await new Promise(resolve => setTimeout(resolve, 1_000))
                await db.query("COMMIT")
                await check
                return told("TAX_SERVER")
            }
            expect(await during(`"taxClaimsSource" = 'BOOKMARK'`)).toEqual([])
            await db.query(`UPDATE "Company" SET "taxClaimsSource" = 'OFFICE_SERVER'`)
            expect(await during(`"taxServerSetupByCompany" = true`)).toEqual(["a1", "a2"])
        })

        it("is told to the company's own people where they set it up", async () => {
            await db.query(`UPDATE "Company" SET "taxServerSetupByCompany" = true`)
            await silent()
            await alerts.check()
            expect(await told("TAX_SERVER")).toEqual(["a1", "a2"])
            await S.revoke(serverId, "s1")
            expect(await told("TAX_SERVER")).toEqual([])
        })

        it("isn't told of with the bookmark chosen, and is over when it's chosen", async () => {
            await silent()
            await alerts.check()
            await settings.setTaxClaimsSource({ id: "s1", role: "SUPER_ADMIN" } as any, "c1", "BOOKMARK")
            expect(await told("TAX_SERVER")).toEqual([])
            await alerts.check()
            expect(await told("TAX_SERVER")).toEqual([])
        })
    })

    describe("what an alert was about is gone", () => {
        const refused = async () => {
            await db.query(`UPDATE "TaxServer" SET "lastHeardAt" = now() - interval '4 days'`)
            await post("runs", { runId: "r1", failed: [{ taxNumber: "100200300", name: "Delta", error: "PASSWORD_REFUSED" }] })
            await db.query(`UPDATE "TaxServer" SET "lastHeardAt" = now() - interval '4 days'`)
            await alerts.check()
            expect([await told("TAX_SERVER"), (await told("TAX_PASSWORD")).includes("s1")]).toEqual([["s1"], true])
        }

        it("clears the Super Admin's alerts of a deleted company at the next daily check", async () => {
            await refused()
            // What a deleted company takes with it, and its Super Admin's notifications don't go with.
            await db.query(`DELETE FROM "TaxServer"; DELETE FROM "Client" WHERE id = 'k1'; DELETE FROM "Notification" WHERE "userId" IS NOT NULL`)
            await alerts.check()
            expect([await told("TAX_SERVER"), await told("TAX_PASSWORD")]).toEqual([[], []])
        })

        it("clears a refused password of a company that is banned, and raises it again once the portal refuses it after", async () => {
            await refused()
            await db.query(`UPDATE "Company" SET "isBanned" = true WHERE id = 'c1'`)
            await alerts.check()
            expect([await told("TAX_SERVER"), await told("TAX_PASSWORD")]).toEqual([[], []])
            await db.query(`UPDATE "Company" SET "isBanned" = false WHERE id = 'c1'`)
            await post("runs", { runId: "r2", failed: [{ taxNumber: "100200300", name: "Delta", error: "PASSWORD_REFUSED" }] })
            expect(await told("TAX_PASSWORD")).toEqual(["a1", "a2", "s1"])
        })
    })

    describe("matching", () => {
        beforeEach(() => post("clients", one({ taxNumber: "0999", name: "Nile on the portal" })))

        it("saves the number on the client, once, and the next run brings its figures", async () => {
            expect((await runs.clientsToMatch("c1")).map(c => c.id)).toEqual(["k2"])
            await receive.matchClient(admin, "c1", { taxNumber: "999", clientId: "k2" })
            await receive.matchClient(admin, "c1", { taxNumber: "999", clientId: "k2" })
            expect((await db.query(`SELECT "taxNumber", "taxNumberKey" FROM "Client" WHERE id = 'k2'`)).rows).toEqual([{ taxNumber: "0999", taxNumberKey: "999" }])
            expect(await count(`SELECT count(*) FROM "AuditLog" WHERE action = 'UPDATE_VENDOR'`)).toBe(1)
            expect(await runs.notMatched("c1")).toEqual([])
            await post("clients", one({ runId: "r2", taxNumber: "999" }))
            expect(await claims("k2")).toEqual(["0012"])
        })

        it("is refused without the permission, for a client archived, with another number, or another company's, and a number never sent", async () => {
            const match = (as: any, clientId: string, taxNumber = "999") => receive.matchClient(as, "c1", { taxNumber, clientId })
            await expect(match(employee, "k2")).rejects.toThrow("TAX_MANAGE_REQUIRED")
            await expect(match(admin, "k3")).rejects.toThrow("CLIENT_ARCHIVED")
            await expect(match(admin, "k1")).rejects.toThrow("CLIENT_HAS_TAX_NUMBER")
            await expect(match(admin, "k9")).rejects.toThrow("CLIENT_NOT_FOUND")
            await expect(match(admin, "k2", "123")).rejects.toThrow("TAX_NUMBER_NOT_SENT")
        })
    })
})

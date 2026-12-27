import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { newTaxServerToken } from "./tax-server/credentials"

/**
 * The office's tax server against a real Postgres (TAX_SERVER_BUILD_PLAN.md,
 * Task 2): one in a company, a code that works once, and a token that stops
 * when it should.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))

describe.skipIf(!ADMIN_URL)("the office's tax server, in Postgres", () => {
    const dbName = `tax_server_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let S: typeof import("@/lib/services/tax-server.service").TaxServerService
    const post = async (path: "enrol" | "agent", init: RequestInit) => {
        const { POST } = path === "enrol" ? await import("@/app/api/tax-server/enrol/route") : await import("@/app/api/agent/heartbeat/route")
        const res = await (POST as any)(new Request(`http://localhost/api/${path}`, { method: "POST", ...init }))
        return { status: res.status as number, body: await res.json() }
    }
    const pair = async (code: string, hostname = "OFFICE-SRV") => {
        const paired = await S.enrol(code, { hostname, version: "1.0.0" })
        if ("refused" in paired) throw new Error(paired.refused)
        return paired.token
    }

    beforeAll(async () => {
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`CREATE DATABASE ${dbName}`)
        await a.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const m of MIGRATIONS) await db.query(readFileSync(`prisma/migrations/${m}/migration.sql`, "utf8"))
        await db.query(`INSERT INTO "Package"(id, name, "hasCompanyManagement", "hasClientPortal", "updatedAt") VALUES ('portal', 'Portal', true, true, now()), ('plain', 'Plain', true, false, now());
            INSERT INTO "Company"(id, name, "packageId", "updatedAt") VALUES ('c1', 'One', 'portal', now()), ('c2', 'Two', 'portal', now());
            INSERT INTO "SuperAdmin"(id, email, password, "firstName", "lastName", username, "updatedAt") VALUES ('s1', 's1@x.co', 'p', 'Sam', 'One', 's1', now());`)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        prisma = (await import("@/lib/prisma")).prisma
        S = (await import("@/lib/services/tax-server.service")).TaxServerService
    }, 180_000)

    beforeEach(async () => {
        await db.query(`DELETE FROM "TaxServer"; DELETE FROM "AuditLog"; UPDATE "Company" SET "isBanned" = false, "packageId" = 'portal'`)
    })

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    it("is one in a company, two added at once among them, and another's is its own", async () => {
        const both = await Promise.allSettled([S.create("c1", "Left", "s1"), S.create("c1", "Right", "s1")])
        expect(both.filter(r => r.status === "fulfilled")).toHaveLength(1)
        expect((both.find(r => r.status === "rejected") as PromiseRejectedResult).reason.message).toBe("TAX_SERVER_EXISTS")
        await expect(S.create("c1", "Third", "s1")).rejects.toThrow("TAX_SERVER_EXISTS")
        await expect(S.create("c2", "  ", "s1")).rejects.toThrow("TAX_SERVER_NAME_REQUIRED")
        expect((await S.create("c2", " Head office ", "s1")).server).toMatchObject({ name: "Head office", health: "WAITING", lastSentAt: null })
    })

    it("keeps only what its code and token hash to", async () => {
        const { code } = await S.create("c1", "Office", "s1")
        const token = await pair(code)
        const { rows } = await db.query(`SELECT t::text AS row FROM "TaxServer" t`)
        for (const secret of [code, code.replace(/\W/g, ""), token]) expect(rows[0].row).not.toContain(secret)
        const { rows: log } = await db.query(`SELECT a::text AS row FROM "AuditLog" a`)
        expect(log).toHaveLength(2)
        for (const { row } of log) for (const secret of [code, code.replace(/\W/g, ""), token]) expect(row).not.toContain(secret)
    })

    it("is paired by a code that works once, even for two at once", async () => {
        const { code } = await S.create("c1", "Office", "s1")
        const both = await Promise.allSettled([S.enrol(code, {}), S.enrol(code, {})])
        expect(both.filter(r => r.status === "fulfilled")).toHaveLength(1)
        await expect(S.enrol(code, {})).rejects.toThrow("ENROLMENT_CODE_INVALID")
        expect(await S.current("c1")).toMatchObject({ status: "ACTIVE", health: "CONNECTED", codeExpiresAt: null, lastSentAt: null })
    })

    it("isn't paired by a code that has run out, and is by the next", async () => {
        const { server, code } = await S.create("c1", "Office", "s1")
        await db.query(`UPDATE "TaxServer" SET "codeExpiresAt" = now() AT TIME ZONE 'UTC' - interval '1 second'`)
        await expect(S.enrol(code, {})).rejects.toThrow("ENROLMENT_CODE_INVALID")
        const next = await S.reissueCode(server.id, "s1")
        expect(await S.authenticate(await pair(next.code))).toMatchObject({ id: server.id, companyId: "c1", timeZone: "Africa/Cairo" })
    })

    it("moves to another computer when the new code is used there, and not before", async () => {
        const { server, code } = await S.create("c1", "Office", "s1")
        const old = await pair(code)
        const { code: moving } = await S.reissueCode(server.id, "s1")
        expect(await S.authenticate(old)).toMatchObject({ id: server.id })
        const now = await pair(moving, "NEW-PC")
        expect(await S.authenticate(old)).toEqual({ refused: "UNAUTHENTICATED" })
        expect(await S.authenticate(now)).toMatchObject({ id: server.id })
        const shown = await S.current("c1")
        expect(shown).toMatchObject({ hostname: "NEW-PC", version: "1.0.0" })
        expect(shown!.lastSentAt).toEqual(shown!.lastHeardAt)
    })

    it("stops at once when revoked, for good, and leaves room for another", async () => {
        const { server, code } = await S.create("c1", "Office", "s1")
        const token = await pair(code)
        const { code: outstanding } = await S.reissueCode(server.id, "s1")
        await S.revoke(server.id, "s1")
        expect(await S.authenticate(token)).toEqual({ refused: "UNAUTHENTICATED" })
        await expect(S.enrol(outstanding, {})).rejects.toThrow("ENROLMENT_CODE_INVALID")
        await expect(S.reissueCode(server.id, "s1")).rejects.toThrow("TAX_SERVER_REVOKED")
        await expect(S.revoke(server.id, "s1")).rejects.toThrow("TAX_SERVER_REVOKED")
        await expect(S.revoke("none", "s1")).rejects.toThrow("TAX_SERVER_NOT_FOUND")
        expect(await S.current("c1")).toBeNull()
        expect((await S.create("c1", "Again", "s1")).server.name).toBe("Again")
        const { rows } = await db.query(`SELECT action, "superAdminId" FROM "AuditLog" ORDER BY "createdAt"`)
        expect(rows.map(r => r.action)).toEqual(["CREATE_TAX_SERVER", "ENROL_TAX_SERVER", "REISSUE_TAX_SERVER_CODE", "REVOKE_TAX_SERVER", "CREATE_TAX_SERVER"])
        expect(rows.map(r => r.superAdminId)).toEqual(["s1", null, "s1", "s1", "s1"])
    })

    it("sends nothing for a banned company, nor one whose package lost the client portal", async () => {
        const { code } = await S.create("c1", "Office", "s1")
        await db.query(`UPDATE "Company" SET "isBanned" = true WHERE id = 'c1'`)
        // Refused before the code is spent.
        expect(await S.enrol(code, {})).toEqual({ refused: "COMPANY_BANNED" })
        await db.query(`UPDATE "Company" SET "isBanned" = false`)
        const token = await pair(code)
        await db.query(`UPDATE "Company" SET "packageId" = 'plain' WHERE id = 'c1'`)
        expect(await S.authenticate(token)).toEqual({ refused: "CLIENT_PORTAL_NOT_INCLUDED" })
        await db.query(`UPDATE "Company" SET "packageId" = 'portal', "isBanned" = true WHERE id = 'c1'`)
        expect(await S.authenticate(token)).toEqual({ refused: "COMPANY_BANNED" })
    })

    it("answers the program with a token, or a reason it can act on", async () => {
        const { code } = await S.create("c1", "Office", "s1")
        const json = (body: unknown) => ({ body: JSON.stringify(body), headers: { "content-type": "application/json" } })
        expect(await post("enrol", json({}))).toMatchObject({ status: 400, body: { code: "ENROLMENT_CODE_INVALID" } })
        expect(await post("enrol", { body: "[1]" })).toMatchObject({ status: 400, body: { code: "INVALID_BODY" } })
        const ok = await post("enrol", json({ code, hostname: "OFFICE-SRV", version: "1.0.0" }))
        expect(ok).toMatchObject({ status: 201, body: { success: true, data: { name: "Office", company: "One" } } })
        expect(ok.body.data.token).toMatch(/^mkt_/)
        expect(await post("enrol", json({ code }))).toMatchObject({ status: 400, body: { code: "ENROLMENT_CODE_INVALID" } })
        // Its token opens nothing of the fingerprint agent's, and the other way round.
        expect(await post("agent", { ...json({}), headers: { authorization: `Bearer ${ok.body.data.token}` } })).toMatchObject({ status: 401 })
        const { withTaxServerHandler } = await import("@/lib/tax-server/handler")
        const { NextResponse } = await import("next/server")
        const route = withTaxServerHandler(async (_req, server) => NextResponse.json({ companyId: server.companyId }))
        const call = async (token: string) => (await route(new Request("http://localhost/api/tax-server/x", { method: "POST", headers: { authorization: `Bearer ${token}` } })))
        expect(await (await call(ok.body.data.token)).json()).toEqual({ companyId: "c1" })
        for (const wrong of [newTaxServerToken(), "mka_" + ok.body.data.token.slice(4)]) expect((await call(wrong)).status).toBe(401)
    })
})

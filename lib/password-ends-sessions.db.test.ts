import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import bcrypt from "bcryptjs"
import { withGrants } from "@/lib/permissions/test-actors"

/**
 * A new password ends the account's other sessions (lib/password-ends-
 * sessions.test.ts has why), against a real Postgres: what each way of
 * setting one writes. Its sessions end at their next check, as their
 * version is behind the account's; the one a person sets their own from is
 * kept, at the version it moved to.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

vi.mock("@/lib/storage", () => ({ supabase: { storage: { from: () => ({ remove: async () => ({ data: [], error: null }) }) } }, uploadToCloud: async () => { throw new Error("no uploads here") } }))

const ADMIN_PASSWORD = "the-admins-own-password"
// One's own is set with the current one (PR 229).
const CURRENT = "their-own-current-password"
const theirs = bcrypt.hashSync(CURRENT, 4)
const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'Nile Works', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', '${bcrypt.hashSync(ADMIN_PASSWORD, 4)}', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1'),
 ('e2', 'e2@x', 'p', 'Eman', 'One', 'EMPLOYEE', 2026, 'e2', 'c1'),
 ('e3', 'e3@x', '${theirs}', 'Essam', 'One', 'EMPLOYEE', 2026, 'e3', 'c1'),
 ('e4', 'e4@x', 'p', 'Eid', 'One', 'EMPLOYEE', 2026, 'e4', 'c1'),
 ('e5', 'e5@x', '${theirs}', 'Ezz', 'One', 'EMPLOYEE', 2026, 'e5', 'c1'),
 ('e6', 'e6@x', '${theirs}', 'Eslam', 'One', 'EMPLOYEE', 2026, 'e6', 'c1'),
 ('e7', 'e7@x', '${theirs}', 'Eyad', 'One', 'EMPLOYEE', 2026, 'e7', 'c1');
`
const SUPER_ADMIN = `INSERT INTO "SuperAdmin"(id, email, username, password, "firstName", "lastName", "updatedAt") VALUES ('sa1', 'sa1@x', 'sa1', '${theirs}', 'Sara', 'Adel', now());`
const NEW_PASSWORD = "A-new-password-123"

const as = (user: Record<string, unknown>) => ({ user: { ...withGrants(user as any), mfaEnabled: true, stepUpAt: Date.now() } }) as any
const admin = as({ id: "a1", role: "ADMIN", companyId: "c1" })

describe.skipIf(!ADMIN_URL)("a new password, in Postgres", () => {
    const dbName = `password_sessions_test_${Date.now()}`
    let db: Client
    let Users: typeof import("@/lib/services/user.service").UserService
    let prisma: typeof import("@/lib/prisma").prisma
    let isKept: typeof import("@/lib/session-kept").isKept

    const account = async (id: string, table = "User") =>
        (await db.query(`SELECT "sessionVersion", "keptSession", "mustChangePassword" FROM "${table}" WHERE id = $1`, [id])).rows[0]

    beforeAll(async () => {
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`CREATE DATABASE ${dbName}`)
        await a.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        // Before the migrations that give everyone their company's roles.
        for (const m of MIGRATIONS) {
            await db.query(sql(m))
            if (m === "20260920000000_team_leader") await db.query(PEOPLE)
        }
        // As people who have chosen their own password: everyone_sets_own_password asked all of them to.
        await db.query(`UPDATE "User" SET "sessionVersion" = 0, "mustChangePassword" = false`)
        await db.query(SUPER_ADMIN)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        Users = (await import("@/lib/services/user.service")).UserService
        prisma = (await import("@/lib/prisma")).prisma
        isKept = (await import("@/lib/session-kept")).isKept
    }, 180_000)

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    it("an Admin gives as a temporary one ends the person's sessions", async () => {
        await Users.resetPassword("e1", admin.user, ADMIN_PASSWORD)
        expect(await account("e1")).toEqual({ sessionVersion: 1, keptSession: null, mustChangePassword: true })
    })

    it("an Admin sets on somebody's profile ends all of theirs, and keeps none", async () => {
        // With the Admin's own, which somebody else's asks for (PR 231).
        await Users.update({ id: "e2", password: NEW_PASSWORD, confirmPassword: ADMIN_PASSWORD } as any, admin)
        // Temporary, as a password someone else chooses is (LATER_CHANGES_PLAN.md §7.60).
        expect(await account("e2")).toEqual({ sessionVersion: 1, keptSession: null, mustChangePassword: true })
    })

    it("of one's own ends the account's other sessions, and keeps the one it was set from", async () => {
        const e3 = as({ id: "e3", role: "EMPLOYEE", companyId: "c1" })
        await Users.update({ id: "e3", password: NEW_PASSWORD, currentPassword: CURRENT } as any, e3, { sid: "mine", sessionVersion: 0 })
        let row = await account("e3")
        expect(row).toEqual({ sessionVersion: 1, keptSession: "1:mine", mustChangePassword: false })
        expect(isKept(row, { sid: "mine" })).toBe(true)
        expect(isKept(row, { sid: "theirs" })).toBe(false)

        // Again, before its cookie has caught up with the first: still kept.
        await Users.update({ id: "e3", password: `${NEW_PASSWORD}-2`, currentPassword: NEW_PASSWORD } as any, e3, { sid: "mine", sessionVersion: 0 })
        row = await account("e3")
        expect(row.sessionVersion).toBe(2)
        expect(isKept(row, { sid: "mine" })).toBe(true)

        // From a session the account had already ended: it ends with the rest.
        await Users.update({ id: "e3", password: `${NEW_PASSWORD}-3`, currentPassword: `${NEW_PASSWORD}-2` } as any, e3, { sid: "theirs", sessionVersion: 0 })
        row = await account("e3")
        expect(row.sessionVersion).toBe(3)
        expect(isKept(row, { sid: "theirs" })).toBe(false)
        expect(isKept(row, { sid: "mine" })).toBe(false)
    })

    // Each worked out the session to keep from the version it read before
    // writing, so two saves of one's own at once both named the version
    // after the first: the account went on to the one after that, and kept
    // no session (Codex on PR 228).
    it("of one's own, saved twice at once from the same browser, keeps it", async () => {
        const e5 = as({ id: "e5", role: "EMPLOYEE", companyId: "c1" })
        await Promise.all([
            Users.update({ id: "e5", password: `${NEW_PASSWORD}-a`, currentPassword: CURRENT } as any, e5, { sid: "mine", sessionVersion: 0 }),
            Users.update({ id: "e5", password: `${NEW_PASSWORD}-b`, currentPassword: CURRENT } as any, e5, { sid: "mine", sessionVersion: 0 }),
        ])
        const row = await account("e5")
        expect(row.sessionVersion).toBe(2)
        expect(isKept(row, { sid: "mine" })).toBe(true)
    })

    it("of one's own, set from two browsers at once, keeps neither: the first one's ends the other", async () => {
        const e6 = as({ id: "e6", role: "EMPLOYEE", companyId: "c1" })
        await Promise.all([
            Users.update({ id: "e6", password: `${NEW_PASSWORD}-a`, currentPassword: CURRENT } as any, e6, { sid: "one", sessionVersion: 0 }),
            Users.update({ id: "e6", password: `${NEW_PASSWORD}-b`, currentPassword: CURRENT } as any, e6, { sid: "two", sessionVersion: 0 }),
        ])
        const row = await account("e6")
        expect(row.sessionVersion).toBe(2)
        expect(isKept(row, { sid: "one" })).toBe(false)
        expect(isKept(row, { sid: "two" })).toBe(false)
    })

    it("of a Super Admin's own does the same", async () => {
        await Users.update({ id: "sa1", password: NEW_PASSWORD, currentPassword: CURRENT } as any, as({ id: "sa1", role: "SUPER_ADMIN", companyId: null }), { sid: "mine", sessionVersion: 0 })
        expect(await account("sa1", "SuperAdmin")).toEqual({ sessionVersion: 1, keptSession: "1:mine", mustChangePassword: false })
    })

    it("isn't in a save without one, which ends nothing", async () => {
        await Users.update({ id: "e4", gender: "FEMALE" } as any, admin)
        expect(await account("e4")).toEqual({ sessionVersion: 0, keptSession: null, mustChangePassword: false })
    })

    // They stayed trusted for the rest of their 30 days, so a browser someone
    // else had still skipped the code with a new password (PR 580).
    describe("leaves no browser trusted for two-factor", () => {
        type Column = "userId" | "superAdminId"
        const trust = async (id: string, column: Column = "userId") => {
            await db.query(`DELETE FROM "TrustedDevice"`)
            for (const owner of [[column, id], ["userId", "a1"]])
                await db.query(`INSERT INTO "TrustedDevice"(id, "${owner[0]}", "tokenHash", "expiresAt") VALUES (gen_random_uuid(), $1, gen_random_uuid(), now() + interval '30 days')`, [owner[1]])
        }
        /** Whose browsers are still trusted: only the other person's, once theirs aren't. */
        const trusted = async () => (await db.query(`SELECT coalesce("userId", "superAdminId") AS id FROM "TrustedDevice" WHERE "revokedAt" IS NULL ORDER BY 1`)).rows.map(r => r.id)
        const own = (id: string) => as({ id, role: "EMPLOYEE", companyId: "c1" })

        it("when they change their own", async () => {
            await trust("e7")
            await Users.update({ id: "e7", gender: "FEMALE" } as any, admin)
            expect(await trusted()).toEqual(["a1", "e7"])
            await Users.update({ id: "e7", password: NEW_PASSWORD, currentPassword: CURRENT } as any, own("e7"), { sid: "mine", sessionVersion: 0 })
            expect(await trusted()).toEqual(["a1"])
            // And without a session to keep, which is written another way.
            await trust("e7")
            await Users.update({ id: "e7", password: `${NEW_PASSWORD}-2`, currentPassword: NEW_PASSWORD } as any, own("e7"))
            expect(await trusted()).toEqual(["a1"])
            const { rows } = await db.query(`SELECT details FROM "AuditLog" WHERE "entityId" = 'e7'`)
            for (const { details } of rows) expect(details).not.toHaveProperty("trustedDevices")
        })

        it("when an Admin sets it, or gives a temporary one", async () => {
            await trust("e7")
            await Users.update({ id: "e7", password: NEW_PASSWORD, confirmPassword: ADMIN_PASSWORD } as any, admin)
            expect(await trusted()).toEqual(["a1"])
            await trust("e7")
            await Users.resetPassword("e7", admin.user, ADMIN_PASSWORD)
            expect(await trusted()).toEqual(["a1"])
        })

        it("when they reset a forgotten one, a person or a Super Admin", async () => {
            const { POST } = await import("@/app/api/auth/forgot-password/confirm/route")
            const { createHash } = await import("node:crypto")
            for (const [id, column] of [["e7", "userId"], ["sa1", "superAdminId"]] as [string, Column][]) {
                await trust(id, column)
                await db.query(`INSERT INTO "VerificationCode"(id, email, purpose, "codeHash", "expiresAt") VALUES (gen_random_uuid(), $1, 'PASSWORD_RESET', $2, now() + interval '10 minutes')`, [`${id}@x.co`, createHash("sha256").update("123456").digest("hex")])
                await db.query(`UPDATE "${column === "userId" ? "User" : "SuperAdmin"}" SET email = $2 WHERE id = $1`, [id, `${id}@x.co`])
                const res = await POST(new Request("http://localhost/api/auth/forgot-password/confirm", {
                    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `${id}@x.co`, code: "123456", newPassword: "Forgotten-one-9" }),
                }) as any)
                expect(res.status, id).toBe(200)
                expect(await trusted(), id).toEqual(["a1"])
            }
        })

        it("when a Super Admin changes their own, and when two-factor is turned off", async () => {
            const { MfaService } = await import("@/lib/services/mfa.service")
            await trust("sa1", "superAdminId")
            await Users.update({ id: "sa1", password: NEW_PASSWORD, currentPassword: "Forgotten-one-9" } as any, as({ id: "sa1", role: "SUPER_ADMIN", companyId: null }))
            expect(await trusted()).toEqual(["a1"])
            await trust("sa1", "superAdminId")
            await expect(MfaService.disable({ superAdminId: "sa1" }, "not-theirs")).rejects.toThrow("INVALID_PASSWORD")
            expect(await trusted()).toEqual(["a1", "sa1"])
            await MfaService.disable({ superAdminId: "sa1" }, NEW_PASSWORD)
            expect(await trusted()).toEqual(["a1"])
            await trust("e7")
            await MfaService.disable({ userId: "e7" }, "Forgotten-one-9")
            expect(await trusted()).toEqual(["a1"])
        })
    })

    // Any session could trust its browser, with no code and at any time (PR 581).
    it("only a sign-in that took a code just now can trust its browser", async () => {
        const { TrustedDeviceService } = await import("@/lib/services/trusted-device.service")
        await db.query(`DELETE FROM "TrustedDevice"`)
        for (const [id, table] of [["e7", "User"], ["sa1", "SuperAdmin"]]) {
            const version = async () => (await account(id, table)).sessionVersion as number
            const token = async (over: object = {}) => ({ sub: id, role: table === "User" ? "EMPLOYEE" : "SUPER_ADMIN", sessionVersion: await version(), mfaConfirmedAt: Date.now(), ...over }) as any
            const trust = async (over?: object) => TrustedDeviceService.trustAfterCode(await token(over), "Chrome")
            const count = async () => (await db.query(`SELECT count(*)::int AS n FROM "TrustedDevice" WHERE coalesce("userId", "superAdminId") = $1`, [id])).rows[0].n
            // Its two-factor is off.
            expect(await trust(), id).toBeNull()
            await db.query(`UPDATE "${table}" SET "mfaEnabled" = true WHERE id = $1`, [id])
            expect(await trust({ mfaConfirmedAt: undefined }), `${id} no code`).toBeNull()
            expect(await trust({ mfaConfirmedAt: Date.now() - 121_000 }), `${id} a while ago`).toBeNull()
            expect(await trust({ mfaConfirmedAt: Date.now() + 60_000 }), `${id} not yet`).toBeNull()
            // Signed in before the password changed.
            expect(await trust({ sessionVersion: await version() - 1 }), `${id} ended`).toBeNull()
            expect(await count()).toBe(0)
            expect(await trust(), id).toEqual(expect.any(String))
            expect(await count()).toBe(1)
        }
        expect(await TrustedDeviceService.trustAfterCode(null)).toBeNull()
    })

    it("leaves the sessions out of what the audit log says changed", async () => {
        const { rows } = await db.query(`SELECT details FROM "AuditLog" WHERE "entityId" IN ('e1', 'e2', 'e3', 'e4', 'sa1') AND details IS NOT NULL`)
        for (const { details } of rows) {
            expect(details).not.toHaveProperty("sessionVersion")
            expect(details).not.toHaveProperty("keptSession")
        }
        // What did change is there as before.
        expect(rows.map(r => r.details)).toContainEqual({ gender: { old: "MALE", new: "FEMALE" } })
    })
})

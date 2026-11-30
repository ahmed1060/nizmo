import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { PrismaClient } from "@prisma/client"
import { PrismaPg } from "@prisma/adapter-pg"
import { RELEASE_LOCK, currentRelease, recordRelease, whatsNewShown } from "./services/release.service"

/**
 * Recording each production release and counting it (LATER_CHANGES_PLAN.md
 * §7.27), against a real Postgres built from the migrations: the first
 * release of a version is that version alone, each new one counts up after
 * the dot, the same one is never counted twice, even recorded twice at once,
 * a new version starts the count again, and a preview records nothing.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))

const SHA = (n: number) => n.toString(16).padStart(40, "a")
const BUILT = "2026-11-30T12:00:00.000Z"
/** The number after the dot, where it's a release. */
const minorOf = (r: Awaited<ReturnType<typeof recordRelease>>) => (r?.kind === "release" ? r.minor : undefined)

describe.skipIf(!ADMIN_URL)("releases, in Postgres", () => {
    const dbName = `release_test_${Date.now()}`
    let db: Client
    let prisma: PrismaClient
    let dbUrl: string

    beforeAll(async () => {
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`CREATE DATABASE ${dbName}`)
        await a.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        dbUrl = url.toString()
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const m of MIGRATIONS) await db.query(readFileSync(`prisma/migrations/${m}/migration.sql`, "utf8"))
        prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) })
    }, 180_000)

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    it("counts each new release after the dot, the first being the version alone", async () => {
        expect(await recordRelease(prisma, { sha: SHA(1), builtAt: BUILT, major: 1 })).toEqual({ kind: "release", major: 1, minor: 0, code: SHA(1).slice(0, 7), builtAt: BUILT })
        expect(minorOf(await recordRelease(prisma, { sha: SHA(2), builtAt: BUILT, major: 1 }))).toBe(1)
        expect(minorOf(await recordRelease(prisma, { sha: SHA(3), builtAt: BUILT, major: 1 }))).toBe(2)
    })

    it("gives the same one the same number, however often it's asked", async () => {
        expect(minorOf(await recordRelease(prisma, { sha: SHA(2), builtAt: BUILT, major: 1 }))).toBe(1)
        const { rows } = await db.query(`SELECT count(*)::int AS n FROM "Release" WHERE sha = $1`, [SHA(2)])
        expect(rows[0].n).toBe(1)
    })

    it("keeps the day it was first recorded with", async () => {
        const again = await recordRelease(prisma, { sha: SHA(1), builtAt: "2027-01-01T00:00:00.000Z", major: 1 })
        expect(again?.builtAt).toBe(BUILT)
    })

    it("never counts one twice when it's recorded twice at once", async () => {
        const [a, b] = await Promise.all([
            recordRelease(prisma, { sha: SHA(4), builtAt: BUILT, major: 1 }),
            recordRelease(prisma, { sha: SHA(4), builtAt: BUILT, major: 1 }),
        ])
        expect(minorOf(a)).toBe(3)
        expect(minorOf(b)).toBe(3)
        expect(minorOf(await recordRelease(prisma, { sha: SHA(5), builtAt: BUILT, major: 1 }))).toBe(4)
    })

    // Two new releases at once (Codex's review on PR 463): each must count
    // only releases already saved, or both could take the same number and a
    // later server count it differently. Recording waits for one lock.
    it("waits for the one lock before numbering a new release", async () => {
        const holder = new Client({ connectionString: dbUrl })
        await holder.connect()
        try {
            await holder.query("BEGIN")
            await holder.query(`SELECT pg_advisory_xact_lock(hashtext($1))::text`, [RELEASE_LOCK])
            let settled = false
            const waiting = recordRelease(prisma, { sha: SHA(20), builtAt: BUILT, major: 3 }).then(r => { settled = true; return r })
            await new Promise(r => setTimeout(r, 400))
            expect(settled).toBe(false)
            expect((await db.query(`SELECT count(*)::int AS n FROM "Release" WHERE sha = $1`, [SHA(20)])).rows[0].n).toBe(0)
            await holder.query("COMMIT")
            expect(minorOf(await waiting)).toBe(0)
        } finally {
            await holder.end()
        }
    })

    it("numbers two new releases recorded at once one after the other", async () => {
        const [a, b] = await Promise.all([
            recordRelease(prisma, { sha: SHA(21), builtAt: BUILT, major: 3 }),
            recordRelease(prisma, { sha: SHA(22), builtAt: BUILT, major: 3 }),
        ])
        expect([minorOf(a), minorOf(b)].sort()).toEqual([1, 2])
        // And each keeps its number when asked again.
        expect(minorOf(await recordRelease(prisma, { sha: SHA(21), builtAt: BUILT, major: 3 }))).toBe(minorOf(a))
        expect(minorOf(await recordRelease(prisma, { sha: SHA(22), builtAt: BUILT, major: 3 }))).toBe(minorOf(b))
    })

    it("starts the count again for a new version", async () => {
        expect(minorOf(await recordRelease(prisma, { sha: SHA(6), builtAt: BUILT, major: 2 }))).toBe(0)
        expect(minorOf(await recordRelease(prisma, { sha: SHA(7), builtAt: BUILT, major: 2 }))).toBe(1)
        // The releases of version 1 keep their numbers.
        expect(minorOf(await recordRelease(prisma, { sha: SHA(3), builtAt: BUILT, major: 1 }))).toBe(2)
    })

    it("records nothing for a preview or a computer, and says Preview", async () => {
        const before = (await db.query(`SELECT count(*)::int AS n FROM "Release"`)).rows[0].n
        const preview = await currentRelease({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_SHA: SHA(8), NIZMO_BUILT_AT: BUILT }, prisma, { fresh: true })
        expect(preview).toEqual({ kind: "preview", code: SHA(8).slice(0, 7), builtAt: BUILT })
        const local = await currentRelease({}, prisma, { fresh: true })
        expect(local).toEqual({ kind: "preview", code: null, builtAt: null })
        expect((await db.query(`SELECT count(*)::int AS n FROM "Release"`)).rows[0].n).toBe(before)
    })

    it("records production's own release, by its commit and build day", async () => {
        const live = await currentRelease({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_SHA: SHA(9), NIZMO_BUILT_AT: BUILT }, prisma, { fresh: true })
        expect(live).toEqual({ kind: "release", major: 1, minor: 5, code: SHA(9).slice(0, 7), builtAt: BUILT })
    })

    it("shows nothing for production without a commit it can read, rather than a wrong number", async () => {
        expect(await currentRelease({ VERCEL_ENV: "production", NIZMO_BUILT_AT: BUILT }, prisma, { fresh: true })).toBeNull()
        expect(await currentRelease({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_SHA: "nope", NIZMO_BUILT_AT: BUILT }, prisma, { fresh: true })).toBeNull()
        // Nor without the day it was built: it would be kept with a wrong one.
        expect(await currentRelease({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_SHA: SHA(10) }, prisma, { fresh: true })).toBeNull()
        expect((await db.query(`SELECT count(*)::int AS n FROM "Release" WHERE sha = $1`, [SHA(10)])).rows[0].n).toBe(0)
    })

    it("shows What's new unless System settings switches it off, and with no settings row at all", async () => {
        await db.query(`DELETE FROM "SystemSettings"`)
        expect(await whatsNewShown(prisma)).toBe(true)
        await db.query(`INSERT INTO "SystemSettings"(id, "updatedAt") VALUES ('default', now())`)
        expect(await whatsNewShown(prisma)).toBe(true)
        await db.query(`UPDATE "SystemSettings" SET "showWhatsNew" = false`)
        expect(await whatsNewShown(prisma)).toBe(false)
        await db.query(`UPDATE "SystemSettings" SET "showWhatsNew" = true`)
        expect(await whatsNewShown(prisma)).toBe(true)
    })

    it("has Row Level Security on, and nothing lets anyone else in", async () => {
        const { rows } = await db.query(`SELECT relrowsecurity AS on FROM pg_class WHERE relname = 'Release'`)
        expect(rows[0].on).toBe(true)
        expect((await db.query(`SELECT count(*)::int AS n FROM pg_policies WHERE tablename = 'Release'`)).rows[0].n).toBe(0)
    })
})

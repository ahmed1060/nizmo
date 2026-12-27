import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { CompanyReportService as Reports } from "@/lib/services/company-report.service"

/**
 * Company reports' base (LATER_CHANGES_PLAN.md §7.73, PR 2), against a real
 * Postgres built from the migrations: the switches as they start, who gets a
 * report, each copy put out and emailed once, and the red dot.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")
const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now()), ('c2', 'Two', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'),
 ('a2', 'a2@x', 'p', 'Adel', 'One', 'ADMIN', 2026, 'a2', 'c1'),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1'),
 ('b1', 'b1@x', 'p', 'Basma', 'Two', 'ADMIN', 2026, 'b1', 'c2');
`

describe.skipIf(!ADMIN_URL)("company reports, in Postgres", () => {
    const dbName = `company_reports_test_${Date.now()}`
    let db: Client
    const copies = async () => (await db.query(`SELECT id, "userId", kind, "emailClaimedAt" IS NOT NULL AS taken, "emailedAt" IS NOT NULL AS sent, "openedAt" IS NOT NULL AS opened FROM "CompanyReportCopy" ORDER BY "userId", kind, "periodStart"`)).rows

    beforeAll(async () => {
        const admin = new Client({ connectionString: ADMIN_URL })
        await admin.connect()
        await admin.query(`CREATE DATABASE ${dbName}`)
        await admin.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const m of MIGRATIONS) {
            await db.query(sql(m))
            if (m === "20260920000000_team_leader") await db.query(PEOPLE)
        }
        process.env.POSTGRES_PRISMA_URL = url.toString()
    }, 120_000)

    afterAll(async () => {
        await (await import("@/lib/prisma")).prisma.$disconnect()
        await db?.end()
        if (!ADMIN_URL) return
        const admin = new Client({ connectionString: ADMIN_URL })
        await admin.connect()
        await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await admin.end()
    })

    it("starts off for every company there already, and on for each person's email", async () => {
        expect((await db.query(`SELECT bool_or("companyReportsOn") AS on FROM "Company"`)).rows[0].on).toBe(false)
        expect((await db.query(`SELECT bool_and("companyReportEmails") AS on FROM "User"`)).rows[0].on).toBe(true)
        expect(await Reports.readers("c1")).toEqual([])
    })

    it("goes to the Admins until an owner is marked, then to the owner alone, and back when they can't sign in", async () => {
        await db.query(`UPDATE "Company" SET "companyReportsOn" = true`)
        expect(await Reports.readers("c1")).toEqual(["a1", "a2"])
        await db.query(`INSERT INTO "OwnerPeriod"(id, "userId", "startsAt", "endsAt") VALUES ('o1', 'a1', '2026-01-01', '2026-06-01'), ('o2', 'a2', '2026-12-01', NULL)`)
        expect(await Reports.readers("c1")).toEqual(["a2"])
        await db.query(`UPDATE "User" SET status = 'SUSPENDED' WHERE id = 'a2'`)
        expect(await Reports.readers("c1")).toEqual(["a1"])
        await db.query(`UPDATE "User" SET status = 'ACTIVE' WHERE id = 'a2'`)
        expect(await Reports.readers("c2")).toEqual(["b1"])
    })

    it("puts a report out once for each person, however many runs", async () => {
        const week = [{ kind: "WEEKLY" as const, periodStart: "2026-12-20" }]
        const added = await Promise.all([1, 2, 3].flatMap(() => ["a1", "a2"].map(id => Reports.putOut("c1", id, week))))
        expect(added.flat()).toEqual(["WEEKLY", "WEEKLY"])
        expect((await copies()).map(c => c.userId)).toEqual(["a1", "a2"])
    })

    it("gives a week's and a month's of the same day to one run of several at once, not one to each", async () => {
        const { prisma } = await import("@/lib/prisma")
        const both = [{ kind: "WEEKLY" as const, periodStart: "2026-10-03" }, { kind: "MONTHLY" as const, periodStart: "2026-09-01" }]
        const added = await Promise.all([1, 2, 3, 4].map(() => prisma.$transaction(tx => Reports.putOut("c2", "b1", both, tx))))
        expect(added.filter(kinds => kinds.length)).toEqual([["WEEKLY", "MONTHLY"]])
        await db.query(`DELETE FROM "CompanyReportCopy" WHERE "userId" = 'b1'`)
    })

    it("is taken to email by one run only, and again only after it was refused", async () => {
        const [copy] = await copies()
        const taken = await Promise.all([1, 2, 3, 4].map(() => Reports.claimEmail(copy.id)))
        expect(taken.filter(Boolean)).toHaveLength(1)
        await Reports.emailSettled(copy.id, false)
        expect(await Reports.claimEmail(copy.id)).toBe(true)
        await Reports.emailSettled(copy.id, true)
        // Once sent it stays sent, whatever comes late.
        await Reports.emailSettled(copy.id, false)
        expect(await Reports.claimEmail(copy.id)).toBe(false)
        expect((await copies())[0]).toMatchObject({ userId: "a1", taken: true, sent: true, opened: false })
    })

    it("keeps each person's red dot their own, for each kind", async () => {
        for (const id of ["a1", "a2"]) await Reports.putOut("c1", id, [{ kind: "WEEKLY", periodStart: "2026-12-13" }])
        await Reports.putOut("c1", "a1", [{ kind: "MONTHLY", periodStart: "2026-11-01" }])
        expect((await Reports.unopened("c1", "a1")).sort()).toEqual(["MONTHLY", "WEEKLY"])
        await Reports.opened("c1", "a1", "WEEKLY")
        expect(await Reports.unopened("c1", "a1")).toEqual(["MONTHLY"])
        expect(await Reports.unopened("c1", "a2")).toEqual(["WEEKLY"])
        expect(await Reports.unopened("c2", "a1")).toEqual([])
    })

    it("deletes a copy after 90 days", async () => {
        const before = (await copies()).length
        await db.query(`UPDATE "CompanyReportCopy" SET "createdAt" = now() - interval '91 days' WHERE kind = 'MONTHLY'`)
        expect(await Reports.prune()).toBe(1)
        expect(await copies()).toHaveLength(before - 1)
    })
})

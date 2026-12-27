import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "@/lib/permissions/test-actors"

/**
 * Where a company's clients' tax claims come from (TAX_SERVER_BUILD_PLAN.md,
 * Task 4), against a real Postgres: one way in at a time, a change of it
 * keeping everything, and an upload under way when it changes.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now()), ('c2', 'Two', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1');
`
const NOW = new Date("2026-12-25T10:00:00Z")
const by = { id: "s1", role: "SUPER_ADMIN", companyId: null, name: "Sam" } as any
const admin = withGrants({ id: "a1", role: "ADMIN", companyId: "c1", name: "Amal One" }) as any
const CLAIM = {
    claimNumber: "0012", item: "Income tax", taxType: null, registrationType: null, originalAmount: 100, paidAmount: 0, remainingAmount: 100,
    currency: null, status: null, periodStart: null, periodEnd: null, dueDate: "2027-01-31",
}
const upload = (uploads: number, claims: unknown[] = [CLAIM]) => ({ clientId: "k1", uploads, asOf: "2026-12-25", fileName: "a.xlsx", fileCompany: "", confirmed: true, claims })

describe.skipIf(!ADMIN_URL)("where tax claims come from, in Postgres", () => {
    const dbName = `tax_source_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let settings: typeof import("@/lib/services/client-message-template.service")
    let tax: typeof import("@/lib/services/tax-claim.service")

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
            // Before roles are made of what everyone was.
            if (m === "20260920000000_team_leader") await db.query(PEOPLE)
        }
        await db.query(`INSERT INTO "Package"(id, name, "hasCompanyManagement", "hasClientPortal", "updatedAt") VALUES ('portal', 'Portal', true, true, now()), ('plain', 'Plain', true, false, now());
            UPDATE "Company" SET "packageId" = CASE id WHEN 'c1' THEN 'portal' ELSE 'plain' END;
            INSERT INTO "SuperAdmin"(id, email, password, "firstName", "lastName", username, "updatedAt") VALUES ('s1', 's1@x.co', 'p', 'Sam', 'One', 's1', now());
            INSERT INTO "Client"(id, "companyId", name, "ownerName", "mobileNumber", "locationName", "updatedAt") VALUES ('k1', 'c1', 'Delta', 'Omar', '0100', 'Cairo', now());`)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        prisma = (await import("@/lib/prisma")).prisma
        settings = await import("@/lib/services/client-message-template.service")
        tax = await import("@/lib/services/tax-claim.service")
    }, 180_000)

    beforeEach(async () => {
        await db.query(`DELETE FROM "TaxClaim"; DELETE FROM "ClientTaxPosition"; UPDATE "Company" SET "taxClaimsSource" = 'BOOKMARK'`)
    })

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    it("starts as the bookmark's file, and takes an upload then", async () => {
        expect(await settings.taxClaimsSource("c1")).toBe("BOOKMARK")
        await tax.saveTaxFile(admin, upload(0), NOW)
        expect((await tax.taxPositionOf(admin, "k1", { page: 1, limit: 5, skip: 0 }, NOW)).position).toEqual({ asOf: "2026-12-25", uploadedOn: "2026-12-25", uploadedBy: "Amal One", sentAt: null })
    })

    it("takes no file while the office's server sends the claims, and keeps what was there", async () => {
        await tax.saveTaxFile(admin, upload(0), NOW)
        await settings.setTaxClaimsSource(by, "c1", "OFFICE_SERVER")
        await expect(tax.taxClaimsNow(admin, "k1", NOW)).rejects.toThrow("TAX_FROM_OFFICE_SERVER")
        await expect(tax.saveTaxFile(admin, upload(1, []), NOW)).rejects.toThrow("TAX_FROM_OFFICE_SERVER")
        const now = await tax.taxPositionOf(admin, "k1", { page: 1, limit: 5, skip: 0 }, NOW)
        expect(now.source).toBe("OFFICE_SERVER")
        expect(now.claims.map(c => c.claimNumber)).toEqual(["0012"])
        // And back again.
        await settings.setTaxClaimsSource(by, "c1", "BOOKMARK")
        await expect(tax.saveTaxFile(admin, upload(1, []), NOW)).resolves.toBeTruthy()
    })

    it("refuses an upload under way when it changes", async () => {
        const holder = new Client({ connectionString: process.env.POSTGRES_PRISMA_URL })
        await holder.connect()
        // The change is made and not yet committed when the upload reaches it.
        await holder.query("BEGIN")
        await holder.query(`UPDATE "Company" SET "taxClaimsSource" = 'OFFICE_SERVER' WHERE id = 'c1'`)
        const saving = tax.saveTaxFile(admin, upload(0), NOW).then(() => "saved", (e: Error) => e.message)
        await new Promise(r => setTimeout(r, 500))
        await holder.query("COMMIT")
        await holder.end()
        expect(await saving).toBe("TAX_FROM_OFFICE_SERVER")
        expect((await db.query(`SELECT 1 FROM "TaxClaim"`)).rows).toEqual([])
    })

    it("is in the audit log with what it was, once for each change", async () => {
        await db.query(`DELETE FROM "AuditLog"`)
        await settings.setTaxClaimsSource(by, "c1", "OFFICE_SERVER")
        await settings.setTaxClaimsSource(by, "c1", "OFFICE_SERVER")
        const { rows } = await db.query(`SELECT action, "superAdminId", details FROM "AuditLog"`)
        expect(rows).toEqual([{ action: "UPDATE_COMPANY", superAdminId: "s1", details: expect.objectContaining({ taxClaimsSource: { old: "BOOKMARK", new: "OFFICE_SERVER" } }) }])
    })

    it("isn't a company's whose package hasn't the client portal", async () => {
        await expect(settings.setTaxClaimsSource(by, "c2", "OFFICE_SERVER")).rejects.toThrow()
        expect((await db.query(`SELECT "taxClaimsSource"::text AS s FROM "Company" WHERE id = 'c2'`)).rows[0].s).toBe("BOOKMARK")
    })
})

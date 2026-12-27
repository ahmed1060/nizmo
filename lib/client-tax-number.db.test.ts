import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"

/**
 * A client's tax number (TAX_SERVER_BUILD_PLAN.md, Task 1) against a real
 * Postgres: one client's in a company, whatever its zeros and dashes.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))

const session = { user: { id: "s1", role: "SUPER_ADMIN", companyId: null } }
const client = (name: string, companyId: string, taxNumber?: string) => ({
    name, nameAr: "عميل", ownerName: "Mona Ali", ownerNameAr: "منى علي", mobileNumber: "01000000000",
    hq: { name: "HQ", latitude: 30, longitude: 31 }, companyId, ...(taxNumber === undefined ? {} : { taxNumber }),
})

describe.skipIf(!ADMIN_URL)("a client's tax number, in Postgres", () => {
    const dbName = `client_tax_number_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let ClientService: typeof import("@/lib/services/client.service").ClientService
    const add = (name: string, nameAr: string, companyId: string, taxNumber?: string) => ClientService.create({ ...client(name, companyId, taxNumber), nameAr }, session)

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
        await db.query(`INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now()), ('c2', 'Two', now());
            INSERT INTO "SuperAdmin"(id, email, password, "firstName", "lastName", username, "updatedAt") VALUES ('s1', 's1@x.co', 'p', 'Sam', 'One', 's1', now());`)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        prisma = (await import("@/lib/prisma")).prisma
        ClientService = (await import("@/lib/services/client.service")).ClientService
    }, 180_000)

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    it("is one client's in a company, whatever its zeros, and names whose it is", async () => {
        const first = await add("Delta", "الدلتا", "c1", "0100")
        expect(first).toMatchObject({ taxNumber: "0100", taxNumberKey: "100" })
        await expect(add("Nile", "النيل", "c1", "100")).rejects.toMatchObject({ message: "CLIENT_TAX_NUMBER_TAKEN", client: { name: "Delta", nameAr: "الدلتا" } })
        // Another company's client may have it.
        expect((await add("Nile", "النيل", "c2", "100")).taxNumberKey).toBe("100")
    })

    it("lets one through of two given it at once, and says why to the other", async () => {
        const both = await Promise.allSettled([add("Left", "يسار", "c1", "777"), add("Right", "يمين", "c1", "0777")])
        expect(both.filter(r => r.status === "fulfilled")).toHaveLength(1)
        expect((both.find(r => r.status === "rejected") as PromiseRejectedResult).reason.message).toBe("CLIENT_TAX_NUMBER_TAKEN")
    })

    it("isn't asked for, may be saved again as it is, and leaves nothing behind once emptied", async () => {
        const [a, b] = [await add("Plain", "بسيط", "c1"), await add("Bare", "مجرد", "c1", "")]
        for (const c of [a, b]) expect(c).toMatchObject({ taxNumber: null, taxNumberKey: null })
        await ClientService.update({ id: a.id, taxNumber: "55" }, session)
        await ClientService.update({ id: a.id, taxNumber: "055" }, session)
        await expect(ClientService.update({ id: b.id, taxNumber: "55" }, session)).rejects.toThrow("CLIENT_TAX_NUMBER_TAKEN")
        // An edit that doesn't send it leaves it.
        expect((await ClientService.update({ id: a.id, mobileNumber: "01111111111" }, session)).taxNumber).toBe("055")
        expect(await ClientService.update({ id: a.id, taxNumber: "" }, session)).toMatchObject({ taxNumber: null, taxNumberKey: null })
        expect((await ClientService.update({ id: b.id, taxNumber: "55" }, session)).taxNumberKey).toBe("55")
        const last = await prisma.auditLog.findFirst({ where: { entityId: a.id }, orderBy: { createdAt: "desc" } })
        expect(JSON.stringify([last!.before, last!.after])).toContain("taxNumber")
    })
})

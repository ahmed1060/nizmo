import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "./permissions/test-actors"

/**
 * An obligation's audit log (LATER_CHANGES_PLAN.md §7.33, 33c-4), against a
 * real Postgres built from the migrations, with made-up people: opening one as
 * its person moves it from Pending to In progress once, with a log; an
 * update's log keeps what changed, not the request.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

// Amal is the company's Admin; Ehab, Eman and Eyad are employees.
const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt", timezone) VALUES ('c1', 'One', now(), 'Africa/Cairo');
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1'),
 ('e2', 'e2@x', 'p', 'Eman', 'One', 'EMPLOYEE', 2026, 'e2', 'c1'),
 ('e3', 'e3@x', 'p', 'Eyad', 'One', 'EMPLOYEE', 2026, 'e3', 'c1');
`

const as = (id: string, role: string) => ({ user: withGrants({ id, role, companyId: "c1", name: `${role} ${id}` }) })
const AMAL = as("a1", "ADMIN")
const EHAB = as("e1", "EMPLOYEE")
const EMAN = as("e2", "EMPLOYEE")
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000)

describe.skipIf(!ADMIN_URL)("an obligation's audit log, in Postgres", () => {
    const dbName = `obligation_audit_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let Obligations: typeof import("@/lib/services/obligation.service").ObligationService

    const put = async (id: string, status = "PENDING", attachments: unknown[] = []) => {
        await db.query(`DELETE FROM "AuditLog" WHERE "entityId" = $1`, [id])
        await db.query(`DELETE FROM "Notification" WHERE "relatedId" = $1`, [id])
        await db.query(`DELETE FROM "Obligation" WHERE id = $1`, [id])
        await db.query(
            `INSERT INTO "Obligation"(id, title, description, recurrence, deadline, status, "companyId", "createdById", difficulty, attachments, "updatedAt") VALUES ($1, $1, 'Made up', 'ONE_TIME', $2, $3, 'c1', 'a1', 0, $4, now())`,
            [id, inDays(3), status, JSON.stringify(attachments)])
        for (const p of ["e1", "e2"]) await db.query(`INSERT INTO "_ObligationAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }
    const statusOf = async (id: string) => (await db.query(`SELECT status FROM "Obligation" WHERE id = $1`, [id])).rows[0].status
    const logsOf = async (id: string) => (await db.query(
        `SELECT action, "userId", details FROM "AuditLog" WHERE "entityId" = $1 ORDER BY "createdAt"`, [id])).rows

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
            await db.query(sql(m))
            if (m === "20260920000000_team_leader") await db.query(PEOPLE)
        }
        process.env.POSTGRES_PRISMA_URL = url.toString()
        prisma = (await import("@/lib/prisma")).prisma
        Obligations = (await import("@/lib/services/obligation.service")).ObligationService
    }, 180_000)

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    it("opened by its person, moves from Pending to In progress, with a log", async () => {
        await put("opened")
        expect(await Obligations.opened("opened", EHAB as never)).toBe(true)
        expect(await statusOf("opened")).toBe("IN_PROGRESS")
        expect(await logsOf("opened")).toEqual([{ action: "UPDATE_OBLIGATION", userId: "e1", details: { status: { from: "PENDING", to: "IN_PROGRESS" }, onOpening: true } }])
    })

    it("opened again, or twice at once, is logged once", async () => {
        await put("twice")
        const both = await Promise.all([Obligations.opened("twice", EHAB as never), Obligations.opened("twice", EMAN as never)])
        expect(both.filter(Boolean)).toHaveLength(1)
        expect(await Obligations.opened("twice", EHAB as never)).toBe(false)
        expect(await logsOf("twice")).toHaveLength(1)
    })

    it("opened by someone it isn't for, or not Pending, stays as it is", async () => {
        await put("not-theirs")
        expect(await Obligations.opened("not-theirs", AMAL as never)).toBe(false)
        expect(await statusOf("not-theirs")).toBe("PENDING")
        await put("handed-in", "PENDING_CONFIRMATION")
        expect(await Obligations.opened("handed-in", EHAB as never)).toBe(false)
        expect(await statusOf("handed-in")).toBe("PENDING_CONFIRMATION")
        expect([...await logsOf("not-theirs"), ...await logsOf("handed-in")]).toEqual([])
    })

    it("an update's log keeps what changed, not the request", async () => {
        const totals = { name: "totals.pdf", url: "https://files.example/storage/v1/object/public/app-assets/c1/misc/totals.pdf", uploadedById: "e1" }
        const receipt = { name: "receipt.jpg", url: "https://files.example/storage/v1/object/public/app-assets/c1/misc/receipt.jpg", uploadedById: "e1" }
        await put("handed", "IN_PROGRESS", [totals])
        await Obligations.update("handed", { status: "PENDING_CONFIRMATION", attachments: [totals], newAttachments: [receipt] }, EHAB as never)
        expect((await logsOf("handed")).map(l => l.details)).toEqual([
            { status: { from: "IN_PROGRESS", to: "PENDING_CONFIRMATION" }, attachmentsAdded: ["receipt.jpg"] },
        ])
    })

    it("a rejection's log keeps the status saved and the reason", async () => {
        await put("sent-back", "PENDING_CONFIRMATION")
        await Obligations.update("sent-back", { status: "REJECTED", rejectionReason: "  Redo the totals " }, AMAL as never)
        expect((await logsOf("sent-back")).map(l => l.details)).toEqual([
            { status: { from: "PENDING_CONFIRMATION", to: "IN_PROGRESS" }, rejectionReason: "Redo the totals" },
        ])
    })

    it("a reassignment's log keeps who was added and taken off", async () => {
        await put("handed-over", "IN_PROGRESS")
        await Obligations.update("handed-over", { assigneeIds: ["e2", "e3"] }, AMAL as never)
        expect((await logsOf("handed-over")).map(l => l.details)).toEqual([{ assigneesAdded: ["e3"], assigneesRemoved: ["e1"] }])
    })
})

import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "./permissions/test-actors"

/**
 * Rejecting an obligation with a reason, and doing it again
 * (LATER_CHANGES_PLAN.md §7.33, 33c-2; DESIGN.md, Rejecting an obligation),
 * against a real Postgres built from the migrations, with made-up people:
 * rejecting needs a reason; before its deadline it goes back to In progress,
 * past it it stays Rejected, either way with the reason, when and by whom;
 * its people are told with the reason; it can be handed in again; approving
 * clears the reason.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

// Amal is the company's Admin; Ehab and Eman are employees.
const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt", timezone) VALUES ('c1', 'One', now(), 'Africa/Cairo');
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1'),
 ('e2', 'e2@x', 'p', 'Eman', 'One', 'EMPLOYEE', 2026, 'e2', 'c1');
`

const as = (id: string, role: string) => ({ user: withGrants({ id, role, companyId: "c1", name: `${role} ${id}` }) })
const AMAL = as("a1", "ADMIN")
const EHAB = as("e1", "EMPLOYEE")
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000)

describe.skipIf(!ADMIN_URL)("rejecting an obligation with a reason, in Postgres", () => {
    const dbName = `obligation_reject_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let Obligations: typeof import("@/lib/services/obligation.service").ObligationService

    const put = async (id: string, deadline: Date, status = "PENDING_CONFIRMATION") => {
        await db.query(`DELETE FROM "Notification" WHERE "relatedId" = $1`, [id])
        await db.query(`DELETE FROM "Obligation" WHERE id = $1`, [id])
        await db.query(
            `INSERT INTO "Obligation"(id, title, description, recurrence, deadline, status, "companyId", "createdById", difficulty, "updatedAt") VALUES ($1, $1, 'Made up', 'ONE_TIME', $2, $3, 'c1', 'a1', 0, now())`,
            [id, deadline, status])
        for (const p of ["e1", "e2"]) await db.query(`INSERT INTO "_ObligationAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }
    const rowOf = async (id: string) => (await db.query(
        `SELECT status, "rejectionReason" AS reason, "rejectedAt" AS at, "rejectedById" AS by FROM "Obligation" WHERE id = $1`, [id])).rows[0]
    const told = async (id: string) => (await db.query(
        `SELECT "userId", "messageKey", "messageParams" AS params FROM "Notification" WHERE "relatedId" = $1 ORDER BY "userId"`, [id])).rows
    const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return e.message } }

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

    it("needs a reason, of up to 300 characters", async () => {
        await put("no-reason", inDays(3))
        expect(await refusal(Obligations.update("no-reason", { status: "REJECTED" }, AMAL as never))).toBe("REJECTION_REASON_NEEDED")
        expect(await refusal(Obligations.update("no-reason", { status: "REJECTED", rejectionReason: "   " }, AMAL as never))).toBe("REJECTION_REASON_NEEDED")
        expect(await refusal(Obligations.update("no-reason", { status: "REJECTED", rejectionReason: "x".repeat(301) }, AMAL as never))).toBe("REJECTION_REASON_NEEDED")
        expect((await rowOf("no-reason")).status).toBe("PENDING_CONFIRMATION")
        expect(await refusal(Obligations.update("no-reason", { status: "REJECTED", rejectionReason: "x".repeat(300) }, AMAL as never))).toBeNull()
    })

    it("before its deadline, goes back to In progress, with the reason, when and by whom", async () => {
        await put("in-time", inDays(3))
        await Obligations.update("in-time", { status: "REJECTED", rejectionReason: "  The totals don't match.  " }, AMAL as never)
        const row = await rowOf("in-time")
        expect(row).toMatchObject({ status: "IN_PROGRESS", reason: "The totals don't match.", by: "a1" })
        expect(Math.abs(new Date(row.at).getTime() - Date.now())).toBeLessThan(60_000)
    })

    it("tells its people it's sent back, with the reason", async () => {
        await put("told-back", inDays(3))
        await Obligations.update("told-back", { status: "REJECTED", rejectionReason: "Missing the receipt" }, AMAL as never)
        const notes = await told("told-back")
        expect(notes.map(n => `${n.userId} ${n.messageKey}`)).toEqual(["e1 notice_obligation_sent_back", "e2 notice_obligation_sent_back"])
        expect(notes[0].params).toMatchObject({ title: "told-back", reason: "Missing the receipt" })
    })

    it("past its deadline, stays Rejected, with the reason, and says so", async () => {
        await put("too-late", inDays(-1))
        await Obligations.update("too-late", { status: "REJECTED", rejectionReason: "Too late to file" }, AMAL as never)
        expect(await rowOf("too-late")).toMatchObject({ status: "REJECTED", reason: "Too late to file", by: "a1" })
        expect((await told("too-late")).map(n => `${n.userId} ${n.messageKey}`)).toEqual(["e1 notice_obligation_rejected_why", "e2 notice_obligation_rejected_why"])
    })

    it("sent back, its person hands it in again, and approving clears the reason", async () => {
        await put("again", inDays(3))
        await Obligations.update("again", { status: "REJECTED", rejectionReason: "Redo the totals" }, AMAL as never)
        await Obligations.update("again", { status: "PENDING_CONFIRMATION" }, EHAB as never)
        expect(await rowOf("again")).toMatchObject({ status: "PENDING_CONFIRMATION", reason: "Redo the totals" })
        await Obligations.update("again", { status: "APPROVED" }, AMAL as never)
        expect(await rowOf("again")).toMatchObject({ status: "AWAITING_RATING", reason: null, at: null, by: null })
    })

    it("is still only for whoever may approve it", async () => {
        await put("not-theirs", inDays(3))
        expect(await refusal(Obligations.update("not-theirs", { status: "REJECTED", rejectionReason: "No" }, EHAB as never))).toBe("ONLY_MANAGERS_DECIDE")
        expect((await rowOf("not-theirs")).status).toBe("PENDING_CONFIRMATION")
    })
})

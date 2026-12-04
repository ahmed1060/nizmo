import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "./permissions/test-actors"

/**
 * Extending an obligation's deadline (LATER_CHANGES_PLAN.md §7.34, 34a-1;
 * DESIGN.md, Extending an obligation's deadline), against a real Postgres
 * built from the migrations, with made-up people: whoever holds Extend
 * obligations' deadlines over it extends it once its deadline has passed,
 * while it's Pending or In progress, by 1 to 30 days from today at the
 * deadline's time; the deadline as set stays; its people are told, never
 * whoever extended it; the audit log keeps who, how many days and why; a team's
 * permission reaches the team's only; the permission's migration gives it to
 * whoever moves obligations along.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

// Amal is the company's Admin; Tarek leads Ehab; Eman is in no team; Xena is another company's Admin.
const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt", timezone) VALUES ('c1', 'One', now(), 'Africa/Cairo'), ('c2', 'Two', now(), 'Africa/Cairo');
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId", "teamLeaderId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1', NULL),
 ('t1', 't1@x', 'p', 'Tarek', 'One', 'TEAM_LEADER', 2026, 't1', 'c1', NULL),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1', 't1'),
 ('e2', 'e2@x', 'p', 'Eman', 'One', 'EMPLOYEE', 2026, 'e2', 'c1', NULL),
 ('x1', 'x1@x', 'p', 'Xena', 'Two', 'ADMIN', 2026, 'x1', 'c2', NULL);
`

const as = (id: string, role: string, companyId = "c1") => ({ user: withGrants({ id, role, companyId, name: `${role} ${id}` }) })
const AMAL = as("a1", "ADMIN")
const TAREK = as("t1", "TEAM_LEADER")
const EHAB = as("e1", "EMPLOYEE")
const XENA = as("x1", "ADMIN", "c2")
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000)

describe.skipIf(!ADMIN_URL)("extending an obligation's deadline, in Postgres", () => {
    const dbName = `obligation_extend_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let Obligations: typeof import("@/lib/services/obligation.service").ObligationService

    const put = async (id: string, deadline: Date, status = "IN_PROGRESS", people = ["e1", "e2"]) => {
        await db.query(`DELETE FROM "Notification" WHERE "relatedId" = $1`, [id])
        await db.query(`DELETE FROM "Obligation" WHERE id = $1`, [id])
        await db.query(
            `INSERT INTO "Obligation"(id, title, description, recurrence, deadline, status, "companyId", "createdById", difficulty, "updatedAt") VALUES ($1, $1, 'Made up', 'ONE_TIME', $2, $3, 'c1', 'a1', 0, now())`,
            [id, deadline, status])
        await db.query(`DELETE FROM "AuditLog" WHERE "entityId" = $1`, [id])
        for (const p of people) await db.query(`INSERT INTO "_ObligationAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }
    const rowOf = async (id: string) => (await db.query(`SELECT deadline, "extendedTo" FROM "Obligation" WHERE id = $1`, [id])).rows[0]
    const logged = async (id: string) => (await db.query(
        `SELECT "userId", details FROM "AuditLog" WHERE "entityId" = $1 AND action = 'EXTEND_OBLIGATION'`, [id])).rows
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

    it("extends one past its deadline by the days asked, from today at the deadline's time, keeping the deadline", async () => {
        const deadline = new Date(Date.now() - 2 * 86_400_000)
        await put("late", deadline)
        const { extendedDeadline } = await import("@/lib/deadline-extension")
        const expected = extendedDeadline({ deadline, extendedTo: null }, 3, "Africa/Cairo")
        const saved = await Obligations.extend("late", { days: 3, reason: "  Waiting on the bank  " }, AMAL as never)
        const row = await rowOf("late")
        expect(row.deadline.getTime()).toBe(deadline.getTime())
        expect(row.extendedTo.getTime()).toBe(expected.getTime())
        expect(saved.extendedTo!.getTime()).toBe(expected.getTime())
    })

    it("tells its people, never whoever extended it, and logs who, the days and why", async () => {
        await put("told", new Date(Date.now() - 86_400_000), "PENDING", ["e1", "a1"])
        await Obligations.extend("told", { days: 2, reason: "Waiting on the bank" }, AMAL as never)
        const notes = await told("told")
        expect(notes.map(n => `${n.userId} ${n.messageKey}`)).toEqual(["e1 notice_obligation_extended"])
        expect(notes[0].params.title).toBe("told")
        expect(notes[0].params.date.date).toMatch(/^\d{4}-\d{2}-\d{2}/)
        const [line] = await logged("told")
        expect(line.userId).toBe("a1")
        expect(line.details).toMatchObject({ days: 2, reason: "Waiting on the bank" })
        expect(new Date(line.details.to).getTime()).toBe((await rowOf("told")).extendedTo.getTime())
        // Its history says so, under whoever extended it, with why (33d-2).
        const { ObligationHistoryService } = await import("@/lib/services/obligation-comment.service")
        const said = (await ObligationHistoryService.list("told", AMAL as never)).entries.find(e => e.sentences.some(s => s.kind === "extended"))
        expect(said?.who?.en).toBe("Amal One")
        expect(said?.sentences).toEqual([{ kind: "extended", to: line.details.to }, { kind: "reason", reason: "Waiting on the bank" }])
    })

    it("may be extended again once the extension has passed, from today again", async () => {
        await put("again", new Date(Date.now() - 5 * 86_400_000))
        await db.query(`UPDATE "Obligation" SET "extendedTo" = now() - interval '1 hour' WHERE id = 'again'`)
        await Obligations.extend("again", { days: 1 }, AMAL as never)
        expect((await rowOf("again")).extendedTo.getTime()).toBeGreaterThan(Date.now())
        expect(await logged("again")).toHaveLength(1)
    })

    it("refuses before the date that counts, once handed in or decided, and days outside 1 to 30", async () => {
        await put("early", new Date(Date.now() + 86_400_000))
        expect(await refusal(Obligations.extend("early", { days: 2 }, AMAL as never))).toBe("NOT_PAST_DEADLINE")
        await put("extended", new Date(Date.now() - 86_400_000))
        await db.query(`UPDATE "Obligation" SET "extendedTo" = now() + interval '1 day' WHERE id = 'extended'`)
        expect(await refusal(Obligations.extend("extended", { days: 2 }, AMAL as never))).toBe("NOT_PAST_DEADLINE")
        for (const status of ["PENDING_CONFIRMATION", "APPROVED", "REJECTED", "COMPLETED", "ARCHIVED"]) {
            await put(`s-${status}`, new Date(Date.now() - 86_400_000), status)
            expect(await refusal(Obligations.extend(`s-${status}`, { days: 2 }, AMAL as never)), status).toBe("NOT_EXTENDABLE")
        }
        await put("days", new Date(Date.now() - 86_400_000))
        for (const days of [0, 31, 1.5, "x"]) expect(await refusal(Obligations.extend("days", { days }, AMAL as never)), String(days)).toBe("EXTEND_DAYS_INVALID")
        expect(await refusal(Obligations.extend("days", { days: 2, reason: "r".repeat(501) }, AMAL as never))).toBe("EXTEND_REASON_TOO_LONG")
        expect((await rowOf("days")).extendedTo).toBeNull()
    })

    it("is for whoever holds the permission over it: its people can't, a team's reaches the team's, another company can't", async () => {
        await put("theirs", new Date(Date.now() - 86_400_000), "IN_PROGRESS", ["e1"])
        expect(await refusal(Obligations.extend("theirs", { days: 2 }, EHAB as never))).toBe("ACCESS_DENIED")
        expect(await refusal(Obligations.extend("theirs", { days: 2 }, XENA as never))).toBe("ACCESS_DENIED")
        expect(await refusal(Obligations.extend("theirs", { days: 2 }, TAREK as never))).toBeNull()
        await put("not-team", new Date(Date.now() - 86_400_000), "IN_PROGRESS", ["e2"])
        expect(await refusal(Obligations.extend("not-team", { days: 2 }, TAREK as never))).toBe("ACCESS_DENIED")
        expect(await refusal(Obligations.extend("nowhere", { days: 2 }, AMAL as never))).toBe("OBLIGATION_NOT_FOUND")
    })

    it("rejected before its extension, it's sent back to be done again, as before its deadline", async () => {
        await put("redo", new Date(Date.now() - 86_400_000), "PENDING_CONFIRMATION", ["e1"])
        await db.query(`UPDATE "Obligation" SET "extendedTo" = now() + interval '2 days' WHERE id = 'redo'`)
        await Obligations.update("redo", { status: "REJECTED", rejectionReason: "The totals don't match" }, AMAL as never)
        expect((await db.query(`SELECT status FROM "Obligation" WHERE id = 'redo'`)).rows[0].status).toBe("IN_PROGRESS")
        await put("late-redo", new Date(Date.now() - 86_400_000), "PENDING_CONFIRMATION", ["e1"])
        await Obligations.update("late-redo", { status: "REJECTED", rejectionReason: "The totals don't match" }, AMAL as never)
        expect((await db.query(`SELECT status FROM "Obligation" WHERE id = 'late-redo'`)).rows[0].status).toBe("REJECTED")
    })

    it("checks and tells it as it is once a reassignment it waited for is saved (review on PR 477)", async () => {
        // Tarek leads Ehab; while someone else holds the obligation's lock, it's given to Eman, outside
        // his team. His extension waits for the lock, then reads it as it now is, and is refused.
        await put("moved", new Date(Date.now() - 86_400_000), "IN_PROGRESS", ["e1"])
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        const other = new Client({ connectionString: url.toString() })
        await other.connect()
        try {
            await other.query("BEGIN")
            await other.query(`SELECT id FROM "Obligation" WHERE id = 'moved' FOR UPDATE`)
            await other.query(`DELETE FROM "_ObligationAssignees" WHERE "A" = 'moved'`)
            await other.query(`INSERT INTO "_ObligationAssignees"("A", "B") VALUES ('moved', 'e2')`)
            const extending = refusal(Obligations.extend("moved", { days: 2 }, TAREK as never))
            await new Promise(r => setTimeout(r, 300))
            await other.query("COMMIT")
            expect(await extending).toBe("ACCESS_DENIED")
        } finally {
            await other.end()
        }
        expect((await rowOf("moved")).extendedTo).toBeNull()
        expect(await told("moved")).toEqual([])
    })

    it("is given by its migration to every role moving obligations along, at that scope", async () => {
        const grants = (await db.query(
            `SELECT r."builtIn", g.scope FROM "RoleGrant" g JOIN "Role" r ON r.id = g."roleId" WHERE g.permission = 'obligations.extend' AND r."companyId" = 'c1' ORDER BY r."builtIn"`)).rows
        const moves = (await db.query(
            `SELECT r."builtIn", g.scope FROM "RoleGrant" g JOIN "Role" r ON r.id = g."roleId" WHERE g.permission = 'obligations.move' AND r."companyId" = 'c1' ORDER BY r."builtIn"`)).rows
        expect(grants).toEqual(moves)
        expect(grants.length).toBeGreaterThan(0)
        // A role of the company's own: moving them along at the team's, and deleting only, before the migration
        // runs again: the first is given Extend at the team's, the second nothing; run again, nothing changes.
        await db.query(`INSERT INTO "Role"(id, "companyId", name, "baseRole", version, "updatedAt") VALUES ('own-movers', 'c1', 'Movers', 'EMPLOYEE', 3, now()), ('own-deleters', 'c1', 'Deleters', 'EMPLOYEE', 3, now())`)
        await db.query(`INSERT INTO "RoleGrant"("roleId", permission, scope) VALUES ('own-movers', 'obligations.move', 'TEAM'), ('own-deleters', 'obligations.delete', 'COMPANY')`)
        const extendMigration = MIGRATIONS.find(m => m.endsWith("_obligation_extend"))!
        await db.query(sql(extendMigration))
        await db.query(sql(extendMigration))
        const own = (await db.query(
            `SELECT r.id, g.scope, r.version FROM "Role" r LEFT JOIN "RoleGrant" g ON g."roleId" = r.id AND g.permission = 'obligations.extend' WHERE r.id IN ('own-movers', 'own-deleters') ORDER BY r.id`)).rows
        expect(own).toEqual([{ id: "own-deleters", scope: null, version: 3 }, { id: "own-movers", scope: "TEAM", version: 4 }])
    })
})

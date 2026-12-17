import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "./permissions/test-actors"

/**
 * Extending a task's deadline (LATER_CHANGES_PLAN.md §7.34, 34a-2; DESIGN.md,
 * Extending a task's deadline), against a real Postgres built from the
 * migrations, with made-up people: whoever holds Extend tasks' deadlines over
 * it extends it once its deadline has passed, while it's Pending or In
 * progress, by 1 to 30 days from today at the deadline's time; the deadline as
 * set stays; its log says so, with the reason; its people are told, never
 * whoever extended it; the audit log keeps who, how many days and why; a team's
 * permission reaches the team's only; the permission's migration gives it to
 * whoever edits tasks, at that scope.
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

describe.skipIf(!ADMIN_URL)("extending a task's deadline, in Postgres", () => {
    const dbName = `task_extend_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let Tasks: typeof import("@/lib/services/task.service").TaskService

    const put = async (id: string, deadline: Date, status = "IN_PROGRESS", people = ["e1", "e2"]) => {
        await db.query(`DELETE FROM "Notification" WHERE "relatedId" = $1`, [id])
        await db.query(`DELETE FROM "Task" WHERE id = $1`, [id])
        await db.query(
            `INSERT INTO "Task"(id, title, description, status, deadline, "companyId", comments, "updatedAt") VALUES ($1, $1, 'Made up', $3, $2, 'c1', '[{"type":"SUBMISSION_NOTE","text":"Started","author":"Ehab One","authorId":"e1","date":"2026-11-01T08:00:00.000Z"}]', now())`,
            [id, deadline, status])
        await db.query(`DELETE FROM "AuditLog" WHERE "entityId" = $1`, [id])
        for (const p of people) await db.query(`INSERT INTO "_MultipleAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }
    const rowOf = async (id: string) => (await db.query(`SELECT deadline, "extendedTo", comments FROM "Task" WHERE id = $1`, [id])).rows[0]
    const logged = async (id: string) => (await db.query(
        `SELECT "userId", details FROM "AuditLog" WHERE "entityId" = $1 AND action = 'EXTEND_TASK'`, [id])).rows
    const told = async (id: string) => (await db.query(
        `SELECT "userId", type, "messageKey", "messageParams" AS params FROM "Notification" WHERE "relatedId" = $1 ORDER BY "userId"`, [id])).rows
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
        Tasks = (await import("@/lib/services/task.service")).TaskService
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
        const saved = await Tasks.extend("late", { days: 3, reason: "  Waiting on the parts  " }, AMAL as never)
        const row = await rowOf("late")
        expect(row.deadline.getTime()).toBe(deadline.getTime())
        expect(row.extendedTo.getTime()).toBe(expected.getTime())
        expect(saved.extendedTo.getTime()).toBe(expected.getTime())
    })

    it("says so in its log, after what was there, with the new date and the reason, under whoever extended it", async () => {
        await put("log", new Date(Date.now() - 86_400_000))
        await Tasks.extend("log", { days: 2, reason: "  Waiting on the parts  " }, AMAL as never)
        const { comments, extendedTo } = await rowOf("log")
        expect(comments).toHaveLength(2)
        expect(comments[0].type).toBe("SUBMISSION_NOTE")
        expect(comments[1]).toMatchObject({ type: "TASK_EXTENDED", author: "ADMIN a1", authorId: "a1", to: extendedTo.toISOString(), reason: "Waiting on the parts" })
        expect(comments[1].text).toBeUndefined()
        await put("no-reason", new Date(Date.now() - 86_400_000))
        await Tasks.extend("no-reason", { days: 2, reason: "   " }, AMAL as never)
        expect((await rowOf("no-reason")).comments[1].reason).toBeUndefined()
    })

    it("tells its people, never whoever extended it, and logs who, the days and why", async () => {
        await put("told", new Date(Date.now() - 86_400_000), "PENDING", ["e1", "a1"])
        await Tasks.extend("told", { days: 2, reason: "Waiting on the parts" }, AMAL as never)
        const notes = await told("told")
        expect(notes.map(n => `${n.userId} ${n.type} ${n.messageKey}`)).toEqual(["e1 TASK_EXTENDED notice_task_extended"])
        expect(notes[0].params.title).toBe("told")
        expect(notes[0].params.date.date).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00.000Z$/)
        const [line] = await logged("told")
        expect(line.userId).toBe("a1")
        expect(line.details).toMatchObject({ days: 2, reason: "Waiting on the parts" })
        expect(new Date(line.details.to).getTime()).toBe((await rowOf("told")).extendedTo.getTime())
    })

    it("may be extended again once the extension has passed, from today again", async () => {
        await put("again", new Date(Date.now() - 5 * 86_400_000))
        await db.query(`UPDATE "Task" SET "extendedTo" = now() - interval '1 hour' WHERE id = 'again'`)
        await Tasks.extend("again", { days: 1 }, AMAL as never)
        expect((await rowOf("again")).extendedTo.getTime()).toBeGreaterThan(Date.now())
        expect(await logged("again")).toHaveLength(1)
    })

    it("refuses before the date that counts, once handed in or decided, and days outside 1 to 30", async () => {
        await put("early", new Date(Date.now() + 86_400_000))
        expect(await refusal(Tasks.extend("early", { days: 2 }, AMAL as never))).toBe("NOT_PAST_DEADLINE")
        await put("extended", new Date(Date.now() - 86_400_000))
        await db.query(`UPDATE "Task" SET "extendedTo" = now() + interval '1 day' WHERE id = 'extended'`)
        expect(await refusal(Tasks.extend("extended", { days: 2 }, AMAL as never))).toBe("NOT_PAST_DEADLINE")
        for (const status of ["PENDING_CONFIRMATION", "APPROVED", "REJECTED", "COMPLETED", "AWAITING_RATING"]) {
            await put(`s-${status}`, new Date(Date.now() - 86_400_000), status)
            expect(await refusal(Tasks.extend(`s-${status}`, { days: 2 }, AMAL as never)), status).toBe("NOT_EXTENDABLE")
        }
        await put("days", new Date(Date.now() - 86_400_000))
        for (const days of [0, 31, 1.5, "x"]) expect(await refusal(Tasks.extend("days", { days }, AMAL as never)), String(days)).toBe("EXTEND_DAYS_INVALID")
        expect(await refusal(Tasks.extend("days", { days: 2, reason: "r".repeat(501) }, AMAL as never))).toBe("EXTEND_REASON_TOO_LONG")
        const row = await rowOf("days")
        expect(row.extendedTo).toBeNull()
        expect(row.comments).toHaveLength(1)
    })

    it("is for whoever holds the permission over it: its people can't, a team's reaches the team's, another company can't", async () => {
        await put("theirs", new Date(Date.now() - 86_400_000), "IN_PROGRESS", ["e1"])
        expect(await refusal(Tasks.extend("theirs", { days: 2 }, EHAB as never))).toBe("ACCESS_DENIED")
        expect(await refusal(Tasks.extend("theirs", { days: 2 }, XENA as never))).toBe("ACCESS_DENIED")
        expect(await refusal(Tasks.extend("theirs", { days: 2 }, TAREK as never))).toBeNull()
        await put("not-team", new Date(Date.now() - 86_400_000), "IN_PROGRESS", ["e2"])
        expect(await refusal(Tasks.extend("not-team", { days: 2 }, TAREK as never))).toBe("ACCESS_DENIED")
        expect(await refusal(Tasks.extend("nowhere", { days: 2 }, AMAL as never))).toBe("TASK_NOT_FOUND")
    })

    it("checks it as it is once a reassignment it waited for is saved", async () => {
        // Tarek leads Ehab; while someone else holds the task's lock, it's given to Eman, outside
        // his team. His extension waits for the lock, then reads it as it now is, and is refused.
        await put("moved", new Date(Date.now() - 86_400_000), "IN_PROGRESS", ["e1"])
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        const other = new Client({ connectionString: url.toString() })
        await other.connect()
        try {
            await other.query("BEGIN")
            await other.query(`SELECT id FROM "Task" WHERE id = 'moved' FOR UPDATE`)
            await other.query(`DELETE FROM "_MultipleAssignees" WHERE "A" = 'moved'`)
            await other.query(`INSERT INTO "_MultipleAssignees"("A", "B") VALUES ('moved', 'e2')`)
            const extending = refusal(Tasks.extend("moved", { days: 2 }, TAREK as never))
            await new Promise(r => setTimeout(r, 300))
            await other.query("COMMIT")
            expect(await extending).toBe("ACCESS_DENIED")
        } finally {
            await other.end()
        }
        expect((await rowOf("moved")).extendedTo).toBeNull()
        expect(await told("moved")).toEqual([])
    })

    it("goes when its deadline is set anew, and stays when the same one is sent back with other edits (review on PR 478)", async () => {
        const deadline = new Date(Date.now() - 86_400_000)
        await put("edited", deadline)
        await db.query(`UPDATE "Task" SET "extendedTo" = now() + interval '1 day' WHERE id = 'edited'`)
        // Edit details sends its deadline each time: the same one keeps the extension.
        const kept = (await rowOf("edited")).extendedTo
        // Its words edited, its deadline sent back as it is: saved, though that deadline has passed.
        expect(await refusal(Tasks.updateDetails("edited", { id: "edited", title: "edited", description: "Counted again", deadline: deadline.toISOString() }, AMAL as never))).toBeNull()
        expect((await rowOf("edited")).extendedTo?.getTime()).toBe(kept.getTime())
        expect((await db.query(`SELECT description FROM "Task" WHERE id = 'edited'`)).rows[0].description).toBe("Counted again")
        // A new one in the past is still refused.
        expect(await refusal(Tasks.updateDetails("edited", { id: "edited", title: "edited", description: "Made up", deadline: new Date(Date.now() - 3600_000).toISOString() }, AMAL as never))).toBe("DEADLINE_TOO_SOON")
        // A new one is the date that counts.
        const later = new Date(Date.now() + 10 * 86_400_000)
        expect(await refusal(Tasks.updateDetails("edited", { id: "edited", title: "edited", description: "Made up", deadline: later.toISOString() }, AMAL as never))).toBeNull()
        const row = await rowOf("edited")
        expect(row.deadline.getTime()).toBe(later.getTime())
        expect(row.extendedTo).toBeNull()
    })

    it("goes with a new deadline though it was granted after the edit read the task (review on PR 478)", async () => {
        // The edit reads the task with no extension; before its write, someone else extends it
        // (held in another transaction). The new deadline, written once that's saved, clears it.
        await put("raced", new Date(Date.now() - 86_400_000))
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        const other = new Client({ connectionString: url.toString() })
        await other.connect()
        const later = new Date(Date.now() + 10 * 86_400_000)
        try {
            await other.query("BEGIN")
            await other.query(`SELECT id FROM "Task" WHERE id = 'raced' FOR UPDATE`)
            await other.query(`UPDATE "Task" SET "extendedTo" = now() + interval '1 day' WHERE id = 'raced'`)
            const editing = refusal(Tasks.updateDetails("raced", { id: "raced", title: "raced", description: "Made up", deadline: later.toISOString() }, AMAL as never))
            await new Promise(r => setTimeout(r, 300))
            await other.query("COMMIT")
            expect(await editing).toBeNull()
        } finally {
            await other.end()
        }
        const row = await rowOf("raced")
        expect(row.deadline.getTime()).toBe(later.getTime())
        expect(row.extendedTo).toBeNull()
    })

    it("stays on a transferred task, the same work given the same days (review on PR 478)", async () => {
        await put("carried", new Date(Date.now() - 86_400_000), "IN_PROGRESS", ["e1"])
        await db.query(`UPDATE "Task" SET "extendedTo" = now() + interval '2 days' WHERE id = 'carried'`)
        const extendedTo = (await rowOf("carried")).extendedTo
        expect(await refusal(Tasks.transfer("carried", AMAL as never, { newAssigneeIds: ["e2"] }))).toBeNull()
        // Task transfer in place: the same task, no copy, its days as they were.
        expect((await db.query(`SELECT count(*)::int AS n FROM "Task" WHERE title LIKE 'carried%'`)).rows[0].n).toBe(1)
        expect((await rowOf("carried")).extendedTo.getTime()).toBe(extendedTo.getTime())
        expect((await db.query(`SELECT "B" FROM "_MultipleAssignees" WHERE "A" = 'carried'`)).rows.map(r => r.B)).toEqual(["e2"])
    })

    it("asks for more days to transfer a task past its deadline, and gives them with it", async () => {
        await put("late", new Date(Date.now() - 86_400_000), "IN_PROGRESS", ["e1"])
        expect(await refusal(Tasks.transfer("late", AMAL as never, { newAssigneeIds: ["e2"] }))).toBe("TRANSFER_EXTENSION_REQUIRED")
        expect((await db.query(`SELECT "B" FROM "_MultipleAssignees" WHERE "A" = 'late'`)).rows.map(r => r.B)).toEqual(["e1"])
        expect(await refusal(Tasks.transfer("late", AMAL as never, { newAssigneeIds: ["e2"], extendDays: 3 }))).toBeNull()
        expect((await rowOf("late")).extendedTo.getTime()).toBeGreaterThan(Date.now())
    })

    it("is given by its migration to every role editing tasks, at that scope", async () => {
        const grants = (await db.query(
            `SELECT r."builtIn", g.scope FROM "RoleGrant" g JOIN "Role" r ON r.id = g."roleId" WHERE g.permission = 'tasks.extend' AND r."companyId" = 'c1' ORDER BY r."builtIn"`)).rows
        const edits = (await db.query(
            `SELECT r."builtIn", g.scope FROM "RoleGrant" g JOIN "Role" r ON r.id = g."roleId" WHERE g.permission = 'tasks.edit' AND r."companyId" = 'c1' ORDER BY r."builtIn"`)).rows
        expect(grants).toEqual(edits)
        expect(grants.length).toBeGreaterThan(0)
        // A role of the company's own: editing them at the team's, and deleting only, before the migration
        // runs again: the first is given Extend at the team's, the second nothing; run again, nothing changes.
        await db.query(`INSERT INTO "Role"(id, "companyId", name, "baseRole", version, "updatedAt") VALUES ('own-editors', 'c1', 'Editors', 'EMPLOYEE', 3, now()), ('own-deleters', 'c1', 'Deleters', 'EMPLOYEE', 3, now())`)
        await db.query(`INSERT INTO "RoleGrant"("roleId", permission, scope) VALUES ('own-editors', 'tasks.edit', 'TEAM'), ('own-deleters', 'tasks.delete', 'COMPANY')`)
        const extendMigration = MIGRATIONS.find(m => m.endsWith("_task_extend"))!
        await db.query(sql(extendMigration))
        await db.query(sql(extendMigration))
        const own = (await db.query(
            `SELECT r.id, g.scope, r.version FROM "Role" r LEFT JOIN "RoleGrant" g ON g."roleId" = r.id AND g.permission = 'tasks.extend' WHERE r.id IN ('own-editors', 'own-deleters') ORDER BY r.id`)).rows
        expect(own).toEqual([{ id: "own-deleters", scope: null, version: 3 }, { id: "own-editors", scope: "TEAM", version: 4 }])
    })
})

import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { BUILT_IN_GRANTS } from "./permissions/built-in"
import { encodeGrants } from "./permissions/grants"
import { serializeAccess } from "./features/bundles"

/**
 * Asking for more time on a task (LATER_CHANGES_PLAN.md §7.34, 34b-2;
 * DESIGN.md, Asking for more time on a task), against a real Postgres built
 * from the migrations, with made-up people: as an obligation's (34b-1), with
 * Ask for more time on tasks; decided by whoever holds Extend tasks' deadlines
 * over it; approved through Extend deadline's own step for a task, its log
 * under whoever approved it with the reason asked with; on the Requests page as
 * the same kind, named for the task.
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

type Role = "ADMIN" | "TEAM_LEADER" | "EMPLOYEE"
const person = (id: string, role: Role, companyId = "c1", asks = true, teamLeaderId: string | null = null) => ({
    user: {
        id, role, companyId, name: `${role} ${id}`, teamLeaderId,
        grants: encodeGrants({ ...BUILT_IN_GRANTS[role], ...(asks ? { "tasks.ask_time": "OWN" as const } : {}) }),
    },
})
const AMAL = person("a1", "ADMIN")
const TAREK = person("t1", "TEAM_LEADER")
const EHAB = person("e1", "EMPLOYEE", "c1", true, "t1")
const EMAN = person("e2", "EMPLOYEE")
const EHAB_WITHOUT = person("e1", "EMPLOYEE", "c1", false, "t1")
const XENA = person("x1", "ADMIN", "c2")
// Holding only the obligations' permission asks nothing of a task.
const EHAB_OBLIGATIONS_ONLY = { user: { ...EHAB.user, grants: encodeGrants({ ...BUILT_IN_GRANTS.EMPLOYEE, "obligations.ask_time": "OWN" }) } }
const without = (who: { user: object }) => ({ user: { ...who.user, featureAccess: serializeAccess({ unrestricted: false, bundles: new Set() }) } })
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000)
const cairoDay = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(at)
const cairoClock = (at: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at)

describe.skipIf(!ADMIN_URL)("asking for more time on a task, in Postgres", () => {
    const dbName = `task_time_request_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let Requests: typeof import("@/lib/services/deadline-request.service").DeadlineRequestService
    let Tasks: typeof import("@/lib/services/task.service").TaskService
    let feed: typeof import("@/lib/requests/feed")

    const put = async (id: string, deadline: Date, status = "IN_PROGRESS", people = ["e1", "e2"]) => {
        await db.query(`DELETE FROM "DeadlineRequest" WHERE "taskId" = $1`, [id])
        await db.query(`DELETE FROM "Notification" WHERE "relatedId" = $1`, [id])
        await db.query(`DELETE FROM "AuditLog" WHERE "entityId" = $1`, [id])
        await db.query(`DELETE FROM "Task" WHERE id = $1`, [id])
        await db.query(
            `INSERT INTO "Task"(id, title, description, status, deadline, "companyId", comments, "updatedAt") VALUES ($1, $1, 'Made up', $3, $2, 'c1', '[]', now())`,
            [id, deadline, status])
        for (const p of people) await db.query(`INSERT INTO "_MultipleAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }
    const requestOf = async (id: string) => (await db.query(
        `SELECT status, days, reason, "userId", "taskId", "obligationId", "decidedById", "rejectionReason", "extendedTo", "withdrawnAt" FROM "DeadlineRequest" WHERE id = $1`, [id])).rows[0]
    const taskOf = async (id: string) => (await db.query(`SELECT deadline, "extendedTo", status, comments FROM "Task" WHERE id = $1`, [id])).rows[0]
    const told = async (relatedId: string) => (await db.query(
        `SELECT "userId", "messageKey", "messageParams" AS params FROM "Notification" WHERE "relatedId" = $1 ORDER BY "userId", "messageKey"`, [relatedId])).rows
    const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return e.message } }
    const ask = (id: string, who: { user: object } = EHAB, days: unknown = 3, reason: unknown = "Waiting on the supplier") =>
        Requests.askTask(id, { days, reason }, who as never)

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
        Requests = (await import("@/lib/services/deadline-request.service")).DeadlineRequestService
        Tasks = (await import("@/lib/services/task.service")).TaskService
        feed = await import("@/lib/requests/feed")
    }, 180_000)

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    describe("asking", () => {
        it("is its person's, past the date that counts: waiting, on the task; whoever may extend it is told, never whoever asked", async () => {
            await put("asked", inDays(-1))
            const { id } = await ask("asked", EHAB, 4, "  Waiting on the supplier  ")
            expect(await requestOf(id)).toMatchObject({ status: "PENDING", days: 4, reason: "Waiting on the supplier", userId: "e1", taskId: "asked", obligationId: null })
            // Amal holds Extend tasks' deadlines for the company; Tarek for his team, Ehab's.
            const notes = await told(id)
            expect(notes.map(n => `${n.userId} ${n.messageKey}`)).toEqual(["a1 notice_more_time_asked", "t1 notice_more_time_asked"])
            expect(notes[0].params).toMatchObject({ name: "EMPLOYEE e1", title: "asked" })
        })

        it("tells whoever holds Extend tasks' deadlines, not whoever holds only the obligations'", async () => {
            // Tarek's role, for this test, holds Extend obligations' deadlines but not the tasks'.
            const grant = (await db.query(`SELECT g."roleId", g.scope FROM "RoleGrant" g JOIN "User" u ON u."roleId" = g."roleId" WHERE u.id = 't1' AND g.permission = 'tasks.extend'`)).rows[0]
            expect(grant).toBeTruthy()
            await db.query(`DELETE FROM "RoleGrant" WHERE "roleId" = $1 AND permission = 'tasks.extend'`, [grant.roleId])
            try {
                expect((await db.query(`SELECT count(*)::int AS n FROM "RoleGrant" WHERE "roleId" = $1 AND permission = 'obligations.extend'`, [grant.roleId])).rows[0].n).toBe(1)
                await put("told-by-tasks", inDays(-1), "IN_PROGRESS", ["e1"])
                const { id } = await ask("told-by-tasks")
                expect((await told(id)).map(n => n.userId)).toEqual(["a1"])
            } finally {
                await db.query(`INSERT INTO "RoleGrant"("roleId", permission, scope) VALUES ($1, 'tasks.extend', $2)`, [grant.roleId, grant.scope])
            }
        })

        it("is for whoever holds Ask for more time on tasks, on their own, in their company, with the Tasks module", async () => {
            await put("not-theirs", inDays(-1), "IN_PROGRESS", ["e1"])
            expect(await refusal(ask("not-theirs", EHAB_WITHOUT))).toBe("ACCESS_DENIED")
            expect(await refusal(ask("not-theirs", EHAB_OBLIGATIONS_ONLY))).toBe("ACCESS_DENIED")
            expect(await refusal(ask("not-theirs", EMAN))).toBe("ACCESS_DENIED")
            expect(await refusal(ask("not-theirs", without(EHAB)))).toBe("ACCESS_DENIED")
            await put("elsewhere", inDays(-1), "IN_PROGRESS", ["x1"])
            const xenaAsks = { user: { ...XENA.user, grants: encodeGrants({ ...BUILT_IN_GRANTS.ADMIN, "tasks.ask_time": "OWN" }) } }
            expect(await refusal(ask("elsewhere", xenaAsks))).toBe("ACCESS_DENIED")
            expect(await refusal(ask("missing"))).toBe("TASK_NOT_FOUND")
            expect((await db.query(`SELECT count(*)::int AS n FROM "DeadlineRequest" WHERE "taskId" IN ('not-theirs', 'elsewhere')`)).rows[0].n).toBe(0)
        })

        it("is once the date that counts has passed, while it's Pending or In progress, in days and words that fit, one at a time", async () => {
            await put("early", inDays(1))
            expect(await refusal(ask("early"))).toBe("NOT_PAST_DEADLINE")
            for (const status of ["PENDING_CONFIRMATION", "APPROVED", "REJECTED", "COMPLETED"]) {
                await put("closed", inDays(-1), status)
                expect(await refusal(ask("closed")), status).toBe("NOT_EXTENDABLE")
            }
            await put("words", inDays(-1))
            expect(await refusal(ask("words", EHAB, 31))).toBe("EXTEND_DAYS_INVALID")
            expect(await refusal(ask("words", EHAB, 3, "  "))).toBe("MORE_TIME_REASON_NEEDED")
            const first = await ask("words")
            expect(await refusal(ask("words"))).toBe("MORE_TIME_ALREADY_ASKED")
            await expect(db.query(`INSERT INTO "DeadlineRequest"(id, "companyId", "userId", "taskId", days, reason, "updatedAt") VALUES ('twin', 'c1', 'e1', 'words', 3, 'Twin', now())`)).rejects.toThrow(/one_waiting_task/)
            await Requests.withdraw(first.id, EHAB as never)
            expect(await refusal(ask("words"))).toBeNull()
        })
    })

    describe("deciding", () => {
        it("approved, extends it as Extend deadline does: from today at its deadline's time, its log under whoever approved it with the reason asked with", async () => {
            const deadline = inDays(-2)
            await put("approve", deadline)
            const { id } = await ask("approve", EHAB, 5, "Waiting on the supplier")
            await db.query(`DELETE FROM "Notification" WHERE "relatedId" = $1`, [id])
            await Requests.decide(id, { approve: true }, AMAL as never)
            const task = await taskOf("approve")
            const to = new Date(task.extendedTo)
            expect(cairoDay(to)).toBe(cairoDay(inDays(5)))
            expect(cairoClock(to)).toBe(cairoClock(deadline))
            expect(new Date(task.deadline).getTime()).toBe(deadline.getTime())
            expect(task.comments).toEqual([expect.objectContaining({ type: "TASK_EXTENDED", authorId: "a1", author: "ADMIN a1", to: to.toISOString(), reason: "Waiting on the supplier" })])
            expect(await requestOf(id)).toMatchObject({ status: "APPROVED", decidedById: "a1" })
            expect(new Date((await requestOf(id)).extendedTo).getTime()).toBe(to.getTime())
            // Whoever asked, by its request, with the date; its other people as Extend deadline tells them.
            expect((await told(id)).map(n => `${n.userId} ${n.messageKey}`)).toEqual(["e1 notice_more_time_approved"])
            expect((await told(id))[0].params).toMatchObject({ title: "approve", date: { date: `${cairoDay(to)}T00:00:00.000Z` } })
            expect((await told("approve")).filter(n => n.messageKey === "notice_task_extended").map(n => n.userId)).toEqual(["e2"])
            const audit = (await db.query(`SELECT "userId", details FROM "AuditLog" WHERE "entityId" = 'approve' AND action = 'EXTEND_TASK'`)).rows
            expect(audit).toHaveLength(1)
            expect(audit[0]).toMatchObject({ userId: "a1", details: { days: 5, reason: "Waiting on the supplier", requestId: id } })
        })

        it("rejected, keeps the reason, and isn't extended", async () => {
            await put("reject", inDays(-1))
            const { id } = await ask("reject")
            await Requests.decide(id, { approve: false, reason: "Not this time" }, AMAL as never)
            expect(await requestOf(id)).toMatchObject({ status: "REJECTED", rejectionReason: "Not this time", extendedTo: null })
            expect((await told(id)).filter(n => n.userId === "e1").map(n => n.messageKey)).toEqual(["notice_more_time_rejected"])
            expect((await taskOf("reject")).extendedTo).toBeNull()
        })

        it("is whoever holds Extend tasks' deadlines over it, a team's reaching the team's, with the Tasks module, never their own", async () => {
            await put("team", inDays(-1), "IN_PROGRESS", ["e1"])
            const ehabs = await ask("team")
            expect(await refusal(Requests.decide(ehabs.id, { approve: false }, EMAN as never))).toBe("ACCESS_DENIED")
            expect(await refusal(Requests.decide(ehabs.id, { approve: false }, XENA as never))).toBe("ACCESS_DENIED")
            expect(await refusal(Requests.decide(ehabs.id, { approve: false }, without(AMAL) as never))).toBe("ACCESS_DENIED")
            expect(await refusal(Requests.withdraw(ehabs.id, without(EHAB) as never))).toBe("ACCESS_DENIED")
            // Holding Extend obligations' deadlines alone decides no task's.
            const obligationsOnly = { user: { ...AMAL.user, grants: encodeGrants({ "obligations.extend": "COMPANY", "obligations.view": "COMPANY" }) } }
            expect(await refusal(Requests.decide(ehabs.id, { approve: false }, obligationsOnly as never))).toBe("ACCESS_DENIED")
            expect(await refusal(Requests.decide(ehabs.id, { approve: true }, TAREK as never))).toBeNull()
            await put("outside", inDays(-1), "IN_PROGRESS", ["e2"])
            const emans = await ask("outside", EMAN)
            expect(await refusal(Requests.decide(emans.id, { approve: true }, TAREK as never))).toBe("ACCESS_DENIED")
            await put("own", inDays(-1), "IN_PROGRESS", ["a1"])
            const amalAsks = { user: { ...AMAL.user, grants: encodeGrants({ ...BUILT_IN_GRANTS.ADMIN, "tasks.ask_time": "OWN" }) } }
            const amals = await ask("own", amalAsks)
            expect(await refusal(Requests.decide(amals.id, { approve: true }, AMAL as never))).toBe("SELF_DECISION_FORBIDDEN")
        })

        it("approved when it can't be extended any more, is refused and still waits", async () => {
            await put("handed", inDays(-1))
            const { id } = await ask("handed")
            await db.query(`UPDATE "Task" SET status = 'PENDING_CONFIRMATION' WHERE id = 'handed'`)
            expect(await refusal(Requests.decide(id, { approve: true }, AMAL as never))).toBe("NOT_EXTENDABLE")
            expect((await requestOf(id)).status).toBe("PENDING")
        })
    })

    describe("Extend deadline, through the same step", () => {
        it("still extends a task, its log under whoever extended it, with no request named", async () => {
            await put("direct", inDays(-1))
            await Tasks.extend("direct", { days: 2, reason: "Rain" }, AMAL as never)
            const task = await taskOf("direct")
            expect(task.extendedTo).not.toBeNull()
            expect(task.comments).toEqual([expect.objectContaining({ type: "TASK_EXTENDED", authorId: "a1", reason: "Rain" })])
            const audit = (await db.query(`SELECT details FROM "AuditLog" WHERE "entityId" = 'direct' AND action = 'EXTEND_TASK'`)).rows
            expect(audit).toHaveLength(1)
            expect(audit[0].details.requestId).toBeUndefined()
        })
    })

    describe("on the Requests page", () => {
        const q = (tab: "mine" | "review", show: "waiting" | "done" = "waiting") =>
            ({ tab, show, kind: "moreTime" as const, search: "", personId: "", companyId: null, page: 1, limit: 50 })
        const rowsFor = async (who: { user: object }, tab: "mine" | "review", show: "waiting" | "done" = "waiting") =>
            (await feed.requestFeed(who.user as never, q(tab, show))).rows.filter(r => r.kind === "moreTime")

        it("is the same kind, named for the task, on Mine and on To review, a team's reaching the team's by the task's people", async () => {
            await db.query(`DELETE FROM "DeadlineRequest"`)
            await put("listed", inDays(-1), "IN_PROGRESS", ["e1"])
            const { id } = await ask("listed", EHAB, 6, "Supplier late")
            const mine = await rowsFor(EHAB, "mine")
            expect(mine.map(r => r.id)).toEqual([id])
            expect(mine[0]).toMatchObject({ what: "listed", detail: "Supplier late", mayWithdraw: true, mayDecide: false })
            expect(mine[0].moreTime).toMatchObject({ days: 6, item: "TASK", itemId: "listed" })
            expect((await rowsFor(AMAL, "review")).map(r => r.id)).toEqual([id])
            expect((await rowsFor(TAREK, "review")).map(r => r.id)).toEqual([id])
            // Eman's, in no team, on a task Ehab is on too: Tarek reaches it by the task's people.
            await put("mixed", inDays(-1), "IN_PROGRESS", ["e1", "e2"])
            const mixed = await ask("mixed", EMAN)
            expect((await rowsFor(TAREK, "review")).map(r => r.id).sort()).toEqual([id, mixed.id].sort())
            await put("outside-list", inDays(-1), "IN_PROGRESS", ["e2"])
            const outside = await ask("outside-list", EMAN)
            expect((await rowsFor(TAREK, "review")).map(r => r.id)).not.toContain(outside.id)
            // Reached by Extend tasks' deadlines, not the obligations': decided by whoever holds the tasks' alone.
            const tasksOnly = { user: { ...AMAL.user, grants: encodeGrants({ "tasks.extend": "COMPANY", "tasks.view": "COMPANY" }) } }
            const tasksOnlyRows = await rowsFor(tasksOnly, "review")
            expect(tasksOnlyRows.map(r => r.id).sort()).toEqual([id, mixed.id, outside.id].sort())
            expect(tasksOnlyRows.every(r => r.mayDecide)).toBe(true)
            const obligationsOnly = { user: { ...AMAL.user, grants: encodeGrants({ "obligations.extend": "COMPANY", "obligations.view": "COMPANY" }) } }
            expect(await rowsFor(obligationsOnly, "review")).toEqual([])
            // Without the Tasks module, none.
            expect(await rowsFor(without(EHAB), "mine")).toEqual([])
            expect(await rowsFor(without(AMAL), "review")).toEqual([])
        })
    })
})

import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "./permissions/test-actors"
import { BUILT_IN_GRANTS } from "./permissions/built-in"
import { encodeGrants } from "./permissions/grants"
import { serializeAccess } from "./features/bundles"

/**
 * Asking for more time on an obligation (LATER_CHANGES_PLAN.md §7.34, 34b-1;
 * DESIGN.md, Asking for more time on an obligation), against a real Postgres
 * built from the migrations, with made-up people:
 * - its person, holding Ask for more time on obligations, asks once its
 *   deadline has passed while it's Pending or In progress, 1 to 30 days, with
 *   a reason; one waiting at a time; whoever may extend it is told;
 * - whoever asked may withdraw it while it waits;
 * - whoever holds Extend obligations' deadlines over it decides it, never
 *   their own: approving extends it as Extend deadline does, from the day it's
 *   approved, and tells whoever asked by when; rejecting keeps the reason;
 *   decided once;
 * - the Requests page lists it on Mine for whoever asked, and on To review for
 *   whoever may decide it, a team's reaching the team's.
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

const person = (id: string, role: "ADMIN" | "TEAM_LEADER" | "EMPLOYEE", companyId = "c1", asks = true, teamLeaderId: string | null = null) => ({
    user: {
        id, role, companyId, name: `${role} ${id}`, teamLeaderId,
        grants: encodeGrants({ ...BUILT_IN_GRANTS[role], ...(asks ? { "obligations.ask_time": "OWN" as const } : {}) }),
    },
})
const AMAL = person("a1", "ADMIN")
const TAREK = person("t1", "TEAM_LEADER")
const EHAB = person("e1", "EMPLOYEE", "c1", true, "t1")
const EMAN = person("e2", "EMPLOYEE")
const EHAB_WITHOUT = person("e1", "EMPLOYEE", "c1", false, "t1")
const XENA = { user: withGrants({ id: "x1", role: "ADMIN", companyId: "c2", name: "ADMIN x1" }) }
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000)
const cairoDay = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(at)
const cairoClock = (at: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at)

describe.skipIf(!ADMIN_URL)("asking for more time on an obligation, in Postgres", () => {
    const dbName = `deadline_request_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let Requests: typeof import("@/lib/services/deadline-request.service").DeadlineRequestService
    let feed: typeof import("@/lib/requests/feed")

    const put = async (id: string, deadline: Date, status = "IN_PROGRESS", people = ["e1", "e2"]) => {
        await db.query(`DELETE FROM "DeadlineRequest" WHERE "obligationId" = $1`, [id])
        await db.query(`DELETE FROM "Notification" WHERE "relatedId" = $1`, [id])
        await db.query(`DELETE FROM "AuditLog" WHERE "entityId" = $1`, [id])
        await db.query(`DELETE FROM "Obligation" WHERE id = $1`, [id])
        await db.query(
            `INSERT INTO "Obligation"(id, title, description, recurrence, deadline, status, "companyId", "createdById", difficulty, "updatedAt") VALUES ($1, $1, 'Made up', 'ONE_TIME', $2, $3, 'c1', 'a1', 0, now())`,
            [id, deadline, status])
        for (const p of people) await db.query(`INSERT INTO "_ObligationAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }
    const requestOf = async (id: string) => (await db.query(
        `SELECT status, days, reason, "userId", "decidedById", "decidedAt", "rejectionReason", "extendedTo", "withdrawnAt" FROM "DeadlineRequest" WHERE id = $1`, [id])).rows[0]
    const obligationOf = async (id: string) => (await db.query(`SELECT deadline, "extendedTo", status FROM "Obligation" WHERE id = $1`, [id])).rows[0]
    const told = async (relatedId: string) => (await db.query(
        `SELECT "userId", "messageKey", "messageParams" AS params FROM "Notification" WHERE "relatedId" = $1 ORDER BY "userId", "messageKey"`, [relatedId])).rows
    const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return e.message } }
    const ask = (id: string, who = EHAB, days: unknown = 3, reason: unknown = "Waiting on the bank's papers") => Requests.ask(id, { days, reason }, who as never)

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

    it("has Row Level Security on, as every table", async () => {
        const rls = (await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname = 'DeadlineRequest'`)).rows[0]
        expect(rls.relrowsecurity).toBe(true)
    })

    describe("asking", () => {
        it("is its person's, past the date that counts: waiting, with the days and the reason; whoever may extend it is told", async () => {
            await put("asked", inDays(-1))
            const { id } = await ask("asked", EHAB, 4, "  Waiting on the bank's papers  ")
            expect(await requestOf(id)).toMatchObject({ status: "PENDING", days: 4, reason: "Waiting on the bank's papers", userId: "e1", decidedById: null })
            // Amal holds Extend for the company; Tarek for his team, Ehab's.
            const notes = await told(id)
            expect(notes.map(n => `${n.userId} ${n.messageKey}`)).toEqual(["a1 notice_more_time_asked", "t1 notice_more_time_asked"])
            // Named as their session names them, as a hand-in's notice does.
            expect(notes[0].params).toMatchObject({ name: "EMPLOYEE e1", title: "asked" })
        })

        it("tells whoever holds Extend obligations' deadlines over it, not whoever only approves it, nor whoever asked", async () => {
            // A Team Leader on it with their own team's person: asking, they aren't told of their own.
            await put("leader-asks", inDays(-1), "IN_PROGRESS", ["t1", "e1"])
            const tarekAsks = { user: { ...TAREK.user, grants: encodeGrants({ ...BUILT_IN_GRANTS.TEAM_LEADER, "obligations.ask_time": "OWN" }) } }
            const led = await ask("leader-asks", tarekAsks as never)
            expect((await told(led.id)).map(n => n.userId)).toEqual(["a1"])
            // Without Extend, Tarek, who still approves his team's, isn't told of Ehab's.
            const grant = (await db.query(`SELECT g."roleId", g.scope FROM "RoleGrant" g JOIN "User" u ON u."roleId" = g."roleId" WHERE u.id = 't1' AND g.permission = 'obligations.extend'`)).rows[0]
            expect(grant).toBeTruthy()
            await db.query(`DELETE FROM "RoleGrant" WHERE "roleId" = $1 AND permission = 'obligations.extend'`, [grant.roleId])
            try {
                expect((await db.query(`SELECT count(*)::int AS n FROM "RoleGrant" WHERE "roleId" = $1 AND permission = 'obligations.approve'`, [grant.roleId])).rows[0].n).toBe(1)
                await put("approver-only", inDays(-1), "IN_PROGRESS", ["e1"])
                const asked = await ask("approver-only")
                expect((await told(asked.id)).map(n => n.userId)).toEqual(["a1"])
            } finally {
                await db.query(`INSERT INTO "RoleGrant"("roleId", permission, scope) VALUES ($1, 'obligations.extend', $2)`, [grant.roleId, grant.scope])
            }
        })

        it("tells an extender who's on it too, only not whoever asked", async () => {
            await put("co-assigned", inDays(-1), "IN_PROGRESS", ["a1", "e2"])
            const asked = await ask("co-assigned", EMAN)
            expect((await told(asked.id)).map(n => n.userId)).toEqual(["a1"])
        })

        it("is for whoever holds Ask for more time on obligations, on their own, in their company", async () => {
            await put("not-theirs", inDays(-1), "IN_PROGRESS", ["e1"])
            expect(await refusal(ask("not-theirs", EHAB_WITHOUT))).toBe("ACCESS_DENIED")
            expect(await refusal(ask("not-theirs", EMAN))).toBe("ACCESS_DENIED")
            expect(await refusal(ask("not-theirs", XENA as never))).toBe("ACCESS_DENIED")
            expect(await refusal(ask("missing"))).toBe("OBLIGATION_NOT_FOUND")
            // Another company's person, holding it, on one of this company's: refused all the same.
            await put("elsewhere", inDays(-1), "IN_PROGRESS", ["x1"])
            const xenaAsks = { user: { ...XENA.user, grants: encodeGrants({ ...BUILT_IN_GRANTS.ADMIN, "obligations.ask_time": "OWN" }) } }
            expect(await refusal(ask("elsewhere", xenaAsks as never))).toBe("ACCESS_DENIED")
            expect((await db.query(`SELECT count(*)::int AS n FROM "DeadlineRequest"`)).rows[0].n).toBeGreaterThanOrEqual(0)
            expect((await db.query(`SELECT count(*)::int AS n FROM "DeadlineRequest" WHERE "obligationId" = 'not-theirs'`)).rows[0].n).toBe(0)
        })

        it("is once the date that counts has passed, while it's Pending or In progress", async () => {
            await put("early", inDays(1))
            expect(await refusal(ask("early"))).toBe("NOT_PAST_DEADLINE")
            await db.query(`UPDATE "Obligation" SET deadline = $1, "extendedTo" = $2 WHERE id = 'early'`, [inDays(-3), inDays(1)])
            expect(await refusal(ask("early"))).toBe("NOT_PAST_DEADLINE")
            for (const status of ["PENDING_CONFIRMATION", "APPROVED", "REJECTED", "COMPLETED"]) {
                await put("closed", inDays(-1), status)
                expect(await refusal(ask("closed")), status).toBe("NOT_EXTENDABLE")
            }
            await put("pending", inDays(-1), "PENDING")
            expect(await refusal(ask("pending"))).toBeNull()
        })

        it("asks for whole days from 1 to 30, with a reason of up to 500 characters", async () => {
            await put("words", inDays(-1))
            for (const days of [0, 31, 2.5, "three", null]) expect(await refusal(ask("words", EHAB, days)), String(days)).toBe("EXTEND_DAYS_INVALID")
            for (const reason of ["", "   ", null, "x".repeat(501)]) expect(await refusal(ask("words", EHAB, 3, reason)), String(reason)).toBe("MORE_TIME_REASON_NEEDED")
            expect(await refusal(ask("words", EHAB, "30", "x".repeat(500)))).toBeNull()
        })

        it("waits once at a time: a second is refused until the first is withdrawn or decided", async () => {
            await put("once", inDays(-1))
            const first = await ask("once")
            expect(await refusal(ask("once"))).toBe("MORE_TIME_ALREADY_ASKED")
            // Someone else on it may ask too.
            expect(await refusal(ask("once", EMAN))).toBeNull()
            await Requests.withdraw(first.id, EHAB as never)
            expect(await refusal(ask("once"))).toBeNull()
            // Two asked at the same moment: the table keeps one waiting all the same.
            await expect(db.query(`INSERT INTO "DeadlineRequest"(id, "companyId", "userId", "obligationId", days, reason, "updatedAt") VALUES ('twin', 'c1', 'e1', 'once', 3, 'Twin', now())`)).rejects.toThrow(/one_waiting_obligation/)
        })
    })

    describe("without Obligations", () => {
        const without = (who: { user: object }) => ({ user: { ...who.user, featureAccess: serializeAccess({ unrestricted: false, bundles: new Set() }) } })
        it("isn't decided nor withdrawn", async () => {
            await put("no-module-decide", inDays(-1), "IN_PROGRESS", ["e1"])
            const { id } = await ask("no-module-decide")
            expect(await refusal(Requests.decide(id, { approve: true }, without(AMAL) as never))).toBe("ACCESS_DENIED")
            expect(await refusal(Requests.withdraw(id, without(EHAB) as never))).toBe("ACCESS_DENIED")
            expect((await requestOf(id)).status).toBe("PENDING")
            expect((await obligationOf("no-module-decide")).extendedTo).toBeNull()
        })
    })

    describe("withdrawing", () => {
        it("is whoever asked, while it waits", async () => {
            await put("withdraw", inDays(-1))
            const { id } = await ask("withdraw")
            expect(await refusal(Requests.withdraw(id, EMAN as never))).toBe("ACCESS_DENIED")
            await Requests.withdraw(id, EHAB as never)
            const row = await requestOf(id)
            expect(row.status).toBe("WITHDRAWN")
            expect(row.withdrawnAt).not.toBeNull()
            expect(await refusal(Requests.withdraw(id, EHAB as never))).toBe("REQUEST_DECIDED")
        })
    })

    describe("deciding", () => {
        it("approved, extends it from today at its deadline's time, keeps the date, and tells whoever asked by when", async () => {
            const deadline = inDays(-2)
            await put("approve", deadline)
            const { id } = await ask("approve", EHAB, 5, "Waiting on the bank")
            await db.query(`DELETE FROM "Notification" WHERE "relatedId" = $1`, [id])
            await Requests.decide(id, { approve: true }, AMAL as never)
            const ob = await obligationOf("approve")
            const to = new Date(ob.extendedTo)
            expect(cairoDay(to)).toBe(cairoDay(inDays(5)))
            expect(cairoClock(to)).toBe(cairoClock(deadline))
            expect(new Date(ob.deadline).getTime()).toBe(deadline.getTime())
            const row = await requestOf(id)
            expect(row).toMatchObject({ status: "APPROVED", decidedById: "a1" })
            expect(new Date(row.extendedTo).getTime()).toBe(to.getTime())
            expect((await told(id)).map(n => `${n.userId} ${n.messageKey}`)).toEqual(["e1 notice_more_time_approved"])
            expect((await told(id))[0].params).toMatchObject({ title: "approve", date: { date: `${cairoDay(to)}T00:00:00.000Z` } })
            // Its other people, as Extend deadline tells them; never whoever decided, nor whoever asked twice.
            expect((await told("approve")).filter(n => n.messageKey === "notice_obligation_extended").map(n => n.userId)).toEqual(["e2"])
            // The audit log keeps it as an extension, with the reason they asked with.
            const audit = (await db.query(`SELECT "userId", details FROM "AuditLog" WHERE "entityId" = 'approve' AND action = 'EXTEND_OBLIGATION'`)).rows
            expect(audit).toHaveLength(1)
            expect(audit[0]).toMatchObject({ userId: "a1", details: { days: 5, reason: "Waiting on the bank", requestId: id } })
        })

        it("rejected, keeps the reason and tells whoever asked, with it or without", async () => {
            await put("reject", inDays(-1))
            const withWhy = await ask("reject")
            await Requests.decide(withWhy.id, { approve: false, reason: "  Not this time  " }, AMAL as never)
            expect(await requestOf(withWhy.id)).toMatchObject({ status: "REJECTED", rejectionReason: "Not this time", decidedById: "a1", extendedTo: null })
            expect((await told(withWhy.id)).filter(n => n.userId === "e1").map(n => n.messageKey)).toEqual(["notice_more_time_rejected"])
            const plain = await ask("reject")
            await Requests.decide(plain.id, { approve: false }, AMAL as never)
            expect(await requestOf(plain.id)).toMatchObject({ status: "REJECTED", rejectionReason: null })
            expect((await told(plain.id)).filter(n => n.userId === "e1").map(n => n.messageKey)).toEqual(["notice_more_time_rejected_plain"])
            expect((await obligationOf("reject")).extendedTo).toBeNull()
            // A rejection's reason up to 500 characters.
            const long = await ask("reject")
            expect(await refusal(Requests.decide(long.id, { approve: false, reason: "x".repeat(501) }, AMAL as never))).toBe("EXTEND_REASON_TOO_LONG")
            expect((await requestOf(long.id)).status).toBe("PENDING")
        })

        it("approved, tells the new date as the company's calendar reads it, not UTC's", async () => {
            // Due at 00:30 in Cairo, which is still the day before in UTC.
            const deadline = (await db.query(`SELECT ((date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') - interval '1 day' + interval '30 minutes') AT TIME ZONE 'Africa/Cairo') AS at`)).rows[0].at as Date
            await put("midnight", deadline)
            const { id } = await ask("midnight", EHAB, 2)
            await Requests.decide(id, { approve: true }, AMAL as never)
            const to = new Date((await obligationOf("midnight")).extendedTo)
            expect(cairoClock(to)).toBe("00:30")
            expect((await told(id)).find(n => n.userId === "e1")!.params).toMatchObject({ date: { date: `${cairoDay(to)}T00:00:00.000Z` } })
        })

        it("is decided once", async () => {
            await put("twice", inDays(-1))
            const { id } = await ask("twice")
            await Requests.decide(id, { approve: false }, AMAL as never)
            expect(await refusal(Requests.decide(id, { approve: true }, AMAL as never))).toBe("REQUEST_DECIDED")
            expect((await obligationOf("twice")).extendedTo).toBeNull()
            // Approved, approving it again says it's decided, not that its deadline hasn't passed.
            const again = await ask("twice")
            await Requests.decide(again.id, { approve: true }, AMAL as never)
            expect(await refusal(Requests.decide(again.id, { approve: true }, TAREK as never))).toBe("REQUEST_DECIDED")
        })

        it("is whoever holds Extend obligations' deadlines over it, a team's reaching the team's, never their own", async () => {
            await put("team", inDays(-1), "IN_PROGRESS", ["e1"])
            const ehabs = await ask("team")
            expect(await refusal(Requests.decide(ehabs.id, { approve: false }, EMAN as never))).toBe("ACCESS_DENIED")
            expect(await refusal(Requests.decide(ehabs.id, { approve: false }, XENA as never))).toBe("ACCESS_DENIED")
            expect(await refusal(Requests.decide(ehabs.id, { approve: true }, TAREK as never))).toBeNull()
            await put("outside", inDays(-1), "IN_PROGRESS", ["e2"])
            const emans = await ask("outside", EMAN)
            expect(await refusal(Requests.decide(emans.id, { approve: true }, TAREK as never))).toBe("ACCESS_DENIED")
            expect(await refusal(Requests.decide("missing", { approve: true }, AMAL as never))).toBe("REQUEST_NOT_FOUND")
            // Amal's own, on hers.
            await put("own", inDays(-1), "IN_PROGRESS", ["a1"])
            const amals = await Requests.ask("own", { days: 2, reason: "Mine" }, { user: { ...AMAL.user, grants: encodeGrants({ ...BUILT_IN_GRANTS.ADMIN, "obligations.ask_time": "OWN" }) } } as never)
            expect(await refusal(Requests.decide(amals.id, { approve: true }, AMAL as never))).toBe("SELF_DECISION_FORBIDDEN")
        })

        it("approved when it can't be extended any more, is refused and still waits", async () => {
            await put("handed", inDays(-1))
            const { id } = await ask("handed")
            await db.query(`UPDATE "Obligation" SET status = 'PENDING_CONFIRMATION' WHERE id = 'handed'`)
            expect(await refusal(Requests.decide(id, { approve: true }, AMAL as never))).toBe("NOT_EXTENDABLE")
            expect((await requestOf(id)).status).toBe("PENDING")
            await db.query(`UPDATE "Obligation" SET status = 'IN_PROGRESS', "extendedTo" = $1 WHERE id = 'handed'`, [inDays(2)])
            expect(await refusal(Requests.decide(id, { approve: true }, AMAL as never))).toBe("NOT_PAST_DEADLINE")
            // It may still be rejected.
            expect(await refusal(Requests.decide(id, { approve: false }, AMAL as never))).toBeNull()
        })
    })

    describe("on the Requests page", () => {
        const q = (tab: "mine" | "review", show: "waiting" | "done" = "waiting") =>
            ({ tab, show, kind: "moreTime" as const, search: "", personId: "", companyId: null, page: 1, limit: 50 })
        const rowsFor = async (who: { user: object }, tab: "mine" | "review", show: "waiting" | "done" = "waiting") =>
            (await feed.requestFeed(who.user as never, q(tab, show))).rows.filter(r => r.kind === "moreTime")

        it("is on Mine for whoever asked, withdrawable while it waits, with the obligation, the days and the reason", async () => {
            await db.query(`DELETE FROM "DeadlineRequest"`)
            await put("listed", inDays(-1), "IN_PROGRESS", ["e1"])
            const { id } = await ask("listed", EHAB, 6, "Bank papers")
            const mine = await rowsFor(EHAB, "mine")
            expect(mine.map(r => r.id)).toEqual([id])
            expect(mine[0]).toMatchObject({ what: "listed", detail: "Bank papers", status: "PENDING", mayWithdraw: true, mayDecide: false })
            expect(mine[0].moreTime).toMatchObject({ days: 6, item: "OBLIGATION", itemId: "listed", extendedTo: null })
            expect(await rowsFor(EMAN, "mine")).toEqual([])
        })

        it("isn't listed for a company without Obligations", async () => {
            await db.query(`DELETE FROM "DeadlineRequest"`)
            await put("no-module", inDays(-1), "IN_PROGRESS", ["e1"])
            await ask("no-module")
            const without = (who: { user: object }) => ({ user: { ...who.user, featureAccess: serializeAccess({ unrestricted: false, bundles: new Set()}) } })
            expect(await rowsFor(EHAB, "mine")).toHaveLength(1)
            expect(await rowsFor(without(EHAB), "mine")).toEqual([])
            expect(await rowsFor(without(AMAL), "review")).toEqual([])
        })

        it("is on To review for whoever may decide it, a team's reaching the team's, and Done once decided", async () => {
            await db.query(`DELETE FROM "DeadlineRequest"`)
            await put("review-e1", inDays(-1), "IN_PROGRESS", ["e1"])
            await put("review-e2", inDays(-1), "IN_PROGRESS", ["e2"])
            const ehabs = await ask("review-e1")
            const emans = await ask("review-e2", EMAN)
            expect((await rowsFor(AMAL, "review")).map(r => r.id).sort()).toEqual([ehabs.id, emans.id].sort())
            expect((await rowsFor(AMAL, "review")).every(r => r.mayDecide && !r.mayWithdraw)).toBe(true)
            expect((await rowsFor(TAREK, "review")).map(r => r.id)).toEqual([ehabs.id])
            expect(feed.tabsFor(EMAN.user as never).review).toBe(false)
            await Requests.decide(ehabs.id, { approve: true }, AMAL as never)
            expect((await rowsFor(AMAL, "review", "done")).map(r => r.id)).toEqual([ehabs.id])
            const done = (await rowsFor(EHAB, "mine", "done"))[0]
            expect(done).toMatchObject({ status: "APPROVED", mayWithdraw: false })
            expect(done.moreTime!.extendedTo).not.toBeNull()
            // A team's reaches a request by the obligation's people, as deciding does: Eman, in no team, asks on one Ehab is on too.
            await put("review-mixed", inDays(-1), "IN_PROGRESS", ["e1", "e2"])
            const mixed = await ask("review-mixed", EMAN)
            expect((await rowsFor(TAREK, "review")).map(r => r.id)).toContain(mixed.id)
            expect((await rowsFor(TAREK, "review")).find(r => r.id === mixed.id)!.mayDecide).toBe(true)
            expect(await refusal(Requests.decide(mixed.id, { approve: false }, TAREK as never))).toBeNull()
            // Whoever may decide others' doesn't see their own there, nor decide it on Mine.
            await put("review-a1", inDays(-1), "IN_PROGRESS", ["a1"])
            const amalAsks = { user: { ...AMAL.user, grants: encodeGrants({ ...BUILT_IN_GRANTS.ADMIN, "obligations.ask_time": "OWN" }) } }
            const amals = await ask("review-a1", amalAsks as never)
            expect((await rowsFor(amalAsks, "review")).map(r => r.id)).not.toContain(amals.id)
            expect((await rowsFor(amalAsks, "mine"))[0]).toMatchObject({ id: amals.id, mayDecide: false, mayWithdraw: true })
            await Requests.withdraw(amals.id, amalAsks as never)
            // Counted on the side bar while it waits.
            expect(await feed.waitingForReview(AMAL.user as never)).toBe(1)
        })
    })
})

import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "./permissions/test-actors"
import { nextOccurrence } from "./recurrence"

/**
 * Obligations' repeats, who's told, and Home (LATER_CHANGES_PLAN.md §7.33,
 * 33a; DESIGN.md, Obligations: repeats, who's told, and Home), against a
 * real Postgres built from the migrations, with made-up people: the next one
 * is made at the last one's deadline, whatever its status, once, linked to
 * the one it was made from; the people on one are told it's given, that
 * they're added or taken off, and that it's deleted; whoever may approve it
 * is told it's handed in; and Home counts the ones waiting for approval
 * within reach and lists one's open ones only.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

// Amal and Adel are the company's Admins; Tarek leads Ehab and Eman, Tamer
// leads Essam; Omar is another company's Admin.
const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt", timezone) VALUES ('c1', 'One', now(), 'Africa/Cairo'), ('c2', 'Two', now(), 'Africa/Cairo');
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'),
 ('a2', 'a2@x', 'p', 'Adel', 'One', 'ADMIN', 2026, 'a2', 'c1'),
 ('t1', 't1@x', 'p', 'Tarek', 'One', 'TEAM_LEADER', 2026, 't1', 'c1'),
 ('t2', 't2@x', 'p', 'Tamer', 'One', 'TEAM_LEADER', 2026, 't2', 'c1'),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1'),
 ('e2', 'e2@x', 'p', 'Eman', 'One', 'EMPLOYEE', 2026, 'e2', 'c1'),
 ('e3', 'e3@x', 'p', 'Essam', 'One', 'EMPLOYEE', 2026, 'e3', 'c1'),
 ('o1', 'o1@x', 'p', 'Omar', 'Two', 'ADMIN', 2026, 'o1', 'c2');
UPDATE "User" SET "teamLeaderId" = 't1' WHERE id IN ('e1', 'e2');
UPDATE "User" SET "teamLeaderId" = 't2' WHERE id = 'e3';
INSERT INTO "SuperAdmin"(id, email, password, "firstName", "lastName", username, "updatedAt") VALUES ('sa', 'sa@x', 'p', 'Sam', 'Admin', 'sa', now());
`

const as = (id: string, role: string, companyId: string | null = "c1") => ({ user: withGrants({ id, role, companyId, name: `${role} ${id}` }) })
const AMAL = as("a1", "ADMIN")
const ADEL = as("a2", "ADMIN")
const TAREK = as("t1", "TEAM_LEADER")
const TAMER = as("t2", "TEAM_LEADER")
const EHAB = as("e1", "EMPLOYEE")
const OMAR = as("o1", "ADMIN", "c2")

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000)

describe.skipIf(!ADMIN_URL)("obligations' repeats, who's told, and Home, in Postgres", () => {
    const dbName = `obligations_33a_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let Obligations: typeof import("@/lib/services/obligation.service").ObligationService

    // An obligation as the overnight run finds it, written straight to the table.
    const put = async (id: string, o: { recurrence: string; status: string; deadline: Date; people: string[]; title?: string; createdById?: string | null }) => {
        await db.query(
            `INSERT INTO "Obligation"(id, title, description, recurrence, deadline, status, "companyId", "createdById", difficulty, "updatedAt") VALUES ($1, $2, 'Made up', $3, $4, $5, 'c1', $6, 2, now())`,
            [id, o.title ?? id, o.recurrence, o.deadline, o.status, o.createdById ?? null])
        for (const p of o.people) await db.query(`INSERT INTO "_ObligationAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }
    const nextOf = async (id: string) => (await db.query(
        `SELECT o.id, o.title, o.status, o.deadline, o."createdById", o.difficulty, array_agg(a."B" ORDER BY a."B") AS people
         FROM "Obligation" o LEFT JOIN "_ObligationAssignees" a ON a."A" = o.id WHERE o."repeatOfId" = $1 GROUP BY o.id`, [id])).rows
    const titled = async (title: string) => Number((await db.query(`SELECT count(*) FROM "Obligation" WHERE title = $1`, [title])).rows[0].count)
    // Who's told, of one obligation or of a key, as "person key".
    const told = async (relatedId: string) => (await db.query(
        `SELECT "userId", type, "messageKey" FROM "Notification" WHERE "relatedId" = $1 ORDER BY "userId", "messageKey"`, [relatedId])).rows.map(r => `${r.userId} ${r.type} ${r.messageKey}`)
    const toldOf = async (messageKey: string) => (await db.query(
        `SELECT "userId", "relatedId", "messageParams" AS params FROM "Notification" WHERE "messageKey" = $1 ORDER BY "userId"`, [messageKey])).rows
    const clean = async () => {
        await db.query(`DELETE FROM "Notification"`)
        await db.query(`DELETE FROM "Obligation"`)
    }
    const made = (title: string, people: string[]) => ({ title, description: "A made-up obligation", assigneeIds: people, deadline: inDays(5).toISOString(), recurrence: "ONE_TIME", difficulty: 1 }) as never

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

    it("makes the next one at the last one's deadline, whatever its status, archived ones left out", async () => {
        await clean()
        const past = inDays(-1)
        await put("waiting", { recurrence: "MONTHLY", status: "PENDING_CONFIRMATION", deadline: past, people: ["e1", "e2"], createdById: "a1" })
        await put("rejected", { recurrence: "WEEKLY", status: "REJECTED", deadline: past, people: ["e3"], createdById: "t2" })
        await put("untouched", { recurrence: "DAILY", status: "PENDING", deadline: past, people: ["e1"] })
        await put("approved", { recurrence: "MONTHLY", status: "AWAITING_RATING", deadline: past, people: ["e2"], createdById: "a2" })
        await put("finished early", { recurrence: "MONTHLY", status: "COMPLETED", deadline: inDays(2), people: ["e1"] })
        await put("archived", { recurrence: "MONTHLY", status: "ARCHIVED", deadline: past, people: ["e1"] })
        await put("once", { recurrence: "ONE_TIME", status: "PENDING", deadline: past, people: ["e1"] })

        const results = await Obligations.processRecurrentObligations()
        expect(results.map(r => r.originalId).sort()).toEqual(["approved", "rejected", "untouched", "waiting"])

        // A new one, the old one left as it was: its people, who assigned it, the next deadline.
        const [next] = await nextOf("waiting")
        expect(next).toMatchObject({ title: "waiting", status: "PENDING", createdById: "a1", difficulty: 2, people: ["e1", "e2"] })
        expect(next.deadline.getTime()).toBe(nextOccurrence(past, "MONTHLY")!.getTime())
        expect((await nextOf("rejected"))[0]).toMatchObject({ status: "PENDING", createdById: "t2", people: ["e3"] })
        expect((await nextOf("untouched"))[0]).toMatchObject({ createdById: null, people: ["e1"] })
        expect((await db.query(`SELECT status FROM "Obligation" WHERE id = 'waiting'`)).rows[0].status).toBe("PENDING_CONFIRMATION")
        for (const id of ["finished early", "archived", "once"]) expect(await nextOf(id), id).toEqual([])

        // Its people are told it's theirs.
        expect(await told(next.id)).toEqual(["e1 OBLIGATION_ASSIGNED notice_obligation_given", "e2 OBLIGATION_ASSIGNED notice_obligation_given"])
    })

    it("makes one next per obligation, once, whatever its title becomes", async () => {
        await clean()
        const past = inDays(-1)
        await put("filing", { recurrence: "MONTHLY", status: "PENDING", deadline: past, people: ["e1"] })
        await Obligations.processRecurrentObligations()
        const [next] = await nextOf("filing")
        await db.query(`UPDATE "Obligation" SET title = 'Filing, renamed' WHERE id = $1`, [next.id])
        const { stillToRecur } = await import("@/lib/services/obligation.service")
        expect(await stillToRecur(prisma, {}, new Date())).toEqual([])
        expect(await Obligations.processRecurrentObligations()).toEqual([])
        expect(await nextOf("filing")).toHaveLength(1)
        expect(await titled("filing")).toBe(1)

        // The next one, past its own deadline too, makes its own next, once.
        await db.query(`UPDATE "Obligation" SET deadline = $2 WHERE id = $1`, [next.id, past])
        expect((await Obligations.processRecurrentObligations()).map(r => r.originalId)).toEqual([next.id])
        expect(await Obligations.processRecurrentObligations()).toEqual([])
    })

    it.each(["single", "future", "weekly"] as const)("uses an edit saved while the overnight run is waiting (%s)", async (edit) => {
        await clean()
        const past = inDays(-2)
        await put("edited", { recurrence: "DAILY", status: "PENDING", deadline: past, people: ["e1"] })
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        const editor = new Client({ connectionString: url.toString() })
        await editor.connect()
        let processing: ReturnType<typeof Obligations.processRecurrentObligations> | undefined
        try {
            await editor.query("BEGIN")
            await editor.query(`SELECT id FROM "Obligation" WHERE id = 'edited' FOR UPDATE`)
            await editor.query(`UPDATE "Obligation" SET title = 'Updated title', recurrence = $1, deadline = $2 WHERE id = 'edited'`, [
                edit === "single" ? "ONE_TIME" : "WEEKLY",
                edit === "future" ? inDays(2) : past,
            ])
            processing = Obligations.processRecurrentObligations()
            await expect.poll(async () => {
                const { rows } = await db.query(`SELECT EXISTS (
                    SELECT 1 FROM pg_stat_activity
                    WHERE datname = current_database() AND wait_event_type = 'Lock'
                      AND query LIKE '%FOR NO KEY UPDATE%'
                ) AS waiting`)
                return rows[0].waiting
            }).toBe(true)
            await editor.query("COMMIT")

            const results = await processing
            const next = await nextOf("edited")
            if (edit === "weekly") {
                expect(next).toHaveLength(1)
                expect(next[0]).toMatchObject({ title: "Updated title", deadline: nextOccurrence(past, "WEEKLY") })
                expect(results).toEqual([{ originalId: "edited", nextId: next[0].id }])
                expect(await toldOf("notice_obligation_given")).toMatchObject([{ relatedId: next[0].id, params: { title: "Updated title" } }])
            } else {
                expect(results).toEqual([])
                expect(next).toEqual([])
                expect(await toldOf("notice_obligation_given")).toEqual([])
            }
        } finally {
            await editor.end()
            await processing
        }
    })

    // A series behind catches up in the same run (LATER_CHANGES_PLAN.md §7.39).
    const series = async (title: string) => (await db.query(
        `SELECT id, deadline, status FROM "Obligation" WHERE title = $1 ORDER BY deadline`, [title])).rows
    it("catches a series that fell behind up to today in one run, each missed one Pending, its people told once", async () => {
        await clean()
        await put("daily behind", { recurrence: "DAILY", status: "PENDING", deadline: inDays(-5), people: ["e1", "e2"], createdById: "a1" })
        const results = await Obligations.processRecurrentObligations()
        const all = await series("daily behind")
        // The five days missed, and the one ahead.
        expect(all).toHaveLength(7)
        const newest = all[all.length - 1]
        expect(newest.deadline.getTime()).toBeGreaterThan(Date.now())
        for (const row of all.slice(1, -1)) expect(row.deadline.getTime()).toBeLessThanOrEqual(Date.now())
        expect(all.slice(1).every(r => r.status === "PENDING")).toBe(true)
        // Each made from the one before it, for the same people.
        for (let i = 1; i < all.length; i++) expect((await nextOf(all[i - 1].id)).map(r => r.id)).toEqual([all[i].id])
        expect((await nextOf(all[3].id))[0]).toMatchObject({ createdById: "a1", people: ["e1", "e2"] })
        // One line per series, and one notice each, on the newest.
        expect(results).toEqual([{ originalId: "daily behind", nextId: newest.id }])
        expect(await toldOf("notice_obligation_given")).toHaveLength(2)
        expect(await told(newest.id)).toEqual(["e1 OBLIGATION_ASSIGNED notice_obligation_given", "e2 OBLIGATION_ASSIGNED notice_obligation_given"])
        // Caught up: nothing more tonight.
        expect(await Obligations.processRecurrentObligations()).toEqual([])
    })

    it("makes at most 31 of a series in one run, the rest on the next", async () => {
        await clean()
        await put("far behind", { recurrence: "DAILY", status: "PENDING", deadline: inDays(-40), people: ["e1"] })
        await Obligations.processRecurrentObligations()
        expect(await series("far behind")).toHaveLength(32)
        await Obligations.processRecurrentObligations()
        const all = await series("far behind")
        expect(all).toHaveLength(42)
        expect(all[all.length - 1].deadline.getTime()).toBeGreaterThan(Date.now())
        expect(await Obligations.processRecurrentObligations()).toEqual([])
    })

    it("matches one made before the link by its title, company and next deadline", async () => {
        await clean()
        const past = inDays(-1)
        await put("old filing", { recurrence: "MONTHLY", status: "COMPLETED", deadline: past, people: ["e1"] })
        await put("old filing's next", { title: "old filing", recurrence: "MONTHLY", status: "PENDING", deadline: nextOccurrence(past, "MONTHLY")!, people: ["e1"] })
        // Another company's of the same title and deadline isn't its next.
        await db.query(`INSERT INTO "Obligation"(id, title, description, recurrence, deadline, status, "companyId", "updatedAt") VALUES ('theirs', 'other filing', 'Made up', 'MONTHLY', $1, 'COMPLETED', 'c1', now())`, [past])
        await db.query(`INSERT INTO "Obligation"(id, title, description, recurrence, deadline, status, "companyId", "updatedAt") VALUES ('theirs next', 'other filing', 'Made up', 'MONTHLY', $1, 'PENDING', 'c2', now())`, [nextOccurrence(past, "MONTHLY")])

        const results = await Obligations.processRecurrentObligations()
        expect(results.map(r => r.originalId)).toEqual(["theirs"])
        expect(await titled("old filing")).toBe(2)
    })

    it("makes none of a stopped one, the next on the date picked for it, and keeps the series' day (§7.86)", async () => {
        await clean()
        const past = inDays(-1), picked = inDays(40)
        await put("stopped", { recurrence: "MONTHLY", status: "APPROVED", deadline: past, people: ["e1"] })
        await put("picked", { recurrence: "MONTHLY", status: "APPROVED", deadline: past, people: ["e1"] })
        await db.query(`UPDATE "Obligation" SET "repeatStoppedAt" = now() WHERE id = 'stopped'`)
        await db.query(`UPDATE "Obligation" SET "nextDeadline" = $1, "repeatBase" = $2, "repeatDay" = 31 WHERE id = 'picked'`, [picked, nextOccurrence(past, "MONTHLY")])
        expect((await Obligations.processRecurrentObligations()).map(r => r.originalId)).toEqual(["picked"])
        const [next] = await nextOf("picked")
        expect(next.deadline.getTime()).toBe(picked.getTime())
        const { rows: [kept] } = await db.query(`SELECT "repeatBase", "repeatDay", "nextDeadline" FROM "Obligation" WHERE id = $1`, [next.id])
        expect(kept).toEqual({ repeatBase: nextOccurrence(past, "MONTHLY"), repeatDay: 31, nextDeadline: null })
    })

    it("stays stopped when its newest is deleted, and isn't made again in the middle (§7.86)", async () => {
        await clean()
        for (const [id, days] of [["first", -62], ["second", -31], ["third", -1]] as const) await put(id, { title: "series", recurrence: "MONTHLY", status: "APPROVED", deadline: inDays(days), people: ["e1"] })
        await db.query(`UPDATE "Obligation" SET "repeatOfId" = 'first' WHERE id = 'second'`)
        await db.query(`UPDATE "Obligation" SET "repeatOfId" = 'second', "repeatStoppedAt" = now() WHERE id = 'third'`)
        await Obligations.delete("second", AMAL)
        expect((await nextOf("first")).map(r => r.id)).toEqual(["third"])
        expect(await Obligations.processRecurrentObligations()).toEqual([])
        await Obligations.delete("third", AMAL)
        expect(await Obligations.processRecurrentObligations()).toEqual([])
        expect(await titled("series")).toBe(1)
    })

    it("still waits for marking an owner on a repeating one finished early, until its next is made", async () => {
        await clean()
        const { stillToRecur } = await import("@/lib/services/obligation.service")
        await put("early", { recurrence: "MONTHLY", status: "COMPLETED", deadline: inDays(2), people: ["e1"] })
        await put("open", { recurrence: "MONTHLY", status: "IN_PROGRESS", deadline: inDays(2), people: ["e1"] })
        await put("gone", { recurrence: "MONTHLY", status: "ARCHIVED", deadline: inDays(-1), people: ["e1"] })
        // For marking an owner: finished ones, before their deadline too; open ones are counted as open.
        expect((await stillToRecur(prisma, { assignees: { some: { id: "e1" } } })).map(r => r.obl.id)).toEqual(["early"])
        // Overnight: none of them yet.
        expect(await Obligations.processRecurrentObligations()).toEqual([])
    })

    it("tells the people on one it's theirs, who's added and taken off, and that it's deleted", async () => {
        await clean()
        const o = await Obligations.create(made("Made-up filing", ["e1", "e2"]), AMAL)
        expect(await told(o.id)).toEqual(["e1 OBLIGATION_ASSIGNED notice_obligation_given", "e2 OBLIGATION_ASSIGNED notice_obligation_given"])
        expect((await toldOf("notice_obligation_given"))[0].params).toEqual({ title: "Made-up filing" })

        await db.query(`DELETE FROM "Notification"`)
        await Obligations.update(o.id, { assigneeIds: ["e2", "e3"] }, AMAL)
        expect(await told(o.id)).toEqual(["e1 OBLIGATION_REMOVED notice_obligation_removed", "e3 OBLIGATION_ASSIGNED notice_obligation_given"])

        // Saved with the same people, or none sent, nobody's told.
        await db.query(`DELETE FROM "Notification"`)
        await Obligations.update(o.id, { assigneeIds: ["e3", "e2"] }, AMAL)
        await Obligations.update(o.id, { status: "IN_PROGRESS" }, AMAL)
        expect(await told(o.id)).toEqual([])

        await Obligations.delete(o.id, AMAL)
        const gone = await toldOf("notice_obligation_deleted")
        expect(gone.map(r => [r.userId, r.relatedId, r.params])).toEqual([["e2", null, { title: "Made-up filing" }], ["e3", null, { title: "Made-up filing" }]])
    })

    it("doesn't tell whoever gives it to themselves", async () => {
        await clean()
        const o = await Obligations.create(made("Made-up own filing", ["e1", "t1"]), TAREK)
        expect(await told(o.id)).toEqual(["e1 OBLIGATION_ASSIGNED notice_obligation_given"])
        await Obligations.delete(o.id, AMAL)
        expect((await toldOf("notice_obligation_deleted")).map(r => r.userId)).toEqual(["e1", "t1"])
    })

    it("tells whoever may approve it that it's handed in: the company's approvers and the Team Leaders of those on it", async () => {
        await clean()
        const o = await Obligations.create(made("Made-up return", ["e1", "e3"]), AMAL)
        await db.query(`DELETE FROM "Notification"`)
        await Obligations.update(o.id, { status: "PENDING_CONFIRMATION" }, as("e3", "EMPLOYEE"))
        expect(await told(o.id)).toEqual([])
        await Obligations.update(o.id, { status: "PENDING_CONFIRMATION" }, EHAB)
        expect(await told(o.id)).toEqual([
            "a1 OBLIGATION_HANDED_IN notice_obligation_handed_in",
            "a2 OBLIGATION_HANDED_IN notice_obligation_handed_in",
            "t1 OBLIGATION_HANDED_IN notice_obligation_handed_in",
            "t2 OBLIGATION_HANDED_IN notice_obligation_handed_in",
        ])
        expect((await toldOf("notice_obligation_handed_in"))[0].params).toEqual({ name: "EMPLOYEE e1", title: "Made-up return" })

        // Moved along otherwise, or handed in again while it waits, nobody's told.
        await db.query(`DELETE FROM "Notification"`)
        await expect(Obligations.update(o.id, { status: "PENDING_CONFIRMATION" }, EHAB)).rejects.toThrow("WORK_HAND_IN_ALREADY_RECORDED")
        expect(await told(o.id)).toEqual([])
    })

    it("never tells whoever handed it in, nor anyone on it who approves for the company", async () => {
        await clean()
        // Adel is on it, so can't decide it; Tarek hands it in, so isn't told.
        const o = await Obligations.create(made("Made-up audit", ["a2", "t1", "e1"]), AMAL)
        await db.query(`DELETE FROM "Notification"`)
        const first = await Obligations.update(o.id, { status: "PENDING_CONFIRMATION" }, as("e1", "EMPLOYEE"))
        expect(first.status).toBe("IN_PROGRESS")
        expect(await told(o.id)).toEqual([])
        await Obligations.update(o.id, { status: "PENDING_CONFIRMATION" }, as("a2", "ADMIN"))
        const final = await Obligations.update(o.id, { status: "PENDING_CONFIRMATION" }, TAREK)
        expect(final.status).toBe("PENDING_CONFIRMATION")
        expect(await told(o.id)).toEqual(["a1 OBLIGATION_HANDED_IN notice_obligation_handed_in"])
    })

    it("reverts through the same notices", async () => {
        await clean()
        const o = await Obligations.create(made("Made-up revert", ["e1"]), AMAL)
        await db.query(`UPDATE "Obligation" SET status = 'REJECTED' WHERE id = $1`, [o.id])
        await db.query(`DELETE FROM "Notification"`)
        await Obligations.revert(o.id, { user: { id: "sa", role: "SUPER_ADMIN", companyId: null, name: "Sam" } }, { reason: "More work needed" })
        expect(await told(o.id)).toEqual(["e1 OBLIGATION_REVERTED notice_work_sent_back"])
    })

    it("counts those waiting for approval within reach", async () => {
        await clean()
        const handIn = async (id: string, people: string[]) => put(id, { recurrence: "ONE_TIME", status: "PENDING_CONFIRMATION", deadline: inDays(3), people })
        await handIn("ehab's", ["e1"])
        await handIn("essam's", ["e3"])
        await handIn("adel's", ["a2"])
        await handIn("tarek's own", ["t1"])
        await put("in progress", { recurrence: "ONE_TIME", status: "IN_PROGRESS", deadline: inDays(3), people: ["e1"] })
        await db.query(`INSERT INTO "Obligation"(id, title, description, recurrence, deadline, status, "companyId", "updatedAt") VALUES ('elsewhere', 'elsewhere', 'Made up', 'ONE_TIME', now(), 'PENDING_CONFIRMATION', 'c2', now())`)

        // The company's, but one's own; a team's, as the team's tab lists them; none to decide, none.
        expect(await Obligations.waitingForApproval(AMAL.user)).toBe(4)
        expect(await Obligations.waitingForApproval(ADEL.user)).toBe(3)
        expect(await Obligations.waitingForApproval(TAREK.user)).toBe(1)
        expect(await Obligations.waitingForApproval(TAMER.user)).toBe(1)
        expect(await Obligations.waitingForApproval(EHAB.user)).toBe(0)
        expect(await Obligations.waitingForApproval(OMAR.user)).toBe(1)
    })
})

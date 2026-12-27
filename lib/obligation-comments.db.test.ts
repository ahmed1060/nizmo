import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "./permissions/test-actors"

/**
 * Comments on an obligation (LATER_CHANGES_PLAN.md §7.33, 33d-1; DESIGN.md,
 * An obligation's comments and history), against a real Postgres built from
 * the migrations, with made-up people: whoever may open it comments and reads
 * them; its people and whoever assigned it are told, never the writer; only
 * the writer deletes one; the words are 1 to 1000 characters; they go with
 * the obligation, and stay, with the name, when the writer goes.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

// Amal is the company's Admin; Ehab, Eman, Eyad and Ezra are employees; Xena is another company's Admin.
const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt", timezone) VALUES ('c1', 'One', now(), 'Africa/Cairo'), ('c2', 'Two', now(), 'Africa/Cairo');
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1'),
 ('e2', 'e2@x', 'p', 'Eman', 'One', 'EMPLOYEE', 2026, 'e2', 'c1'),
 ('e3', 'e3@x', 'p', 'Eyad', 'One', 'EMPLOYEE', 2026, 'e3', 'c1'),
 ('e9', 'e9@x', 'p', 'Ezra', 'Gone', 'EMPLOYEE', 2026, 'e9', 'c1'),
 ('x1', 'x1@x', 'p', 'Xena', 'Two', 'ADMIN', 2026, 'x1', 'c2');
`

const as = (id: string, role: string, companyId = "c1") => ({ user: withGrants({ id, role, companyId, name: `${role} ${id}` }) })
const AMAL = as("a1", "ADMIN")
const EHAB = as("e1", "EMPLOYEE")
const EMAN = as("e2", "EMPLOYEE")
const EYAD = as("e3", "EMPLOYEE")
const XENA = as("x1", "ADMIN", "c2")
const SAMI = { user: withGrants({ id: "s1", role: "SUPER_ADMIN", companyId: null, name: "Sami Root" }) }
const SARA = { user: withGrants({ id: "s2", role: "SUPER_ADMIN", companyId: null, name: "Sara Root" }) }
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000)

describe.skipIf(!ADMIN_URL)("comments on an obligation, in Postgres", () => {
    const dbName = `obligation_comment_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let Comments: typeof import("@/lib/services/obligation-comment.service").ObligationCommentService

    // Amal assigned it; Ehab and Eman are on it; Eyad isn't.
    const put = async (id: string, status = "IN_PROGRESS") => {
        await db.query(`DELETE FROM "Notification" WHERE "relatedId" = $1`, [id])
        await db.query(`DELETE FROM "Obligation" WHERE id = $1`, [id])
        await db.query(
            `INSERT INTO "Obligation"(id, title, description, recurrence, deadline, status, "companyId", "createdById", difficulty, "updatedAt") VALUES ($1, $1, 'Made up', 'ONE_TIME', $2, $3, 'c1', 'a1', 0, now() - interval '1 day')`,
            [id, inDays(3), status])
        for (const p of ["e1", "e2"]) await db.query(`INSERT INTO "_ObligationAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }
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
        // Ehab's name in Arabic, once its columns are there.
        await db.query(`UPDATE "User" SET "firstNameAr" = 'إيهاب', "lastNameAr" = 'واحد' WHERE id = 'e1'`)
        // Two made-up Super Admins.
        await db.query(`INSERT INTO "SuperAdmin"(id, email, password, "firstName", "lastName", "updatedAt", username) VALUES ('s1', 's1@x', 'p', 'Sami', 'Root', now(), 's1'), ('s2', 's2@x', 'p', 'Sara', 'Root', now(), 's2')`)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        prisma = (await import("@/lib/prisma")).prisma
        Comments = (await import("@/lib/services/obligation-comment.service")).ObligationCommentService
    }, 180_000)

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    it("its person comments, with their name in both languages, and everyone it's for reads it", async () => {
        await put("said")
        const added = await Comments.add("said", "  The receipts are in the shared folder.  ", EHAB as never)
        expect(added).toMatchObject({ text: "The receipts are in the shared folder.", authorId: "e1", authorName: "Ehab One", authorNameAr: "إيهاب واحد" })
        for (const reader of [EHAB, EMAN, AMAL]) {
            expect((await Comments.list("said", reader as never)).map(c => c.text)).toEqual(["The receipts are in the shared folder."])
        }
    })

    it("tells the others on it and whoever assigned it, never the writer, with the words cut short", async () => {
        await put("told")
        const long = "A".repeat(120)
        await Comments.add("told", long, EHAB as never)
        const notes = await told("told")
        expect(notes.map(n => `${n.userId} ${n.messageKey}`)).toEqual(["a1 notice_obligation_comment", "e2 notice_obligation_comment"])
        expect(notes[0].params.title).toBe("told")
        expect(notes[0].params.name).toEqual({ key: "notice_name", params: { en: "Ehab One", ar: "إيهاب واحد" } })
        expect(Array.from(notes[0].params.text as string)).toHaveLength(80)
        expect(notes[0].params.text).toMatch(/…$/)
    })

    it("marks the obligation changed, so the live channel draws it again", async () => {
        await put("live")
        const before = (await db.query(`SELECT "updatedAt" FROM "Obligation" WHERE id = 'live'`)).rows[0].updatedAt
        await Comments.add("live", "Done the first half.", EHAB as never)
        const after = (await db.query(`SELECT "updatedAt" FROM "Obligation" WHERE id = 'live'`)).rows[0].updatedAt
        expect(new Date(after).getTime()).toBeGreaterThan(new Date(before).getTime())
    })

    it("needs words, of up to 1000 characters", async () => {
        await put("words")
        expect(await refusal(Comments.add("words", "   ", EHAB as never))).toBe("COMMENT_TEXT_NEEDED")
        expect(await refusal(Comments.add("words", "x".repeat(1001), EHAB as never))).toBe("COMMENT_TEXT_NEEDED")
        expect(await refusal(Comments.add("words", "x".repeat(1000), EHAB as never))).toBeNull()
    })

    it("is for whoever may open it: not someone it isn't for who sees only their own, nor another company", async () => {
        await put("closed")
        expect(await refusal(Comments.add("closed", "Hello", EYAD as never))).toBe("ACCESS_DENIED")
        expect(await refusal(Comments.list("closed", EYAD as never))).toBe("ACCESS_DENIED")
        expect(await refusal(Comments.add("closed", "Hello", XENA as never))).toBe("ACCESS_DENIED")
        expect(await refusal(Comments.add("missing", "Hello", EHAB as never))).toBe("OBLIGATION_NOT_FOUND")
    })

    it("is deleted by its writer only", async () => {
        await put("gone")
        const c = await Comments.add("gone", "Wrong obligation, sorry.", EHAB as never)
        expect(await refusal(Comments.remove("gone", c.id, EMAN as never))).toBe("NOT_YOUR_COMMENT")
        expect(await refusal(Comments.remove("gone", c.id, AMAL as never))).toBe("NOT_YOUR_COMMENT")
        await put("elsewhere")
        expect(await refusal(Comments.remove("elsewhere", c.id, EHAB as never))).toBe("COMMENT_NOT_FOUND")
        await Comments.remove("gone", c.id, EHAB as never)
        expect(await Comments.list("gone", EHAB as never)).toEqual([])
    })

    it("by a Super Admin keeps who wrote it, and only they delete it (review on PR 474)", async () => {
        await put("root")
        const c = await Comments.add("root", "Checked with the tax office.", SAMI as never)
        expect(c).toMatchObject({ authorId: null, authorSuperAdminId: "s1", authorName: "Sami Root" })
        expect(await refusal(Comments.remove("root", c.id, SARA as never))).toBe("NOT_YOUR_COMMENT")
        expect(await refusal(Comments.remove("root", c.id, AMAL as never))).toBe("NOT_YOUR_COMMENT")
        await Comments.remove("root", c.id, SAMI as never)
        expect(await Comments.list("root", SAMI as never)).toEqual([])
    })

    it("deleted, marks the obligation changed, so the live channel draws it again (review on PR 474)", async () => {
        await put("live-gone")
        const c = await Comments.add("live-gone", "Wrong one.", EHAB as never)
        await db.query(`UPDATE "Obligation" SET "updatedAt" = now() - interval '1 day' WHERE id = 'live-gone'`)
        const before = (await db.query(`SELECT "updatedAt" FROM "Obligation" WHERE id = 'live-gone'`)).rows[0].updatedAt
        await Comments.remove("live-gone", c.id, EHAB as never)
        const after = (await db.query(`SELECT "updatedAt" FROM "Obligation" WHERE id = 'live-gone'`)).rows[0].updatedAt
        expect(new Date(after).getTime()).toBeGreaterThan(new Date(before).getTime())
    })

    it("stays when its writer goes, with their name, and goes with the obligation", async () => {
        await put("kept")
        await db.query(`INSERT INTO "_ObligationAssignees"("A", "B") VALUES ('kept', 'e9')`)
        await Comments.add("kept", "Handing this over.", as("e9", "EMPLOYEE") as never)
        await db.query(`DELETE FROM "_ObligationAssignees" WHERE "B" = 'e9'`)
        await db.query(`DELETE FROM "User" WHERE id = 'e9'`)
        expect(await Comments.list("kept", AMAL as never)).toMatchObject([{ authorId: null, authorName: "Ezra Gone", text: "Handing this over." }])
        await db.query(`DELETE FROM "Obligation" WHERE id = 'kept'`)
        expect((await db.query(`SELECT count(*)::int AS n FROM "ObligationComment" WHERE "obligationId" = 'kept'`)).rows[0].n).toBe(0)
    })

    it("the table refuses empty or overlong words, and has row level security on", async () => {
        await put("table")
        const insert = (text: string) => db.query(`INSERT INTO "ObligationComment"(id, "obligationId", "authorName", text) VALUES (gen_random_uuid()::text, 'table', 'Someone', $1)`, [text])
        await expect(insert("  ")).rejects.toThrow(/ObligationComment_text_check/)
        await expect(insert("x".repeat(1001))).rejects.toThrow(/ObligationComment_text_check/)
        expect((await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname = 'ObligationComment'`)).rows[0].relrowsecurity).toBe(true)
    })
})

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "./permissions/test-actors"

/**
 * Days to redo an obligation rejected past its deadline, and when work was
 * handed in (LATER_CHANGES_PLAN.md §7.34, 34a-3; DESIGN.md, Days to redo a
 * rejected obligation, and Handed in late), against a real Postgres built
 * from the migrations, with made-up people:
 * - rejected past the date that counts, with 1 to 30 days, it goes back to
 *   In progress, extended to today at the deadline's time plus the days on the
 *   company's clock; its people are told by when; the audit log keeps an
 *   extension beside the rejection; with none it stays rejected; anything
 *   else is refused, and nothing changes;
 * - before the date that counts, it's sent back as before, the days not read;
 * - handed in, a task or an obligation keeps when; a draft doesn't; handed in
 *   again, it's the new time; and approving a task adds no "Lateness detected".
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
const EMAN = as("e2", "EMPLOYEE")
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000)
/** The calendar day in Cairo, `days` from today. */
const cairoDay = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(inDays(days))
const cairoClock = (at: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at)

describe.skipIf(!ADMIN_URL)("days to redo a rejected obligation, and when work was handed in, in Postgres", () => {
    const dbName = `redo_days_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let Obligations: typeof import("@/lib/services/obligation.service").ObligationService
    let Tasks: typeof import("@/lib/services/task.service").TaskService

    const putObligation = async (id: string, deadline: Date, status = "PENDING_CONFIRMATION", extendedTo: Date | null = null) => {
        await db.query(`DELETE FROM "Notification" WHERE "relatedId" = $1`, [id])
        await db.query(`DELETE FROM "AuditLog" WHERE "entityId" = $1`, [id])
        await db.query(`DELETE FROM "Obligation" WHERE id = $1`, [id])
        await db.query(
            `INSERT INTO "Obligation"(id, title, description, recurrence, deadline, "extendedTo", status, "companyId", "createdById", difficulty, "updatedAt") VALUES ($1, $1, 'Made up', 'ONE_TIME', $2, $3, $4, 'c1', 'a1', 0, now())`,
            [id, deadline, extendedTo, status])
        for (const p of ["e1", "e2"]) await db.query(`INSERT INTO "_ObligationAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }
    const putTask = async (id: string, deadline: Date, status = "IN_PROGRESS") => {
        await db.query(`DELETE FROM "Task" WHERE id = $1`, [id])
        await db.query(
            `INSERT INTO "Task"(id, title, description, status, deadline, "companyId", comments, "updatedAt") VALUES ($1, $1, 'Made up', $3, $2, 'c1', '[]', now())`,
            [id, deadline, status])
        for (const p of ["e1", "e2"]) await db.query(`INSERT INTO "_MultipleAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }
    const obligationOf = async (id: string) => (await db.query(
        `SELECT status, deadline, "extendedTo", "handedInAt", "rejectionReason" AS reason FROM "Obligation" WHERE id = $1`, [id])).rows[0]
    const taskOf = async (id: string) => (await db.query(`SELECT status, "handedInAt", comments FROM "Task" WHERE id = $1`, [id])).rows[0]
    const told = async (id: string) => (await db.query(
        `SELECT "userId", "messageKey", "messageParams" AS params FROM "Notification" WHERE "relatedId" = $1 ORDER BY "userId"`, [id])).rows
    const logged = async (id: string) => (await db.query(
        `SELECT action, details FROM "AuditLog" WHERE "entityId" = $1 ORDER BY "createdAt", action`, [id])).rows
    const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return e.message } }
    const near = (at: Date | null) => !!at && Math.abs(new Date(at).getTime() - Date.now()) < 60_000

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

    describe("rejected past the date that counts", () => {
        it("with days, goes back to In progress, extended to today at its deadline's time plus the days", async () => {
            const deadline = inDays(-2)
            await putObligation("redo", deadline)
            await Obligations.update("redo", { status: "REJECTED", rejectionReason: "Redo the totals", redoDays: 4 }, AMAL as never)
            const row = await obligationOf("redo")
            expect(row).toMatchObject({ status: "IN_PROGRESS", reason: "Redo the totals" })
            // The deadline as set stays.
            expect(new Date(row.deadline).getTime()).toBe(deadline.getTime())
            const to = new Date(row.extendedTo)
            expect(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(to)).toBe(cairoDay(4))
            expect(cairoClock(to)).toBe(cairoClock(deadline))
        })

        it("counts today on the company's clock, not UTC's", async () => {
            // 30 Oct at 23:00 UTC is already 31 Oct, 01:00, in Cairo.
            await putObligation("cairo-day", new Date("2026-10-28T07:00:00Z"))
            vi.useFakeTimers({ toFake: ["Date"] })
            vi.setSystemTime(new Date("2026-10-30T23:00:00Z"))
            try {
                await Obligations.update("cairo-day", { status: "REJECTED", rejectionReason: "Again", redoDays: 3 }, AMAL as never)
            } finally {
                vi.useRealTimers()
            }
            // 31 Oct plus 3: 3 Nov at 10:00 Cairo, after the clocks went back, so 08:00 UTC; from UTC's day it would be 2 Nov.
            expect(new Date((await obligationOf("cairo-day")).extendedTo).toISOString()).toBe("2026-11-03T08:00:00.000Z")
        })

        it("counts from an extension it already had, which has passed too", async () => {
            const extendedTo = inDays(-1)
            await putObligation("redo-again", inDays(-5), "PENDING_CONFIRMATION", extendedTo)
            await Obligations.update("redo-again", { status: "REJECTED", rejectionReason: "Not yet", redoDays: "2" }, AMAL as never)
            const row = await obligationOf("redo-again")
            expect(row.status).toBe("IN_PROGRESS")
            expect(cairoClock(new Date(row.extendedTo))).toBe(cairoClock(extendedTo))
            expect(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date(row.extendedTo))).toBe(cairoDay(2))
        })

        it("tells its people it's sent back, by when, with the reason", async () => {
            await putObligation("told-by", inDays(-1))
            await Obligations.update("told-by", { status: "REJECTED", rejectionReason: "Missing the receipt", redoDays: 3 }, AMAL as never)
            const notes = await told("told-by")
            expect(notes.map(n => `${n.userId} ${n.messageKey}`)).toEqual(["e1 notice_obligation_sent_back_by", "e2 notice_obligation_sent_back_by"])
            expect(notes[0].params).toMatchObject({ title: "told-by", reason: "Missing the receipt", date: { date: `${cairoDay(3)}T00:00:00.000Z` } })
        })

        it("keeps an extension in the audit log beside the rejection", async () => {
            await putObligation("logged", inDays(-1))
            await Obligations.update("logged", { status: "REJECTED", rejectionReason: "Again", redoDays: 5 }, AMAL as never)
            const lines = await logged("logged")
            expect(lines.map(l => l.action).sort()).toEqual(["EXTEND_OBLIGATION", "UPDATE_OBLIGATION"])
            const extension = lines.find(l => l.action === "EXTEND_OBLIGATION")!.details
            expect(extension).toMatchObject({ days: 5, onRejecting: true, to: (await obligationOf("logged")).extendedTo.toISOString() })
            expect(lines.find(l => l.action === "UPDATE_OBLIGATION")!.details).toMatchObject({ status: { from: "PENDING_CONFIRMATION", to: "IN_PROGRESS" } })
        })

        it("with none, stays rejected, with no extension", async () => {
            for (const redoDays of [undefined, null, ""]) {
                await putObligation("stays", inDays(-1))
                await Obligations.update("stays", { status: "REJECTED", rejectionReason: "Too late", redoDays }, AMAL as never)
                expect(await obligationOf("stays"), String(redoDays)).toMatchObject({ status: "REJECTED", extendedTo: null })
                expect((await told("stays")).map(n => n.messageKey)).toEqual(["notice_obligation_rejected_why", "notice_obligation_rejected_why"])
                expect((await logged("stays")).map(l => l.action)).toEqual(["UPDATE_OBLIGATION"])
            }
        })

        it("refuses days that aren't whole, from 1 to 30, and changes nothing", async () => {
            for (const redoDays of [0, 31, 2.5, -1, "three", true]) {
                await putObligation("bad-days", inDays(-1))
                expect(await refusal(Obligations.update("bad-days", { status: "REJECTED", rejectionReason: "No", redoDays }, AMAL as never)), String(redoDays)).toBe("EXTEND_DAYS_INVALID")
                expect(await obligationOf("bad-days")).toMatchObject({ status: "PENDING_CONFIRMATION", extendedTo: null, reason: null })
            }
            await putObligation("bad-days", inDays(-1))
            expect(await refusal(Obligations.update("bad-days", { status: "REJECTED", rejectionReason: "Yes", redoDays: 30 }, AMAL as never))).toBeNull()
            expect((await obligationOf("bad-days")).status).toBe("IN_PROGRESS")
        })
    })

    it("before the date that counts, is sent back with the date it has, the days not read", async () => {
        const extendedTo = inDays(2)
        await putObligation("in-time", inDays(-3), "PENDING_CONFIRMATION", extendedTo)
        await Obligations.update("in-time", { status: "REJECTED", rejectionReason: "Fix it", redoDays: 9 }, AMAL as never)
        const row = await obligationOf("in-time")
        expect(row.status).toBe("IN_PROGRESS")
        expect(new Date(row.extendedTo).getTime()).toBe(extendedTo.getTime())
        expect((await told("in-time"))[0].messageKey).toBe("notice_obligation_sent_back")
        expect((await logged("in-time")).map(l => l.action)).toEqual(["UPDATE_OBLIGATION"])
        // Bad days, before the date that counts, aren't read either.
        await putObligation("in-time", inDays(2))
        expect(await refusal(Obligations.update("in-time", { status: "REJECTED", rejectionReason: "Fix it", redoDays: 99 }, AMAL as never))).toBeNull()
    })

    it("an obligation keeps when it was handed in, a draft doesn't, and handed in again it's the new time", async () => {
        await putObligation("hand-in", inDays(-1), "IN_PROGRESS")
        await Obligations.update("hand-in", { status: "IN_PROGRESS", newAttachments: [] }, EHAB as never)
        expect((await obligationOf("hand-in")).handedInAt).toBeNull()
        await Obligations.update("hand-in", { status: "PENDING_CONFIRMATION" }, EHAB as never)
        expect((await obligationOf("hand-in")).handedInAt).toBeNull()
        await Obligations.update("hand-in", { status: "PENDING_CONFIRMATION" }, EMAN as never)
        const first = (await obligationOf("hand-in")).handedInAt
        expect(near(first)).toBe(true)
        // Sent back with days, and handed in again: the new time.
        await Obligations.update("hand-in", { status: "REJECTED", rejectionReason: "Again", redoDays: 2 }, AMAL as never)
        await db.query(`UPDATE "Obligation" SET "handedInAt" = '2026-01-01T00:00:00Z' WHERE id = 'hand-in'`)
        await Obligations.update("hand-in", { status: "PENDING_CONFIRMATION" }, EHAB as never)
        await Obligations.update("hand-in", { status: "PENDING_CONFIRMATION" }, EMAN as never)
        expect(near((await obligationOf("hand-in")).handedInAt)).toBe(true)
        // Sent again while it's waiting, the time it was handed in stays.
        await db.query(`UPDATE "Obligation" SET "handedInAt" = '2026-01-02T00:00:00Z' WHERE id = 'hand-in'`)
        expect(await refusal(Obligations.update("hand-in", { status: "PENDING_CONFIRMATION" }, EHAB as never))).toBe("WORK_HAND_IN_ALREADY_RECORDED")
        expect(new Date((await obligationOf("hand-in")).handedInAt).toISOString()).toBe("2026-01-02T00:00:00.000Z")
        // Approving it keeps when it was handed in.
        const handed = (await obligationOf("hand-in")).handedInAt
        await Obligations.update("hand-in", { status: "APPROVED" }, AMAL as never)
        expect(new Date((await obligationOf("hand-in")).handedInAt).getTime()).toBe(new Date(handed).getTime())
    })

    it("a task keeps when it was handed in, a draft doesn't, and approving it adds no \"Lateness detected\"", async () => {
        await putTask("task", inDays(-1))
        await Tasks.submit("task", "e1", EHAB as never, { isDraft: true, note: "Half done" })
        expect((await taskOf("task")).handedInAt).toBeNull()
        await Tasks.submit("task", "e1", EHAB as never, { note: "Done" })
        expect((await taskOf("task")).handedInAt).toBeNull()
        await Tasks.submit("task", "e2", EMAN as never, {})
        expect(near((await taskOf("task")).handedInAt)).toBe(true)
        await Tasks.review("task", AMAL as never, { status: "APPROVED" })
        const row = await taskOf("task")
        expect(row.status).toBe("AWAITING_RATING")
        expect(near(row.handedInAt)).toBe(true)
        expect((row.comments as { type: string }[]).some(c => c.type === "SYSTEM_FLAG")).toBe(false)
    })

    it("a task handed over is handed in as it stands", async () => {
        await putTask("moved", inDays(-1))
        await Tasks.transfer("moved", AMAL as never, { newAssigneeIds: ["e1"] })
        const row = await taskOf("moved")
        expect(row.status).toBe("PENDING_CONFIRMATION")
        expect(near(row.handedInAt)).toBe(true)
    })
})

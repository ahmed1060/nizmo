import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { encodeGrants } from "@/lib/permissions/grants"
import { withGrants } from "@/lib/permissions/test-actors"

/**
 * A task's check-in as attendance (LATER_CHANGES_PLAN.md §7.24, 24a;
 * DESIGN.md, A task's check-in as attendance), against a real Postgres built
 * from the migrations, with made-up people: a location sent from a task while
 * the company's switch is on, by someone whose attendance counts, is stamped
 * as it's sent, and is a punch of its own while it's Correct, at the time it
 * was taken; Wrong or waiting it doesn't count; taken off the task, or the
 * task deleted, it's withdrawn; a paid month is left as it is.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

vi.mock("@/lib/storage", () => ({ supabase: { storage: { from: () => ({ remove: async () => ({ data: [], error: null }) }) } }, uploadToCloud: async () => { throw new Error("no uploads here") } }))

const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId", "teamLeaderId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1', NULL),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1', NULL),
 ('e2', 'e2@x', 'p', 'Eman', 'One', 'EMPLOYEE', 2026, 'e2', 'c1', NULL);
`

const PLACES = `
DELETE FROM "Location";
INSERT INTO "Location"(id, "companyId", "clientId", name, "isHq", latitude, longitude, "radiusMeters", "archivedAt", "updatedAt") VALUES
 ('gate', 'c1', NULL, 'Port gate', false, 30.0444, 31.2357, 150, NULL, now()),
 ('depot', 'c1', NULL, 'Depot', false, 29.9602, 31.2569, 150, NULL, now());
`

const admin = { user: withGrants({ id: "a1", role: "ADMIN", companyId: "c1", name: "Amal One" }) } as any
const ehab = { user: withGrants({ id: "e1", role: "EMPLOYEE", companyId: "c1", name: "Ehab One" }) } as any
const eman = { user: withGrants({ id: "e2", role: "EMPLOYEE", companyId: "c1", name: "Eman One" }) } as any

/** About 100 m from the gate's pin, to within 10 m: inside its 150 m, so Correct. */
const NEAR = JSON.stringify({ latitude: 30.0453, longitude: 31.2357, accuracy: 10 })
/** 10 km away, to within 10 m: Wrong. */
const FAR = JSON.stringify({ latitude: 29.9602, longitude: 31.2569, accuracy: 10 })
/** On the pin, but saying nothing of how precise: left to its reviewer. */
const VAGUE = JSON.stringify({ latitude: 30.0444, longitude: 31.2357 })

/** The wall-clock time in Cairo at an instant, "YYYY-MM-DDTHH:MM:SS", worked out here on its own. */
const cairo = (iso: string) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
        timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(iso)).map(p => [p.type, p.value]))
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`
}

describe.skipIf(!ADMIN_URL)("a task's check-in as attendance, in Postgres", () => {
    const dbName = `task_check_ins_test_${Date.now()}`
    let db: Client
    let Tasks: typeof import("@/lib/services/task.service").TaskService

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
        await db.query(PLACES)
        await db.query(`UPDATE "Company" SET timezone = 'Africa/Cairo' WHERE id = 'c1'`)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        Tasks = (await import("@/lib/services/task.service")).TaskService
    }, 180_000)

    afterAll(async () => {
        await (await import("@/lib/prisma")).prisma.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    beforeEach(async () => {
        await db.query(`UPDATE "Company" SET "taskCheckInsCount" = true, "packageId" = NULL WHERE id = 'c1'`)
        await db.query(`DELETE FROM "OwnerPeriod"`)
        await db.query(`DELETE FROM "PayrollRun"`)
    })

    const later = () => new Date(Date.now() + 2 * 86_400_000).toISOString()
    const newTask = async (people = ["e1"]) =>
        (await Tasks.create({ title: "Count the stock", description: "At the gate", assigneeIds: people, deadline: later(), difficulty: 1, locationId: "gate" } as any, admin)).id
    const send = async (id: string, location: string, who = ehab) => {
        await Tasks.submit(id, who.user.id, who, { isDraft: true, location })
        return (await entries(id)).at(-1)
    }
    const entries = async (id: string) =>
        ((await db.query(`SELECT comments FROM "Task" WHERE id = $1`, [id])).rows[0].comments as any[]).filter(c => c.type === "LOCATION_ADDED")
    const punches = async (id: string) => (await db.query(
        `SELECT id, source, "userId", "sourceKey", status, "voidedAt" IS NOT NULL AS withdrawn, to_char("punchAtLocal", 'YYYY-MM-DD"T"HH24:MI:SS') AS local, "punchAt"
         FROM "AttendancePunch" WHERE "sourceKey" LIKE $1 ORDER BY "punchAt"`, [`${id}:%`])).rows
    const mark = (id: string, date: string, status: string) => Tasks.verifyLocation(id, admin, date, status)

    it("with the switch off, nothing is stamped and nothing counts", async () => {
        await db.query(`UPDATE "Company" SET "taskCheckInsCount" = false WHERE id = 'c1'`)
        const id = await newTask()
        const entry = await send(id, NEAR)
        expect(entry.verificationStatus).toBe("CORRECT")
        expect(entry.attendance).toBeUndefined()
        expect(await punches(id)).toEqual([])
    })

    it("on, a Correct one is a punch of its own, at the time it was taken, on the task", async () => {
        const id = await newTask()
        const entry = await send(id, NEAR)
        expect(entry).toMatchObject({ verificationStatus: "CORRECT", attendance: true })
        const [punch] = await punches(id)
        expect(punch).toMatchObject({ source: "TASK", userId: "e1", sourceKey: `${id}:${entry.date}`, status: "ACCEPTED", withdrawn: false, local: cairo(entry.date) })
        expect(new Date(punch.punchAt).toISOString()).toBe(entry.date)
        expect((await db.query(`SELECT "taskId", "companyId" FROM "AttendancePunch" WHERE id = $1`, [punch.id])).rows[0]).toEqual({ taskId: id, companyId: "c1" })
    })

    it("only holds payroll for pending check-ins that could move a boundary", async () => {
        const id = await newTask()
        const { prisma } = await import("@/lib/prisma")
        const { daysToSettle } = await import("@/lib/services/attendance-payroll")
        const date = "2026-11-23"
        const entry = (time: string, verificationStatus?: string, attendance = true) => ({
            type: "LOCATION_ADDED", date: `${date}T${time}:00.000Z`,
            authorId: "e1", verificationStatus, attendance,
        })
        const set = (comments: ReturnType<typeof entry>[]) => prisma.task.update({ where: { id }, data: { comments } })
        const waiting = async () => (await daysToSettle(prisma, "c1", { from: date, to: date }, ["e1"])).taskCheckIns ?? []
        await set([entry("07:00")])
        expect(await waiting()).toMatchObject([{ date, taskId: id, taskTitle: "Count the stock", userId: "e1" }])
        const scans = ["09:00", "17:00"].map((time, i) => ({
            id: `24b-${i}`, companyId: "c1", userId: "e1", source: "MANUAL" as const,
            sourceKey: `24b-${i}`, punchAtLocal: new Date(`${date}T${time}:00Z`),
            punchAt: new Date(`${date}T${time}:00+02:00`), resolvedWithTimeZone: "Africa/Cairo",
            status: "ACCEPTED" as const,
        }))
        try {
            await prisma.attendancePunch.createMany({ data: scans.slice(0, 1) })
            await set([entry("07:00", "UNVERIFIED")])
            expect(await waiting()).toEqual([]) // Equal to the only scan.
            await set([entry("11:00", "UNVERIFIED")])
            expect(await waiting()).toHaveLength(1) // Can supply the missing out punch.
            await prisma.attendancePunch.create({ data: scans[1] })
            expect(await waiting()).toEqual([]) // Now between the two scans.
            await set([entry("15:01", "UNVERIFIED")])
            expect(await waiting()).toEqual([]) // Too close to the last scan to move it.
            await set([entry("14:58", "UNVERIFIED")])
            expect(await waiting()).toHaveLength(1) // Would replace the 17:00 scan with 16:58.
            await set([entry("06:00", "UNVERIFIED")])
            expect(await waiting()).toHaveLength(1)
            await set([entry("17:00", "UNVERIFIED"), entry("18:00", "WRONG"), entry("19:00", undefined, false)])
            expect(await waiting()).toHaveLength(1) // Only the one after the last scan.
            await set([entry("06:00", "WRONG"), entry("19:00", undefined, false)])
            expect(await waiting()).toEqual([])
        } finally {
            await prisma.attendancePunch.deleteMany({ where: { id: { in: scans.map(s => s.id) } } })
        }
    })

    it("audits a manual change once, and tells the employee when the check-in counts", async () => {
        const id = await newTask()
        const entry = await send(id, VAGUE)
        await mark(id, entry.date, "CORRECT")
        await mark(id, entry.date, "CORRECT")
        expect((await db.query(
            `SELECT "userId", details FROM "AuditLog" WHERE action = 'VERIFY_LOCATION' AND "entityId" = $1`, [id],
        )).rows).toEqual([{ userId: "a1", details: expect.objectContaining({
            timestamp: entry.date, previousStatus: "UNVERIFIED", newStatus: "CORRECT",
        }) }])
        expect((await db.query(
            `SELECT "userId", message FROM "Notification" WHERE type = 'TASK_CHECK_IN_COUNTED' AND "relatedId" = $1`, [id],
        )).rows).toEqual([{ userId: "e1", message: expect.stringContaining("Count the stock") }])
        await db.query(`DELETE FROM "Notification" WHERE type = 'TASK_CHECK_IN_COUNTED' AND "relatedId" = $1`, [id])
        await mark(id, entry.date, "WRONG")
        await mark(id, entry.date, "CORRECT")
        expect((await db.query(
            `SELECT 1 FROM "Notification" WHERE type = 'TASK_CHECK_IN_COUNTED' AND "relatedId" = $1`, [id],
        )).rowCount).toBe(0)
    })

    it("keeps the attendance punch when a granted user returns the task to In progress", async () => {
        const id = await newTask()
        await send(id, NEAR)
        const before = await punches(id)
        expect(before).toMatchObject([{ status: "ACCEPTED", withdrawn: false }])
        await db.query(`UPDATE "Task" SET status = 'PENDING_CONFIRMATION' WHERE id = $1`, [id])
        await Tasks.review(id, admin, { status: "APPROVED" })
        const actor = { user: { ...admin.user, grants: encodeGrants({ "tasks.revert": "COMPANY" }) } }
        expect(await Tasks.revert(id, actor, { reason: "Count the last shelf" })).toMatchObject({ status: "IN_PROGRESS" })
        expect(await punches(id)).toEqual(before)
    })

    it("Wrong, or waiting for its reviewer, it doesn't count until marked Correct, and stops when marked otherwise", async () => {
        const id = await newTask()
        const wrong = await send(id, FAR)
        const waiting = await send(id, VAGUE)
        expect([wrong.verificationStatus, waiting.verificationStatus]).toEqual(["WRONG", "UNVERIFIED"])
        expect([wrong.attendance, waiting.attendance]).toEqual([true, true])
        expect(await punches(id)).toEqual([])

        await mark(id, waiting.date, "CORRECT")
        const [made] = await punches(id)
        expect(made).toMatchObject({ sourceKey: `${id}:${waiting.date}`, status: "ACCEPTED", local: cairo(waiting.date) })

        await mark(id, waiting.date, "WRONG")
        expect(await punches(id)).toEqual([{ ...made, status: "REJECTED" }])
        await mark(id, waiting.date, "CORRECT")
        expect(await punches(id)).toEqual([made])
        // The other, still Wrong, never made one.
        expect((await punches(id)).map(p => p.sourceKey)).toEqual([`${id}:${waiting.date}`])
    })

    it("measured again as the task's place changes, it stops counting, or starts", async () => {
        const id = await newTask()
        const entry = await send(id, NEAR)
        expect(await punches(id)).toMatchObject([{ status: "ACCEPTED" }])
        // Moved to the depot, 10 km away: the same location is Wrong there.
        await Tasks.updateDetails(id, { id, locationId: "depot" } as any, admin)
        expect((await entries(id))[0].verificationStatus).toBe("WRONG")
        expect(await punches(id)).toMatchObject([{ sourceKey: `${id}:${entry.date}`, status: "REJECTED", withdrawn: false }])
        await Tasks.updateDetails(id, { id, locationId: "gate" } as any, admin)
        expect(await punches(id)).toMatchObject([{ sourceKey: `${id}:${entry.date}`, status: "ACCEPTED" }])
    })

    it("keeps the switch as it was when the location was sent", async () => {
        const id = await newTask()
        const sentOn = await send(id, VAGUE)
        await db.query(`UPDATE "Company" SET "taskCheckInsCount" = false WHERE id = 'c1'`)
        const sentOff = await send(id, VAGUE)
        expect(sentOff.attendance).toBeUndefined()
        await db.query(`UPDATE "Company" SET "taskCheckInsCount" = true WHERE id = 'c1'`)
        await mark(id, sentOn.date, "CORRECT")
        await mark(id, sentOff.date, "CORRECT")
        expect((await punches(id)).map(p => p.sourceKey)).toEqual([`${id}:${sentOn.date}`])
    })

    it("isn't for an owner that month, or a company without attendance", async () => {
        const id = await newTask(["e1", "e2"])
        await db.query(`INSERT INTO "OwnerPeriod"(id, "userId", "startsAt") VALUES ('o1', 'e2', now() - interval '40 days')`)
        expect((await send(id, NEAR, eman)).attendance).toBeUndefined()
        expect((await send(id, NEAR, ehab)).attendance).toBe(true)

        await db.query(`INSERT INTO "Package"(id, name, "hasCompanyManagement", "updatedAt") VALUES ('p1', 'Tasks only', true, now()) ON CONFLICT DO NOTHING`)
        await db.query(`UPDATE "Company" SET "packageId" = 'p1' WHERE id = 'c1'`)
        expect((await send(id, NEAR, ehab)).attendance).toBeUndefined()
        expect((await punches(id)).map(p => p.userId)).toEqual(["e1"])
    })

    it("taken off the task, it's withdrawn", async () => {
        const id = await newTask()
        const entry = await send(id, NEAR)
        await Tasks.deleteItem(id, admin, { type: "LOCATION_ADDED", itemId: entry.date })
        expect(await punches(id)).toMatchObject([{ status: "ACCEPTED", withdrawn: true }])
        expect((await db.query(`SELECT "voidReason" FROM "AttendancePunch" WHERE "sourceKey" = $1`, [`${id}:${entry.date}`])).rows[0].voidReason).toBe("Its location was taken off the task.")
    })

    it("with the task deleted, it's withdrawn first, and kept", async () => {
        const id = await newTask()
        const entry = await send(id, NEAR)
        await Tasks.delete(id, admin)
        const { rows } = await db.query(`SELECT "taskId", "voidedAt" IS NOT NULL AS withdrawn, "voidReason" FROM "AttendancePunch" WHERE "sourceKey" = $1`, [`${id}:${entry.date}`])
        expect(rows).toEqual([{ taskId: null, withdrawn: true, voidReason: "Its task was deleted." }])
    })

    it("in a month whose payroll is approved, marking it changes nothing", async () => {
        const id = await newTask()
        const entry = await send(id, VAGUE)
        // Every month the day could be counted in, approved.
        const months = [...new Set([-1, 0, 1].map(n => { const d = new Date(entry.date); d.setUTCMonth(d.getUTCMonth() + n, 1); return [d.getUTCFullYear(), d.getUTCMonth() + 1] as const }).map(String))]
        for (const [i, ym] of months.entries()) {
            const [year, month] = ym.split(",").map(Number)
            await db.query(`INSERT INTO "PayrollRun"(id, "companyId", year, month, status, "payrollDay", "updatedAt") VALUES ($1, 'c1', $2, $3, 'APPROVED', 1, now())`, [`run${i}`, year, month])
        }
        await mark(id, entry.date, "CORRECT")
        expect(await punches(id)).toEqual([])
        expect((await db.query(
            `SELECT 1 FROM "Notification" WHERE type = 'TASK_CHECK_IN_COUNTED' AND "relatedId" = $1`, [id],
        )).rowCount).toBe(0)
    })
    it("isn't taken from an import: one stamped in its request is never kept, so never counts", async () => {
        const date = new Date(Date.now() - 3_600_000).toISOString()
        const forged = [{ type: "LOCATION_ADDED", date, authorId: "e1", author: "Ehab One", attendance: true, verificationStatus: "CORRECT", location: NEAR }]
        const [made] = await Tasks.bulkCreate([{ title: "Imported stock count", description: "At the gate", assigneeIds: ["e1"], deadline: later(), locationId: "gate", comments: forged }], admin)
        expect((await db.query(`SELECT comments FROM "Task" WHERE id = $1`, [made.id])).rows[0].comments).toBeNull()
        await Tasks.submit(made.id, "e1", ehab, { isDraft: true, note: "Started" })
        expect(await punches(made.id)).toEqual([])
    })

    it("marked again, is locked on the day it's stored on, though the company's time zone has moved it since", async () => {
        const id = await newTask()
        const entry = await send(id, NEAR)
        const [punch] = await punches(id)
        // As if the company's clock had moved: its stored day a year before the day its location reads now.
        await db.query(`UPDATE "AttendancePunch" SET "punchAtLocal" = "punchAtLocal" - interval '1 year' WHERE id = $1`, [punch.id])
        const stored = new Date(`${punch.local}Z`)
        stored.setUTCFullYear(stored.getUTCFullYear() - 1)
        const months = [...new Set([-1, 0, 1].map(n => { const d = new Date(stored); d.setUTCMonth(d.getUTCMonth() + n, 1); return [d.getUTCFullYear(), d.getUTCMonth() + 1] as const }).map(String))]
        for (const [i, ym] of months.entries()) {
            const [year, month] = ym.split(",").map(Number)
            await db.query(`INSERT INTO "PayrollRun"(id, "companyId", year, month, status, "payrollDay", "updatedAt") VALUES ($1, 'c1', $2, $3, 'APPROVED', 1, now())`, [`moved${i}`, year, month])
        }
        await mark(id, entry.date, "WRONG")
        expect((await punches(id))[0]).toMatchObject({ status: "ACCEPTED", withdrawn: false })
    })
})

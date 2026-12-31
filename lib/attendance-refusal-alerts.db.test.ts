import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { RefusalAlerts } from "@/lib/services/attendance-refusal-alerts"
import { NotificationService } from "@/lib/services/notification.service"

/**
 * A sudden rise in a company's refused check-ins (ATTENDANCE_PLAN.md §13.4)
 * against a real Postgres built from the migrations: raised once however
 * many are refused at the same moment, listed with whose they were, and gone
 * for every Super Admin once reviewed. The rule and the counting are in
 * attendance-refusal-alerts.test.ts.
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

const BEFORE_ROLES = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now()), ('c2', 'Two', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId", "teamLeaderId") VALUES
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1', NULL),
 ('e2', 'e2@x', 'p', 'Eman', 'Two', 'EMPLOYEE', 2026, 'e2', 'c1', NULL),
 ('e3', 'e3@x', 'p', 'Essam', 'Three', 'EMPLOYEE', 2026, 'e3', 'c1', NULL),
 ('f1', 'f1@x', 'p', 'Farid', 'Else', 'EMPLOYEE', 2026, 'f1', 'c2', NULL);
`

describe.skipIf(!ADMIN_URL)("a rise in refused check-ins, in Postgres", () => {
    const dbName = `refusal_alerts_test_${Date.now()}`
    let db: Client
    const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000)

    beforeAll(async () => {
        const admin = new Client({ connectionString: ADMIN_URL })
        await admin.connect()
        await admin.query(`CREATE DATABASE ${dbName}`)
        await admin.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const m of MIGRATIONS) {
            await db.query(sql(m))
            if (m === "20260920000000_team_leader") await db.query(BEFORE_ROLES)
        }
        await db.query(`UPDATE "Company" SET timezone = 'Africa/Cairo'`)
        await db.query(`INSERT INTO "SuperAdmin"(id, email, username, password, "firstName", "lastName", "updatedAt") VALUES ('sa1', 'sa1@x', 'sa1', 'p', 'Sara', 'Admin', now()), ('sa2', 'sa2@x', 'sa2', 'p', 'Samir', 'Admin', now())`)
        await db.query(`INSERT INTO "CheckInPhone"(id, "companyId", "userId", "publicKey", "keyFingerprint", platform, model) VALUES ('ph1', 'c1', 'e1', 'k1', 'f1', 'ANDROID', 'Pixel 8')`)
        process.env.POSTGRES_PRISMA_URL = url.toString()
    }, 180_000)

    afterAll(async () => {
        await (await import("@/lib/prisma")).prisma.$disconnect()
        await db?.end()
        const admin = new Client({ connectionString: ADMIN_URL })
        await admin.connect()
        await admin.query(`DROP DATABASE IF EXISTS ${dbName}`)
        await admin.end()
    })

    let made = 0
    const refused = (userId: string, reason: string, at: Date, phoneId: string | null = null, companyId = "c1") =>
        db.query(`INSERT INTO "CheckInRefusal"(id, "companyId", "userId", "phoneId", reason, at) VALUES ($1, $2, $3, $4, $5, $6)`, [`r${made++}`, companyId, userId, phoneId, reason, at.toISOString().slice(0, 23)])
    const notices = async () => (await db.query(`SELECT "superAdminId", read, "messageParams" FROM "Notification" WHERE type = 'ATTENDANCE_REFUSALS' ORDER BY "createdAt", "superAdminId"`)).rows

    it("is raised once for each Super Admin, however many are refused at the same moment", async () => {
        for (let i = 0; i < 4; i++) for (const person of ["e1", "e2", "e3"]) await refused(person, "BAD_SIGNATURE", minutesAgo(60 - i), person === "e1" ? "ph1" : null)
        await refused("f1", "BAD_SIGNATURE", minutesAgo(30), null, "c2")
        await Promise.all([RefusalAlerts.check("c1"), RefusalAlerts.check("c1"), RefusalAlerts.check("c1"), RefusalAlerts.check("c2")])
        expect((await notices()).map(n => n.superAdminId)).toEqual(["sa1", "sa2"])
        expect((await notices())[0].messageParams).toMatchObject({ company: "One", count: 12, usual: 0 })
    })

    it("is listed with why and whose, the most first, and the phone it last came from", async () => {
        await refused("e2", "MOCK_LOCATION", minutesAgo(10))
        await refused("e3", "MONTH_LOCKED", minutesAgo(5))
        const [rise, ...others] = await RefusalAlerts.open()
        expect(others).toEqual([])
        expect(rise).toMatchObject({ companyId: "c1", name: "One", refused: 13, usual: 0, people: 3, refusedBy: { BAD_SIGNATURE: 12, MOCK_LOCATION: 1 } })
        expect(rise.byPerson.map(p => [p.name, p.refused])).toEqual([["Eman Two", 5], ["Ehab One", 4], ["Essam Three", 4]])
        expect(rise.byPerson[0]).toMatchObject({ refusedBy: { BAD_SIGNATURE: 4, MOCK_LOCATION: 1 }, phone: null })
        expect(rise.byPerson[1].phone).toEqual({ model: "Pixel 8", platform: "ANDROID" })
        expect(rise.since).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/)
    })

    it("stays when everything is marked read, and goes for them all once one has reviewed it", async () => {
        await NotificationService.markAllAsRead("sa1")
        expect((await notices()).every(n => !n.read)).toBe(true)
        expect(await RefusalAlerts.review("c1", { superAdminId: "sa1" })).toBe(true)
        expect(await RefusalAlerts.review("c1", { superAdminId: "sa2" })).toBe(false)
        expect((await notices()).every(n => n.read)).toBe(true)
        expect(await RefusalAlerts.open()).toEqual([])
        const { rows } = await db.query(`SELECT "superAdminId", "companyId", details FROM "AuditLog" WHERE action = 'REVIEW_REFUSED_CHECK_INS'`)
        expect(rows).toEqual([{ superAdminId: "sa1", companyId: "c1", details: { refused: 13, people: 3 } }])
        // Those refused before it count no more.
        await RefusalAlerts.check("c1")
        expect(await notices()).toHaveLength(2)
    })
})

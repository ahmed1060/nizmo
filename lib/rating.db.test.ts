import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { encodeGrants } from "./permissions/grants"
import { withGrants } from "./permissions/test-actors"

/**
 * Rating finished work (LATER_CHANGES_PLAN.md §7.6; DESIGN.md §5.5), against
 * a real Postgres built from the migrations, with made-up people: work
 * approved from now on waits for its rating, a rating gives each person their
 * points once, and taking the work back takes them back.
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

const route = vi.hoisted(() => ({ session: null as unknown }))
vi.mock("next-auth", () => ({ getServerSession: async () => route.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))

vi.mock("@/lib/storage", () => ({ supabase: { storage: { from: () => ({ exists: async () => ({ data: true }), remove: async () => ({ data: [], error: null }) }) } }, uploadToCloud: async () => { throw new Error("no uploads here") } }))

// Amal is the company's Admin, Tarek leads Ehab and Eman, Essam has no leader.
const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now()), ('c2', 'Two', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'),
 ('t1', 't1@x', 'p', 'Tarek', 'One', 'TEAM_LEADER', 2026, 't1', 'c1'),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1'),
 ('e2', 'e2@x', 'p', 'Eman', 'One', 'EMPLOYEE', 2026, 'e2', 'c1'),
 ('e3', 'e3@x', 'p', 'Essam', 'One', 'EMPLOYEE', 2026, 'e3', 'c1'),
 ('o1', 'o1@x', 'p', 'Omar', 'Two', 'ADMIN', 2026, 'o1', 'c2');
UPDATE "User" SET "teamLeaderId" = 't1' WHERE id IN ('e1', 'e2');
INSERT INTO "SuperAdmin"(id, email, password, "firstName", "lastName", username, "updatedAt") VALUES ('sa', 'sa@x', 'p', 'Sam', 'Admin', 'sa', now());
`

const as = (id: string, role: string, companyId = "c1") => ({ user: withGrants({ id, role, companyId, name: `${role} ${id}` }) })
const ADMIN = as("a1", "ADMIN")
const LEADER = as("t1", "TEAM_LEADER")
const OTHER_ADMIN = as("o1", "ADMIN", "c2")
const EMPLOYEE = as("e3", "EMPLOYEE")
const good = (userId: string, points = 8) => ({ userId, points, tags: ["ON_TIME"], note: "" })

describe.skipIf(!ADMIN_URL)("rating finished work, in Postgres", () => {
    const dbName = `rating_test_${Date.now()}`
    let db: Client
    let dbUrl = ""
    let Rating: typeof import("@/lib/services/rating.service").RatingService
    let Tasks: typeof import("@/lib/services/task.service").TaskService
    let Obligations: typeof import("@/lib/services/obligation.service").ObligationService
    let stillToRecur: typeof import("@/lib/services/obligation.service").stillToRecur
    let prisma: typeof import("@/lib/prisma").prisma

    const refusal = async (p: Promise<unknown>) => {
        try {
            await p
        } catch (e) {
            return (e as Error).message
        }
        throw new Error("Not refused")
    }
    const points = async (...ids: string[]) => (await db.query(`SELECT id, "totalDifficultyPoints" AS p FROM "User" WHERE id = ANY($1) ORDER BY id`, [ids])).rows.map(r => `${r.id} ${r.p}`)
    const taskOf = async (id: string) => (await db.query(`SELECT status::text, "ratingDue" AS due, "paymentStatus"::text AS paid FROM "Task" WHERE id = $1`, [id])).rows[0]
    const obligationOf = async (id: string) => (await db.query(`SELECT status, "ratingDue" AS due FROM "Obligation" WHERE id = $1`, [id])).rows[0]
    // A Rate later asked for before it was taken away (LATER_CHANGES_PLAN.md §7.56):
    // such rows can still be in the database, so they're still reminded once, and
    // dropped when the work is rated, reverted or deleted.
    const askedEarlier = async (kind: "TASK" | "OBLIGATION", id: string, actor: { user: { id: string } }) => {
        await prisma.ratingLater.create({ data: { ...(kind === "TASK" ? { taskId: id } : { obligationId: id }), userId: actor.user.id } })
    }
    /** A task handed in by these people, its cost and typed points as given. */
    const task = async (id: string, people: string[], { cost = 0, difficulty = 5, status = "PENDING_CONFIRMATION", ratingDue = false, companyId = "c1" } = {}) => {
        const shares = Object.fromEntries(people.map(p => [p, cost / people.length]))
        await db.query(`INSERT INTO "Task"(id, title, description, status, deadline, "companyId", "updatedAt", "totalCost", "memberCosts", difficulty, "ratingDue")
            VALUES ($1, $1, 'Made up', $2::"TaskStatus", now() + interval '3 days', $3, now(), $4, $5, $6, $7)`, [id, status, companyId, cost, JSON.stringify(shares), difficulty, ratingDue])
        for (const p of people) await db.query(`INSERT INTO "_MultipleAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }
    const obligation = async (id: string, people: string[], { recurrence = "ONE_TIME", status = "PENDING_CONFIRMATION" } = {}) => {
        await db.query(`INSERT INTO "Obligation"(id, title, description, recurrence, deadline, status, "companyId", "updatedAt", difficulty)
            VALUES ($1, $1, 'Made up', $2, now() + interval '3 days', $3, 'c1', now(), 4)`, [id, recurrence, status])
        for (const p of people) await db.query(`INSERT INTO "_ObligationAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }

    beforeAll(async () => {
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`CREATE DATABASE ${dbName}`)
        await a.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        dbUrl = url.toString()
        db = new Client({ connectionString: dbUrl })
        await db.connect()
        for (const m of MIGRATIONS) {
            await db.query(sql(m))
            if (m === "20260920000000_team_leader") await db.query(PEOPLE)
        }
        process.env.POSTGRES_PRISMA_URL = url.toString()
        Rating = (await import("@/lib/services/rating.service")).RatingService
        Tasks = (await import("@/lib/services/task.service")).TaskService
        const obligations = await import("@/lib/services/obligation.service")
        Obligations = obligations.ObligationService
        stillToRecur = obligations.stillToRecur
        prisma = (await import("@/lib/prisma")).prisma
    }, 180_000)

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    describe("employee appraisal", () => {
        it("inherits rating grants and starts off for existing companies", async () => {
            const service = (await import("@/lib/services/appraisal.service")).AppraisalService
            expect(await service.settings("c1")).toMatchObject({ employeeAppraisal: false, appraisalTopForEveryone: false })
            const { rows } = await db.query(`SELECT r."builtIn", g."scope" FROM "Role" r
                JOIN "RoleGrant" g ON g."roleId" = r.id
                WHERE r."companyId" = 'c1' AND g.permission = 'employees.view_appraisal' ORDER BY r."builtIn"`)
            expect(rows).toEqual(expect.arrayContaining([{ builtIn: "ADMIN", scope: "COMPANY" }, { builtIn: "TEAM_LEADER", scope: "TEAM" }]))
            expect(rows).toHaveLength(2)
        })

        it("counts finished ratings by kind and company month; scopes profiles and the top three", async () => {
            const service = (await import("@/lib/services/appraisal.service")).AppraisalService
            const now = new Date("2026-11-15T12:00:00Z")
            const e1 = { id: "e1", companyId: "c1", teamLeaderId: "t1" }
            const e2 = { id: "e2", companyId: "c1", teamLeaderId: "t1" }
            const outside = { id: "e3", companyId: "c1", teamLeaderId: null }
            const e1Actor = as(e1.id, "EMPLOYEE").user
            expect(await service.profile(e1Actor, e1, "month", now)).toBeNull()
            expect(await service.mayShare(ADMIN.user, "c1")).toBe(false)
            await db.query(`UPDATE "Company" SET "employeeAppraisal" = true, timezone = 'Africa/Cairo' WHERE id = 'c1'`)
            await db.query(`INSERT INTO "OwnerPeriod" (id, "userId", "startsAt")
                VALUES ('appraisal-owner', 'a1', '2026-10-31T22:00:00Z')`)
            try {
                expect(await service.mayShare(ADMIN.user, "c1")).toBe(true)
                expect(await service.mayShare(OTHER_ADMIN.user, "c1")).toBe(false)
                expect(await service.profile(e1Actor, e2, "month", now)).toBeNull()
                expect(await service.profile(LEADER.user, outside, "month", now)).toBeNull()
                expect(await service.profile(OTHER_ADMIN.user, e1, "month", now)).toBeNull()
                expect((await service.profile(e1Actor, e1, "month", now))?.overall.percent).toBeNull()
                for (const n of [1, 2, 3, 4]) {
                    const id = `appraisal-task-${n}`
                    await task(id, ['a1', 'e1', 'e2', 'e3'], { status: "COMPLETED", ratingDue: true })
                    const at = n === 4 ? '2026-10-31T21:59:00Z' : '2026-10-31T22:00:00Z'
                    for (const [person, score] of [['a1', 10], ['e1', 8], ['e2', 8], ['e3', 9]] as const) {
                        if (person === 'e2' && n === 4) continue
                        await db.query(`INSERT INTO "WorkRating"(id,"taskId","userId",points,tags,"createdAt")
                            VALUES ($1,$2,$3,$4,ARRAY['ON_TIME'],$5)`, [`${id}-${person}`, id, person, score, at])
                    }
                }
                await task("appraisal-unrated", ["e1"], { status: "COMPLETED", ratingDue: true })
                await task("appraisal-old", ["e1"], { status: "COMPLETED" })
                await task("appraisal-awaiting", ["e1"], { status: "AWAITING_RATING", ratingDue: true })
                await obligation("appraisal-obligation", ["e1"], { status: "COMPLETED" })
                await db.query(`INSERT INTO "WorkRating"(id,"obligationId","userId",points,tags,"createdAt")
                    VALUES ('appraisal-ob', 'appraisal-obligation', 'e1', 8, ARRAY['ON_TIME'], '2026-11-10T12:00:00Z')`)
                expect(await service.profile(LEADER.user, e1, "month", now)).toMatchObject({
                    overall: { points: 32, count: 4, percent: 80 }, tasks: { count: 3 }, obligations: { count: 1 },
                })
                expect(await service.profile(LEADER.user, e1, "all", now)).toMatchObject({ overall: { count: 5 }, unrated: 1 })
                // Rated at 23:59 on 31 October in Cairo: last month's, and this year's; nothing was last year (§7.72).
                expect(await service.profile(LEADER.user, e1, "last_month", now)).toMatchObject({ overall: { points: 8, count: 1 } })
                expect(await service.profile(LEADER.user, e1, "year", now)).toMatchObject({ overall: { count: 5 } })
                expect(await service.profile(LEADER.user, e1, "last_year", now)).toMatchObject({ overall: { count: 0, percent: null }, recent: [] })
                // A custom period has both of its days whole.
                expect(await service.profile(LEADER.user, e1, "2026-10-31..2026-10-31", now)).toMatchObject({ overall: { count: 1 } })
                expect(await service.profile(LEADER.user, e1, "2026-11-01..2026-11-10", now)).toMatchObject({ overall: { count: 4 } })
                expect((await service.top(ADMIN.user, "c1", "month", now))?.map(r => r.id)).toEqual(["e3", "e1", "e2"])
                // One rated each last month: nobody's ranked in it, and who sees the card still does.
                expect(await service.top(ADMIN.user, "c1", "last_month", now)).toEqual([])
                const { GET } = await import("@/app/api/users/route")
                const list = async (actor: typeof ADMIN, page: number, more = "&sort=performance") => {
                    route.session = actor
                    const res = await GET(new Request(`http://localhost/api/users?appraisal=1&owners=leave&period=2026-11-01..2026-11-30&limit=1&page=${page}${more}`))
                    expect(res.status).toBe(200)
                    return (await res.json()).data
                }
                const first = await list(ADMIN, 1)
                expect(first.data).toMatchObject([{ id: "e3", performance: { percent: 90 }, place: 1 }])
                expect(first.data[0]).not.toHaveProperty("totalDifficultyPoints")
                expect((await list(ADMIN, 2)).data).toMatchObject([{ id: "e1", performance: { percent: 80 }, place: 2 }])
                // Not told how to sort, by performance for whoever sees it; a filter leaves each one's place as it was (§7.72).
                expect((await list(ADMIN, 1, "&sort=default")).data).toMatchObject([{ id: "e3", place: 1 }])
                expect((await list(ADMIN, 1, "&sort=default&teamLeaderId=t1")).data).toMatchObject([{ id: "e1", place: 2 }])
                expect((await list(ADMIN, 1, "&sort=name")).data[0]).not.toHaveProperty("place")
                expect((await list(LEADER, 1)).data).toMatchObject([{ id: "e1", performance: { percent: 80 } }])
                expect((await service.top(LEADER.user, "c1", "month", now))?.map(r => r.id)).toEqual(["e1", "e2"])
                // A team's holder is ranked with their team (the owner, 10 December).
                for (const n of [1, 2, 3]) await db.query(`INSERT INTO "WorkRating"(id,"taskId","userId",points,tags,"createdAt")
                    VALUES ($1,$2,'t1',9,ARRAY['ON_TIME'],'2026-11-05T12:00:00Z')`, [`appraisal-task-${n}-t1`, `appraisal-task-${n}`])
                expect((await service.top(LEADER.user, "c1", "month", now))?.map(r => r.id)).toEqual(["t1", "e1", "e2"])
                await db.query(`DELETE FROM "WorkRating" WHERE "userId" = 't1' AND id LIKE 'appraisal-%'`)
                // This month's unrated work is counted by when it was completed unrated, not when it last changed (PR 494, PR 495).
                await db.query(`UPDATE "Task" SET "completedUnratedAt" = '2026-11-05T12:00:00Z', "updatedAt" = '2026-12-02T12:00:00Z' WHERE id = 'appraisal-unrated'`)
                expect(await service.profile(LEADER.user, e1, "month", now)).toMatchObject({ unrated: 1 })
                await task("appraisal-unrated-october", ["e1"], { status: "COMPLETED", ratingDue: true })
                await db.query(`UPDATE "Task" SET "completedUnratedAt" = '2026-10-20T12:00:00Z', "updatedAt" = '2026-11-12T12:00:00Z' WHERE id = 'appraisal-unrated-october'`)
                expect(await service.profile(LEADER.user, e1, "month", now)).toMatchObject({ unrated: 1 })
                expect(await service.profile(LEADER.user, e1, "all", now)).toMatchObject({ unrated: 2 })
                await db.query(`DELETE FROM "Task" WHERE id = 'appraisal-unrated-october'`)
                expect(await service.top(e1Actor, "c1", "month", now)).toBeNull()
                await db.query(`UPDATE "Company" SET "appraisalTopForEveryone" = true WHERE id = 'c1'`)
                expect((await service.top(e1Actor, "c1", "month", now))?.map(r => [r.id, r.link])).toEqual([
                    ["e3", false], ["e1", true], ["e2", false],
                ])
                // Picked for the team, a Team Leader's Home has their team's, and someone with no team has none (§7.74).
                expect((await service.top(LEADER.user, "c1", "month", now, { teamOnly: true }))?.map(r => r.id)).toEqual(["e1", "e2"])
                expect(await service.top(e1Actor, "c1", "month", now, { teamOnly: true })).toBeNull()
                const beforeArchive = await service.profile(LEADER.user, e1, "month", now)
                const topBeforeArchive = await service.top(ADMIN.user, "c1", "month", now)
                const listBeforeArchive = await list(ADMIN, 2)
                await Obligations.update("appraisal-obligation", { status: "ARCHIVED" }, ADMIN)
                expect(await service.profile(LEADER.user, e1, "month", now)).toEqual(beforeArchive)
                expect(await service.top(ADMIN.user, "c1", "month", now)).toEqual(topBeforeArchive)
                expect((await list(ADMIN, 2)).data[0].performance).toEqual(listBeforeArchive.data[0].performance)

                await db.query(`DELETE FROM "WorkRating" WHERE "userId" = 'e3' AND id LIKE 'appraisal-%'`)
                expect(await service.top(e1Actor, "c1", "month", now)).toEqual([])
                expect(await service.profile(e1Actor, e2, "month", now)).toBeNull()
            } finally {
                await db.query(`DELETE FROM "Task" WHERE id LIKE 'appraisal-%'`)
                await db.query(`DELETE FROM "Obligation" WHERE id = 'appraisal-obligation'`)
                await db.query(`DELETE FROM "OwnerPeriod" WHERE id = 'appraisal-owner'`)
                await db.query(`UPDATE "Company" SET "employeeAppraisal" = false, "appraisalTopForEveryone" = false WHERE id = 'c1'`)
            }
        })
    })

    describe("optional ratings", () => {
        it("converts existing waiting work, stops reminders, keeps approval and payment, and credits the completion month", async () => {
            const { CompanyService } = await import("@/lib/services/company.service")
            const { AppraisalService } = await import("@/lib/services/appraisal.service")
            const company = (values: { taskRatingOptional?: boolean; obligationRatingOptional?: boolean; employeeAppraisal?: boolean }) =>
                CompanyService.update({ id: "c1", ...values }, ADMIN)
            const id = (name: string) => `optional-${name}`
            const at = new Date("2026-11-30T21:58:00Z")
            const november = new Date("2026-11-30T21:59:00Z")
            const original = await prisma.user.findMany({
                where: { id: { in: ["e1", "e2"] } }, select: { id: true, totalDifficultyPoints: true },
            })
            try {
                expect(await prisma.company.findUnique({ where: { id: "c1" } })).toMatchObject({
                    taskRatingOptional: false, obligationRatingOptional: false,
                })
                await task(id("waiting"), ["e1"])
                await obligation(id("waiting-ob"), ["e2"])
                await Tasks.review(id("waiting"), ADMIN, { status: "APPROVED" })
                await Obligations.update(id("waiting-ob"), { status: "APPROVED" }, ADMIN)
                await askedEarlier("TASK", id("waiting"), ADMIN)
                await askedEarlier("OBLIGATION", id("waiting-ob"), ADMIN)
                expect(await Rating.waitingFor(ADMIN.user)).toEqual({ tasks: 1, obligations: 1 })
                const unchanged = await points("e1", "e2")

                await company({ taskRatingOptional: true, employeeAppraisal: true })
                expect(await taskOf(id("waiting"))).toMatchObject({ status: "COMPLETED", due: true })
                expect(await obligationOf(id("waiting-ob"))).toMatchObject({ status: "AWAITING_RATING" })
                expect(await Rating.waitingFor(ADMIN.user)).toEqual({ tasks: 0, obligations: 1 })
                expect(await Rating.pageFor("TASK", id("waiting"), ADMIN.user)).toMatchObject({ mayRate: true, unrated: true })
                expect(await Rating.pageFor("TASK", id("waiting"), as("e1", "EMPLOYEE").user)).toMatchObject({
                    mayRate: false, unrated: true, ownUnrated: true, ratings: [],
                })
                await company({ obligationRatingOptional: true })
                expect(await obligationOf(id("waiting-ob"))).toMatchObject({ status: "COMPLETED", due: true })
                expect(await Rating.waitingFor(ADMIN.user)).toEqual({ tasks: 0, obligations: 0 })
                expect(await Rating.remind(new Date(Date.now() + 86_400_000))).toBe(0)
                expect(await points("e1", "e2")).toEqual(unchanged)

                await task(id("costly"), ["e1"], { cost: 120 })
                await task(id("bulk"), ["e2"], { cost: 90 })
                await obligation(id("approved-ob"), ["e2"])
                await Tasks.review(id("costly"), ADMIN, { status: "APPROVED" })
                await Tasks.review(id("bulk"), ADMIN, { status: "APPROVED" })
                await Obligations.update(id("approved-ob"), { status: "APPROVED" }, ADMIN)
                expect(await taskOf(id("costly"))).toMatchObject({ status: "APPROVED", paid: "PENDING_PAYMENT" })
                expect(await obligationOf(id("approved-ob"))).toMatchObject({ status: "COMPLETED", due: true })
                await company({ taskRatingOptional: false, obligationRatingOptional: false })
                await Tasks.updatePayment(id("costly"), ADMIN, { paymentStatus: "PAID" })
                await Tasks.bulkUpdatePayment([id("bulk")], ADMIN, "e2")
                expect(await taskOf(id("costly"))).toMatchObject({ status: "COMPLETED", paid: "PAID" })
                expect(await taskOf(id("bulk"))).toMatchObject({ status: "COMPLETED", paid: "PAID" })
                await Tasks.updatePayment(id("costly"), ADMIN, { paymentStatus: "PENDING_PAYMENT" })
                await Tasks.updatePayment(id("costly"), ADMIN, { paymentStatus: "PAID" })
                expect(await points("e1", "e2")).toEqual(unchanged)

                const notices = (await db.query(`SELECT "relatedId", type FROM "Notification"
                    WHERE "relatedId" LIKE 'optional-%' AND type LIKE '%COMPLETED_UNRATED' ORDER BY "relatedId"`)).rows
                expect(notices.map(r => r.relatedId)).toEqual(["approved-ob", "bulk", "costly", "waiting", "waiting-ob"].map(id))
                await task(id("required"), ["e1"])
                await obligation(id("required-ob"), ["e2"])
                await Tasks.review(id("required"), ADMIN, { status: "APPROVED" })
                await Obligations.update(id("required-ob"), { status: "APPROVED" }, ADMIN)
                expect(await taskOf(id("required"))).toMatchObject({ status: "AWAITING_RATING" })
                expect(await obligationOf(id("required-ob"))).toMatchObject({ status: "AWAITING_RATING" })

                // Left unrated, they wait with the rest once the company asks for ratings again (UI_PLAN.md §4.9).
                const listWaiting = async (kind: "tasks" | "obligations") => {
                    const handler = kind === "tasks" ? await import("@/app/api/tasks/route") : await import("@/app/api/obligations/route")
                    route.session = ADMIN
                    const result = await handler.GET(new Request(`http://localhost/api/${kind}?status=AWAITING_RATING`))
                    expect(result.status).toBe(200)
                    const body = (await result.json()).data
                    return body.data.map((row: { id: string }) => row.id).filter((row: string) => row.startsWith(id(""))).sort()
                }
                expect(await listWaiting("tasks")).toEqual(["bulk", "costly", "required", "waiting"].map(id))
                expect(await listWaiting("obligations")).toEqual(["approved-ob", "required-ob", "waiting-ob"].map(id))

                await db.query(`UPDATE "Task" SET "completedUnratedAt" = $1 WHERE id = $2`, [at, id("waiting")])
                const e1 = { id: "e1", companyId: "c1", teamLeaderId: "t1" }
                expect(await AppraisalService.profile(ADMIN.user, e1, "month", november)).toMatchObject({
                    overall: { count: 0, percent: null }, unrated: 1,
                })
                await Rating.rate("TASK", id("waiting"), ADMIN, [good("e1", 8)])
                expect(await Rating.pageFor("TASK", id("waiting"), ADMIN.user)).toMatchObject({ mayRate: false, ratings: [{ points: 8 }] })
                expect(await listWaiting("tasks")).toEqual(["bulk", "costly", "required"].map(id))
                expect(await refusal(Rating.rate("TASK", id("waiting"), ADMIN, [good("e1", 8)]))).toBe("RATING_NOT_AWAITING")
                expect(await Rating.monthFor("e1", "Africa/Cairo", november)).toMatchObject({ points: 8, count: 1 })
                expect(await AppraisalService.profile(ADMIN.user, e1, "month", november)).toMatchObject({
                    overall: { count: 1, percent: 80 }, unrated: 0,
                })
                expect(await Rating.monthFor("e1", "Africa/Cairo", new Date("2026-12-02T12:00:00Z"))).toMatchObject({ points: 0, count: 0 })
                await Rating.rate("OBLIGATION", id("waiting-ob"), ADMIN, [good("e2", 9)])
                expect(await obligationOf(id("waiting-ob"))).toMatchObject({ status: "COMPLETED" })

                await company({ obligationRatingOptional: true })
                await Obligations.update(id("waiting-ob"), { status: "APPROVED" }, ADMIN)
                expect(await Rating.pageFor("OBLIGATION", id("waiting-ob"), ADMIN.user)).toMatchObject({
                    mayRate: true, unrated: true, ratings: [],
                })
                expect(await points("e2")).toEqual(unchanged.filter(row => row.startsWith("e2 ")))
                await Rating.rate("OBLIGATION", id("waiting-ob"), ADMIN, [good("e2", 7)])
                expect(await Rating.pageFor("OBLIGATION", id("waiting-ob"), ADMIN.user)).toMatchObject({ ratings: [{ points: 7 }] })
                const restored = original.find(row => row.id === "e2")!.totalDifficultyPoints + 7
                expect(await points("e2")).toEqual([`e2 ${restored}`])

                await company({ obligationRatingOptional: false })
                await Obligations.update(id("approved-ob"), { status: "APPROVED" }, ADMIN)
                expect(await prisma.obligation.findUnique({ where: { id: id("approved-ob") } })).toMatchObject({
                    status: "AWAITING_RATING", completedUnratedAt: null,
                })
                await Rating.rate("OBLIGATION", id("approved-ob"), ADMIN, [good("e2", 8)])
                expect(await prisma.workRating.findFirst({ where: { obligationId: id("approved-ob") } })).toMatchObject({
                    points: 8, workCompletedAt: null,
                })
            } finally {
                for (const { id, totalDifficultyPoints } of original) {
                    await prisma.user.update({ where: { id }, data: { totalDifficultyPoints } })
                }
                await db.query(`DELETE FROM "Notification" WHERE "relatedId" LIKE 'optional-%'`)
                await db.query(`DELETE FROM "Task" WHERE id LIKE 'optional-%'`)
                await db.query(`DELETE FROM "Obligation" WHERE id LIKE 'optional-%'`)
                await company({ taskRatingOptional: false, obligationRatingOptional: false, employeeAppraisal: false })
            }
        }, 30_000)
    })

    describe("return to in progress", () => {
        const reason = "The report needs corrections"
        const lead = { user: { ...LEADER.user, grants: encodeGrants({ "tasks.revert": "TEAM", "obligations.revert": "TEAM" }) } }
        const manager = { user: { ...ADMIN.user, grants: encodeGrants({ "tasks.revert": "COMPANY", "obligations.revert": "COMPANY" }) } }

        it("checks task scope, assignees and paid shares under the work lock", async () => {
            await task("return-task", ["e1"])
            await task("return-mixed", ["e1", "e3"], { status: "COMPLETED" })
            await task("return-own", ["a1"], { status: "COMPLETED" })
            await task("return-paid", ["e1", "e2"], { status: "APPROVED", cost: 20 })
            await task("return-cross", ["o1"], { status: "COMPLETED", companyId: "c2" })
            // A cost paid back on its own, queued for a payslip: no share is marked paid (PR 500).
            await task("return-queued", ["e1"], { status: "COMPLETED", cost: 30 })
            await db.query(`INSERT INTO "TaskCost"(id, "taskId", "authorId", amount, "fromAdvance") VALUES ('return-queued-cost', 'return-queued', 'e1', 30, 0)`)
            await db.query(`INSERT INTO "Expense"(id, "companyId", "userId", "taskCostId", amount, "spentOn", purpose, status, "decidedAt", "updatedAt", "payWay", "payslipYear", "payslipMonth")
                VALUES ('return-queued-receipt', 'c1', 'e1', 'return-queued-cost', 30, now(), 'Travel', 'APPROVED', now(), now(), 'PAYSLIP', 2026, 12)`)
            try {
                await db.query(`UPDATE "Task" SET "memberPaymentStatus" = '{"e1":"PAID","e2":"PENDING_PAYMENT"}' WHERE id = 'return-paid'`)
                await Tasks.review("return-task", ADMIN, { status: "APPROVED" })
                const before = await points("e1")
                await Rating.rate("TASK", "return-task", ADMIN, [good("e1", 8)])
                expect(await refusal(Tasks.revert("return-task", ADMIN, { reason }))).toBe("WORK_REVERT_NOT_ALLOWED")
                expect(await refusal(Tasks.revert("return-task", lead, { reason: "  " }))).toBe("WORK_REVERT_REASON_NEEDED")
                expect(await refusal(Tasks.revert("return-task", lead, { reason, days: 2 }))).toBe("NOT_PAST_DEADLINE")
                expect(await refusal(Tasks.revert("return-mixed", lead, { reason }))).toBe("WORK_REVERT_NOT_ALLOWED")
                expect(await refusal(Tasks.revert("return-own", manager, { reason }))).toBe("WORK_REVERT_NOT_ALLOWED")
                expect(await refusal(Tasks.revert("return-cross", manager, { reason }))).toBe("WORK_REVERT_NOT_ALLOWED")
                expect(await refusal(Tasks.revert("return-paid", lead, { reason }))).toBe("WORK_REVERT_TASK_PAID")
                expect(await refusal(Tasks.revert("return-queued", lead, { reason }))).toBe("WORK_REVERT_TASK_PAID")

                await db.query(`UPDATE "Task" SET deadline = now() - interval '6 day' WHERE id = 'return-task'`)
                const { deadline } = (await prisma.task.findUniqueOrThrow({ where: { id: "return-task" } }))
                expect(await refusal(Tasks.revert("return-task", lead, { reason }))).toBe("WORK_REVERT_DEADLINE_NEEDED")
                route.session = lead
                const { POST } = await import("@/app/api/tasks/[id]/revert/route")
                const request = () => POST(new Request("http://localhost/api/tasks/return-task/revert", {
                    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: `  ${reason}  `, days: 2 }),
                }), { params: Promise.resolve({ id: "return-task" }) })
                expect((await request()).status).toBe(200)
                expect((await request()).status).toBe(409)
                const saved = await prisma.task.findUniqueOrThrow({ where: { id: "return-task" } })
                expect(saved).toMatchObject({ status: "IN_PROGRESS", deadline, ratingDue: false, ratingOptional: false, lastStatusUpdateBy: "TEAM_LEADER TEAM_LEADER t1" })
                expect(saved.extendedTo!.getTime()).toBeGreaterThan(Date.now())
                expect(await points("e1")).toEqual(before)
                expect(await prisma.workRating.count({ where: { taskId: saved.id } })).toBe(0)
                expect(await prisma.notification.findMany({ where: { relatedId: saved.id, type: "TASK_REVERTED" } })).toMatchObject([
                    { userId: "e1", messageKey: "notice_work_sent_back", messageParams: { title: saved.title, reason } },
                ])
                expect(await prisma.auditLog.findMany({ where: { entityId: saved.id, action: "REVERT_TASK" } })).toMatchObject([
                    { userId: "t1", details: { reason, from: deadline.toISOString(), to: saved.extendedTo!.toISOString() } },
                ])
            } finally {
                await db.query(`DELETE FROM "Expense" WHERE id = 'return-queued-receipt'`)
                await db.query(`DELETE FROM "Task" WHERE id LIKE 'return-%'`)
            }
        })

        it("keeps the next repeat and requires the scoped, reasoned action for obligations", async () => {
            await obligation("return-obligation", ["e2"], { recurrence: "DAILY", status: "PENDING_CONFIRMATION" })
            await obligation("return-repeat", ["e2"], { recurrence: "DAILY", status: "PENDING" })
            await obligation("return-own-obligation", ["a1"], { status: "PENDING_CONFIRMATION" })
            try {
                await db.query(`UPDATE "Obligation" SET "repeatOfId" = 'return-obligation' WHERE id = 'return-repeat'`)
                expect(await refusal(Obligations.update("return-obligation", { status: "IN_PROGRESS" }, ADMIN))).toBe("WORK_REVERT_ACTION_REQUIRED")
                expect(await refusal(Obligations.revert("return-obligation", ADMIN, { reason }))).toBe("WORK_REVERT_NOT_ALLOWED")
                expect(await refusal(Obligations.revert("return-own-obligation", manager, { reason }))).toBe("WORK_REVERT_NOT_ALLOWED")
                const before = await prisma.obligation.findUniqueOrThrow({ where: { id: "return-obligation" } })
                const saved = await Obligations.revert("return-obligation", lead, { reason })
                expect(saved).toMatchObject({ status: "IN_PROGRESS", deadline: before.deadline, extendedTo: before.extendedTo })
                expect(await prisma.obligation.findUniqueOrThrow({ where: { id: "return-repeat" } })).toMatchObject({ repeatOfId: saved.id })
                expect(await prisma.notification.findMany({ where: { relatedId: saved.id, type: "OBLIGATION_REVERTED" } })).toMatchObject([
                    { userId: "e2", messageKey: "notice_submission_sent_back", messageParams: { title: saved.title, reason } },
                ])
                expect(await refusal(Obligations.update(saved.id, { status: "APPROVED" }, ADMIN))).toBe("WORK_HAND_INS_PENDING")
                await Obligations.update(saved.id, { status: "PENDING_CONFIRMATION" }, as("e2", "EMPLOYEE"))
                await Obligations.update(saved.id, { status: "APPROVED" }, ADMIN)
                expect(await stillToRecur(prisma, { id: saved.id })).toEqual([])

            } finally {
                await db.query(`DELETE FROM "Obligation" WHERE id LIKE 'return-%'`)
            }
        })

        it("adds a person to an overdue round and extends time without losing earlier hand-ins", async () => {
            for (const { table, create, revert, submit, extend } of [
                { table: "Task", create: task, revert: Tasks.revert, submit: (id: string, person: string) => Tasks.submit(id, person, as(person, "EMPLOYEE"), {}), extend: Tasks.extend },
                { table: "Obligation", create: obligation, revert: Obligations.revert, submit: (id: string, person: string) =>
                    Obligations.update(id, { status: "PENDING_CONFIRMATION", handInNote: "Revised" }, as(person, "EMPLOYEE")), extend: Obligations.extend },
            ]) {
                const id = `selected-${table}`
                await create(id, ["e1", "e2", "e3"], { status: "PENDING_CONFIRMATION" })
                const expire = () => db.query(`UPDATE "${table}" SET deadline = now() - interval '2 days', "extendedTo" = NULL WHERE id = $1`, [id])
                expect(await refusal(revert(id, manager, { reason, assigneeIds: [] }))).toBe("WORK_RESUBMISSION_SELECTION")
                const first = await revert(id, manager, { reason, assigneeIds: ["e1"] })
                expect(first.status).toBe("IN_PROGRESS")
                await expire()
                expect(await refusal(revert(id, manager, { reason, assigneeIds: ["e2"] }))).toBe("WORK_REVERT_DEADLINE_NEEDED")
                const second = await revert(id, manager, { reason, assigneeIds: ["e2"], days: 2 })
                expect(second.extendedTo!.getTime()).toBeGreaterThan(Date.now())
                expect(await refusal(revert(id, manager, { reason, assigneeIds: ["e2"] }))).toBe("WORK_RESUBMISSION_SELECTION")
                await expire()
                const root = { user: { id: "sa", role: "SUPER_ADMIN", name: "Root" } }
                await extend(id, { days: 3, reason }, root)
                const afterExtension = await db.query(`SELECT "assigneeHandIns" FROM "${table}" WHERE id = $1`, [id])
                expect(afterExtension.rows[0].assigneeHandIns).toEqual(second.assigneeHandIns)
                expect((await submit(id, "e1")).status).toBe("IN_PROGRESS")
                expect((await submit(id, "e2")).status).toBe("PENDING_CONFIRMATION")
                const notified = await prisma.notification.findMany({
                    where: { relatedId: id, type: `${table.toUpperCase()}_REVERTED` }, select: { userId: true }, orderBy: { userId: "asc" },
                })
                expect(notified).toEqual([{ userId: "e1" }, { userId: "e2" }])
            }
        })

        it("requires a future deadline for overdue Pending confirmation, Awaiting rating and Completed work", async () => {
            for (const { table, create, revert } of [
                { table: "Task", create: task, revert: Tasks.revert },
                { table: "Obligation", create: obligation, revert: Obligations.revert },
            ]) {
                const id = `return-overdue-${table}`
                await create(id, ["e1"], { status: "REJECTED" })
                try {
                    // The extension is the date that counts, including when one has expired.
                    await db.query(`UPDATE "${table}" SET deadline = now() - interval '6 days',
                        "extendedTo" = now() - interval '3 days', "handedInAt" = now() - interval '4 days' WHERE id = $1`, [id])
                    const root = { user: { id: "sa", role: "SUPER_ADMIN", name: "Root" } }
                    expect(await refusal(revert(id, root, { reason, days: 2 }))).toBe("WORK_REVERT_OVERDUE")
                    for (const status of ["PENDING_CONFIRMATION", "AWAITING_RATING", "COMPLETED"]) {
                        // Reuse the same row, restoring its expired effective deadline for each status.
                        await db.query(`UPDATE "${table}" SET status = $2, "extendedTo" = now() - interval '3 days' WHERE id = $1`, [id, status])
                        expect(await refusal(revert(id, lead, { reason }))).toBe("WORK_REVERT_DEADLINE_NEEDED")
                        const saved = await revert(id, lead, { reason, days: 2 })
                        expect(saved).toMatchObject({ status: "IN_PROGRESS" })
                        expect(saved.extendedTo!.getTime()).toBeGreaterThan(Date.now())
                        expect(saved.deadline.getTime()).toBeLessThan(Date.now())
                        if (status === "PENDING_CONFIRMATION") {
                            expect(await prisma.auditLog.findMany({ where: { entityId: id, action: `REVERT_${table.toUpperCase()}` } })).toMatchObject([
                                { details: { handedInAt: saved.handedInAt!.toISOString(), to: saved.extendedTo!.toISOString() } },
                            ])
                            expect(await prisma.notification.findMany({ where: { relatedId: id, messageKey: "notice_submission_sent_back" } })).toMatchObject([
                                { userId: "e1", messageParams: { title: saved.title, reason, date: { date: expect.any(String) }, time: { time: expect.any(String) } } },
                            ])
                        }
                    }
                } finally {
                    await db.query(`DELETE FROM "${table}" WHERE id = $1`, [id])
                }
            }
        })
    })

    describe("a task", () => {
        it("waits for all task assignees and notifies the reviewer once", async () => {
            const id = "individual-hand-in"
            await task(id, ["e1", "e2"], { status: "IN_PROGRESS" })
            await db.query(`UPDATE "Task" SET "createdBy" = 'a1' WHERE id = $1`, [id])
            const first = await Tasks.submit(id, "e1", as("e1", "EMPLOYEE"), {})
            expect(first.status).toBe("IN_PROGRESS")
            expect(first.handedInAt).toBeNull()
            const countNotices = () => prisma.notification.count({ where: { relatedId: id, type: "TASK_SUBMITTED" } })
            expect(await countNotices()).toBe(0)
            expect(await refusal(Tasks.review(id, ADMIN, { status: "APPROVED" }))).toBe("WORK_HAND_INS_PENDING")
            expect(await refusal(Tasks.review(id, ADMIN, { status: "COMPLETED" }))).toBe("WORK_HAND_INS_PENDING")
            expect(await refusal(Tasks.submit(id, "e1", as("e1", "EMPLOYEE"), {}))).toBe("WORK_HAND_IN_ALREADY_RECORDED")
            const last = await Tasks.submit(id, "e2", as("e2", "EMPLOYEE"), {})
            expect(last.status).toBe("PENDING_CONFIRMATION")
            expect(last.handedInAt).toBeInstanceOf(Date)
            // Who made it, and Tarek, who leads both and reviews his team's; each once.
            const told = await prisma.notification.findMany({ where: { relatedId: id, type: "TASK_SUBMITTED" }, select: { userId: true }, orderBy: { userId: "asc" } })
            expect(told.map(n => n.userId)).toEqual(["a1", "t1"])
        })

        it("does not wait on a deleted assignee in either work type", async () => {
            const id = "deleted-assignee-hand-in"
            await task(id, ["e1", "e3"], { status: "IN_PROGRESS" })
            await obligation(id, ["e1", "e3"], { status: "IN_PROGRESS" })
            await db.query(`UPDATE "User" SET status = 'DELETED' WHERE id = 'e3'`)
            try {
                const [taskFinal, obligationFinal] = await Promise.all([
                    Tasks.submit(id, "e1", as("e1", "EMPLOYEE"), {}),
                    Obligations.update(id, { status: "PENDING_CONFIRMATION", handInNote: "Reviewed and filed" }, as("e1", "EMPLOYEE")),
                ])
                expect(taskFinal.status).toBe("PENDING_CONFIRMATION")
                expect(obligationFinal).toMatchObject({
                    status: "PENDING_CONFIRMATION",
                    assigneeHandIns: [{ assigneeId: "e1", note: "Reviewed and filed" }],
                })
            } finally {
                await db.query(`UPDATE "User" SET status = 'ACTIVE' WHERE id = 'e3'`)
            }
        })

        it("approved with nothing to pay waits for its rating, with no points given yet", async () => {
            await task("free", ["e1"], { difficulty: 5 })
            const before = await points("e1")
            await Tasks.review("free", ADMIN, { status: "APPROVED" })
            expect(await taskOf("free")).toMatchObject({ status: "AWAITING_RATING", due: true })
            expect(await points("e1")).toEqual(before)
        })

        it("approved with a cost is paid first, then waits for its rating", async () => {
            await task("costly", ["e2"], { cost: 120 })
            await Tasks.review("costly", ADMIN, { status: "APPROVED" })
            expect(await taskOf("costly")).toMatchObject({ status: "APPROVED", due: true })
            await Tasks.updatePayment("costly", ADMIN, { paymentStatus: "PAID" })
            expect(await taskOf("costly")).toMatchObject({ status: "AWAITING_RATING", paid: "PAID" })
        })

        it("paid again while it's being rated, waits for that rating and stays completed (review on PR 457)", async () => {
            await task("twice", ["e2"], { cost: 120 })
            await Tasks.review("twice", ADMIN, { status: "APPROVED" })
            await Tasks.updatePayment("twice", ADMIN, { paymentStatus: "PAID" })
            // A rating that holds the task, completes it and hasn't finished yet.
            const rater = new Client({ connectionString: dbUrl })
            await rater.connect()
            try {
                await rater.query("BEGIN")
                await rater.query(`SELECT 1 FROM "Task" WHERE id = 'twice' FOR UPDATE`)
                await rater.query(`INSERT INTO "WorkRating"(id, "taskId", "userId", points, tags, "ratedById") VALUES ('wr-twice', 'twice', 'e2', 7, ARRAY['ON_TIME'], 'a1')`)
                await rater.query(`UPDATE "Task" SET status = 'COMPLETED' WHERE id = 'twice'`)
                let done = false
                const paying = Tasks.updatePayment("twice", ADMIN, { paymentStatus: "PAID" }).then(() => { done = true })
                await new Promise(r => setTimeout(r, 400))
                expect(done).toBe(false)
                await rater.query("COMMIT")
                await paying
            } finally {
                await rater.end()
            }
            expect(await taskOf("twice")).toMatchObject({ status: "COMPLETED", paid: "PAID" })
        })

        it("approved before ratings came in finishes as Completed when paid, as it did", async () => {
            await task("old", ["e3"], { cost: 50, status: "APPROVED", ratingDue: false })
            await Tasks.updatePayment("old", ADMIN, { paymentStatus: "PAID" })
            expect(await taskOf("old")).toMatchObject({ status: "COMPLETED", due: false })
        })

        it("approved before ratings came in and reviewed again, gives back the points it was given", async () => {
            await task("again", ["e3"], { cost: 50, status: "APPROVED", ratingDue: false, difficulty: 5 })
            const before = Number((await points("e3"))[0].split(" ")[1])
            await Tasks.review("again", ADMIN, { status: "REJECTED" })
            expect(await taskOf("again")).toMatchObject({ status: "REJECTED", due: false })
            expect(Number((await points("e3"))[0].split(" ")[1])).toBe(before - 5)
        })

        it("rated, each person gets their points once, it's completed, and each is told", async () => {
            await task("pair", ["e1", "e2"])
            await Tasks.review("pair", ADMIN, { status: "APPROVED" })
            await askedEarlier("TASK", "pair", ADMIN)
            const before = (await db.query(`SELECT id, "totalDifficultyPoints" AS p FROM "User" WHERE id IN ('e1', 'e2') ORDER BY id`)).rows.map(r => r.p)
            await Rating.rate("TASK", "pair", ADMIN, [good("e1", 9), { userId: "e2", points: 3, tags: ["LATE"], note: "Send the draft a day earlier." }])
            const after = (await db.query(`SELECT id, "totalDifficultyPoints" AS p FROM "User" WHERE id IN ('e1', 'e2') ORDER BY id`)).rows.map(r => r.p)
            expect(after).toEqual([before[0] + 9, before[1] + 3])
            expect(await taskOf("pair")).toMatchObject({ status: "COMPLETED" })
            const ratings = (await db.query(`SELECT "userId", points, tags, note, "ratedById" FROM "WorkRating" WHERE "taskId" = 'pair' ORDER BY "userId"`)).rows
            expect(ratings).toEqual([
                { userId: "e1", points: 9, tags: ["ON_TIME"], note: null, ratedById: "a1" },
                { userId: "e2", points: 3, tags: ["LATE"], note: "Send the draft a day earlier.", ratedById: "a1" },
            ])
            const told = (await db.query(`SELECT "userId", type, "messageParams" AS params FROM "Notification" WHERE "relatedId" = 'pair' AND type = 'TASK_RATED' ORDER BY "userId"`)).rows
            expect(told.map(n => [n.userId, n.params.points.key])).toEqual([["e1", "rating_points_9"], ["e2", "rating_points_3"]])
            // Rate later is done with, and so is its reminder.
            expect((await db.query(`SELECT count(*)::int AS n FROM "RatingLater" WHERE "taskId" = 'pair'`)).rows[0].n).toBe(0)
            expect((await db.query(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'RATE_TASK' AND "entityId" = 'pair'`)).rows[0].n).toBe(1)
        })

        it("rated by the Super Admin, keeps no rater, as they aren't one of the company's people", async () => {
            await task("root", ["e1"])
            await Tasks.review("root", ADMIN, { status: "APPROVED" })
            await Rating.rate("TASK", "root", { user: { id: "sa", role: "SUPER_ADMIN", name: "Root" } } as never, [good("e1")])
            expect((await db.query(`SELECT "ratedById" FROM "WorkRating" WHERE "taskId" = 'root'`)).rows).toEqual([{ ratedById: null }])
            expect(await taskOf("root")).toMatchObject({ status: "COMPLETED" })
            // Kept as the Super Admin's, in the audit log.
            expect((await db.query(`SELECT "userId", "superAdminId" FROM "AuditLog" WHERE action = 'RATE_TASK' AND "entityId" = 'root'`)).rows).toEqual([{ userId: null, superAdminId: "sa" }])
        })

        it("excluded from rating, is kept as 0 of 0, adds nothing, completes the work and is told as excluded (§7.57)", async () => {
            await task("skip", ["e1", "e2"])
            await Tasks.review("skip", ADMIN, { status: "APPROVED" })
            const before = (await db.query(`SELECT id, "totalDifficultyPoints" AS p FROM "User" WHERE id IN ('e1', 'e2') ORDER BY id`)).rows.map(r => r.p)
            // Whatever else is sent with it, excluded is kept as 0 of 0, no tags, no note.
            await Rating.rate("TASK", "skip", ADMIN, [good("e1", 9), { userId: "e2", excluded: true, points: 2, tags: ["LATE"], note: "ignored" }])
            const after = (await db.query(`SELECT id, "totalDifficultyPoints" AS p FROM "User" WHERE id IN ('e1', 'e2') ORDER BY id`)).rows.map(r => r.p)
            expect(after).toEqual([before[0] + 9, before[1]])
            expect(await taskOf("skip")).toMatchObject({ status: "COMPLETED" })
            const ratings = (await db.query(`SELECT "userId", points, tags, note, excluded FROM "WorkRating" WHERE "taskId" = 'skip' ORDER BY "userId"`)).rows
            expect(ratings).toEqual([
                { userId: "e1", points: 9, tags: ["ON_TIME"], note: null, excluded: false },
                { userId: "e2", points: 0, tags: [], note: null, excluded: true },
            ])
            const told = (await db.query(`SELECT "userId", "messageKey" AS key FROM "Notification" WHERE "relatedId" = 'skip' AND type = 'TASK_RATED' ORDER BY "userId"`)).rows
            expect(told).toEqual([{ userId: "e1", key: "notice_task_rated_titled" }, { userId: "e2", key: "notice_task_rating_excluded" }])
            // The page shows it as excluded; Eman's month leaves it out.
            const page = await Rating.pageFor("TASK", "skip", ADMIN.user)
            expect(page?.ratings.find(r => r.userId === "e2")).toMatchObject({ points: 0, excluded: true })
            expect(page?.ratings.find(r => r.userId === "e1")?.excluded).toBeUndefined()
            const month = await Rating.monthFor("e2", "Africa/Cairo")
            expect(month.recent.some(r => r.taskId === "skip")).toBe(false)
        })

        it("is refused a rating not awaited, by someone who may not, or that leaves anyone out", async () => {
            await task("open", ["e1"], { status: "IN_PROGRESS" })
            expect(await refusal(Rating.rate("TASK", "open", ADMIN, [good("e1")]))).toBe("RATING_NOT_AWAITING")
            await task("ready", ["e1", "e3"])
            await Tasks.review("ready", ADMIN, { status: "APPROVED" })
            expect(await refusal(Rating.rate("TASK", "ready", EMPLOYEE, [good("e1"), good("e3")]))).toBe("RATING_NOT_ALLOWED")
            expect(await refusal(Rating.rate("TASK", "ready", OTHER_ADMIN, [good("e1"), good("e3")]))).toBe("RATING_NOT_ALLOWED")
            // Essam isn't in Tarek's team.
            expect(await refusal(Rating.rate("TASK", "ready", LEADER, [good("e1"), good("e3")]))).toBe("RATING_NOT_ALLOWED")
            expect(await refusal(Rating.rate("TASK", "ready", ADMIN, [good("e1")]))).toBe("RATINGS_NOT_EVERYONE")
            expect(await refusal(Rating.rate("TASK", "ready", ADMIN, [good("e1"), { userId: "e3", points: 2, tags: [], note: " " }]))).toBe("RATING_NOTE_NEEDED")
            expect(await refusal(Rating.rate("TASK", "nope", ADMIN, []))).toBe("TASK_NOT_FOUND")
            expect((await db.query(`SELECT count(*)::int AS n FROM "WorkRating" WHERE "taskId" = 'ready'`)).rows[0].n).toBe(0)
            expect(await taskOf("ready")).toMatchObject({ status: "AWAITING_RATING" })
        })

        it("is rated by their team's leader where everyone on it is in the team", async () => {
            await task("team", ["e1", "e2"])
            await Tasks.review("team", ADMIN, { status: "APPROVED" })
            await Rating.rate("TASK", "team", LEADER, [good("e1"), good("e2")])
            expect(await taskOf("team")).toMatchObject({ status: "COMPLETED" })
        })

        it("is rated once by two raters at the same moment: the second is told it changed", async () => {
            await task("race", ["e1"])
            await Tasks.review("race", ADMIN, { status: "APPROVED" })
            const before = await points("e1")
            const results = await Promise.allSettled([
                Rating.rate("TASK", "race", ADMIN, [good("e1", 6 + 1)]),
                Rating.rate("TASK", "race", LEADER, [good("e1", 10)]),
            ])
            expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1)
            expect(results.map(r => r.status === "rejected" ? (r.reason as Error).message : "ok").sort()).toEqual(["RATING_NOT_AWAITING", "ok"])
            expect((await db.query(`SELECT count(*)::int AS n FROM "WorkRating" WHERE "taskId" = 'race'`)).rows[0].n).toBe(1)
            const gained = Number((await points("e1"))[0].split(" ")[1]) - Number(before[0].split(" ")[1])
            expect([7, 10]).toContain(gained)
        })

        it("rated, then marked unpaid, is still decided: it isn't reviewed again and keeps its points (review on PR 457)", async () => {
            await task("unpaid", ["e2"], { cost: 90 })
            await Tasks.review("unpaid", ADMIN, { status: "APPROVED" })
            await Tasks.updatePayment("unpaid", ADMIN, { paymentStatus: "PAID" })
            await Rating.rate("TASK", "unpaid", ADMIN, [good("e2", 7)])
            await Tasks.updatePayment("unpaid", ADMIN, { paymentStatus: "PENDING_PAYMENT" })
            expect(await taskOf("unpaid")).toMatchObject({ status: "APPROVED", due: true })
            const rated = await points("e2")
            expect(await refusal(Tasks.review("unpaid", ADMIN, { status: "REJECTED" }))).toBe("TASK_ALREADY_DECIDED")
            expect(await refusal(Tasks.review("unpaid", ADMIN, { status: "APPROVED" }))).toBe("TASK_ALREADY_DECIDED")
            expect(await points("e2")).toEqual(rated)
            expect(await taskOf("unpaid")).toMatchObject({ status: "APPROVED", due: true })
            // Paid again, it's completed, as it was.
            await Tasks.updatePayment("unpaid", ADMIN, { paymentStatus: "PAID" })
            expect(await taskOf("unpaid")).toMatchObject({ status: "COMPLETED", due: true })
        })

        it("decided, isn't reviewed again", async () => {
            expect(await refusal(Tasks.review("race", ADMIN, { status: "REJECTED" }))).toBe("TASK_ALREADY_DECIDED")
            expect(await refusal(Tasks.review("free", ADMIN, { status: "APPROVED" }))).toBe("TASK_ALREADY_DECIDED")
        })

        it("reverted by the Super Admin, takes back the points its ratings gave", async () => {
            const before = await points("e1", "e2")
            await Tasks.revert("team", { user: { id: "sa", role: "SUPER_ADMIN", name: "Root" } }, { reason: "More work needed" })
            expect(await taskOf("team")).toMatchObject({ status: "IN_PROGRESS", due: false })
            const after = await points("e1", "e2")
            expect(after.map(r => Number(r.split(" ")[1]))).toEqual(before.map(r => Number(r.split(" ")[1]) - 8))
            expect((await db.query(`SELECT count(*)::int AS n FROM "WorkRating" WHERE "taskId" = 'team'`)).rows[0].n).toBe(0)
        })

        it("reverted while awaiting its rating, drops any Rate later", async () => {
            await task("back", ["e1"])
            await Tasks.review("back", ADMIN, { status: "APPROVED" })
            await askedEarlier("TASK", "back", ADMIN)
            await Tasks.revert("back", { user: { id: "sa", role: "SUPER_ADMIN", name: "Root" } }, { reason: "More work needed" })
            expect(await taskOf("back")).toMatchObject({ status: "IN_PROGRESS", due: false })
            expect((await db.query(`SELECT count(*)::int AS n FROM "RatingLater" WHERE "taskId" = 'back'`)).rows[0].n).toBe(0)
        })

        it("reverted, waits for a rating being given at that moment, and takes it back too (review on PR 457)", async () => {
            await task("held", ["e3"])
            await Tasks.review("held", ADMIN, { status: "APPROVED" })
            const before = await points("e3")
            // A rating that holds the task and hasn't finished yet.
            const rater = new Client({ connectionString: dbUrl })
            await rater.connect()
            try {
                await rater.query("BEGIN")
                await rater.query(`SELECT 1 FROM "Task" WHERE id = 'held' FOR UPDATE`)
                let done = false
                const taking = Tasks.revert("held", { user: { id: "sa", role: "SUPER_ADMIN", name: "Root" } }, { reason: "More work needed" }).then(() => { done = true })
                await new Promise(r => setTimeout(r, 400))
                expect(done).toBe(false)
                await rater.query(`INSERT INTO "WorkRating"(id, "taskId", "userId", points, tags, "ratedById") VALUES ('wr-held', 'held', 'e3', 7, ARRAY['ON_TIME'], 'a1')`)
                await rater.query(`UPDATE "User" SET "totalDifficultyPoints" = "totalDifficultyPoints" + 7 WHERE id = 'e3'`)
                await rater.query("COMMIT")
                await taking
            } finally {
                await rater.end()
            }
            expect(await taskOf("held")).toMatchObject({ status: "IN_PROGRESS", due: false })
            expect((await db.query(`SELECT count(*)::int AS n FROM "WorkRating" WHERE "taskId" = 'held'`)).rows[0].n).toBe(0)
            expect(await points("e3")).toEqual(before)
        })

        it("deleted, takes back the points its ratings gave", async () => {
            await task("gone", ["e3"])
            await Tasks.review("gone", ADMIN, { status: "APPROVED" })
            const before = await points("e3")
            await Rating.rate("TASK", "gone", ADMIN, [good("e3", 7)])
            await Tasks.delete("gone", ADMIN)
            expect(await points("e3")).toEqual(before)
        })
    })

    describe("an obligation", () => {
        it("approved waits for its rating, then rated is completed with each person's points", async () => {
            await obligation("vat", ["e1"])
            await Obligations.update("vat", { status: "APPROVED" }, ADMIN)
            expect(await obligationOf("vat")).toEqual({ status: "AWAITING_RATING", due: true })
            const before = await points("e1")
            await Rating.rate("OBLIGATION", "vat", ADMIN, [good("e1", 6 + 2)])
            expect(await obligationOf("vat")).toEqual({ status: "COMPLETED", due: true })
            expect(Number((await points("e1"))[0].split(" ")[1])).toBe(Number(before[0].split(" ")[1]) + 8)
            expect((await db.query(`SELECT type FROM "Notification" WHERE "relatedId" = 'vat' AND "userId" = 'e1' AND type = 'OBLIGATION_RATED'`)).rows).toHaveLength(1)
        })

        it("waiting for its rating, is completed only by it, and its assignee can't complete it", async () => {
            await obligation("lic", ["e3"])
            await Obligations.update("lic", { status: "APPROVED" }, ADMIN)
            expect(await refusal(Obligations.update("lic", { status: "COMPLETED" }, ADMIN))).toBe("OBLIGATION_AWAITING_RATING")
            expect(await refusal(Obligations.update("lic", { status: "COMPLETED" }, EMPLOYEE))).toBe("ONLY_MANAGERS_DECIDE")
        })

        it("waits for its rating only by being approved, not when it's sent as waiting (review on PR 457)", async () => {
            await obligation("skip", ["e3"])
            expect(await refusal(Obligations.update("skip", { status: "AWAITING_RATING" }, ADMIN))).toBe("OBLIGATION_RATED_BY_APPROVING")
            expect(await obligationOf("skip")).toEqual({ status: "PENDING_CONFIRMATION", due: false })
            // Rated, it isn't sent back to waiting either: approving again does that.
            await Obligations.update("skip", { status: "APPROVED" }, ADMIN)
            await Rating.rate("OBLIGATION", "skip", ADMIN, [good("e3", 7)])
            expect(await refusal(Obligations.update("skip", { status: "AWAITING_RATING" }, ADMIN))).toBe("OBLIGATION_RATED_BY_APPROVING")
            expect(await obligationOf("skip")).toEqual({ status: "COMPLETED", due: true })
            expect((await db.query(`SELECT count(*)::int AS n FROM "WorkRating" WHERE "obligationId" = 'skip'`)).rows[0].n).toBe(1)
        })

        it("moved back once approved, isn't rated work any more", async () => {
            await obligation("undo", ["e3"])
            await Obligations.update("undo", { status: "APPROVED" }, ADMIN)
            await Obligations.revert("undo", { user: { id: "sa", role: "SUPER_ADMIN", name: "Root" } }, { reason: "More work needed" })
            expect(await obligationOf("undo")).toEqual({ status: "IN_PROGRESS", due: false })
        })

        it("rated, then moved back or rejected, takes back the points its ratings gave (review on PR 457)", async () => {
            // Rejected before its deadline, it's sent back to be done again, with a reason (§7.33, 33c-2).
            for (const [id, to, saved] of [["back", "IN_PROGRESS", "IN_PROGRESS"], ["refused", "REJECTED", "IN_PROGRESS"]] as const) {
                await obligation(id, ["e3"])
                await Obligations.update(id, { status: "APPROVED" }, ADMIN)
                const before = await points("e3")
                await Rating.rate("OBLIGATION", id, ADMIN, [good("e3", 7)])
                if (to === "IN_PROGRESS") {
                    await Obligations.revert(id, { user: { id: "sa", role: "SUPER_ADMIN", name: "Root" } }, { reason: "More work needed" })
                } else {
                    await Obligations.update(id, { status: to, ...(to === "REJECTED" && { rejectionReason: "Not right yet" }) }, ADMIN)
                }
                expect(await obligationOf(id)).toEqual({ status: saved, due: false })
                expect(await points("e3")).toEqual(before)
                expect((await db.query(`SELECT 1 FROM "WorkRating" WHERE "obligationId" = $1`, [id])).rows).toHaveLength(0)
            }
        })

        it("rated, then approved again, waits for a new rating with the old one's points taken back", async () => {
            await obligation("again", ["e3"])
            await Obligations.update("again", { status: "APPROVED" }, ADMIN)
            const before = await points("e3")
            await Rating.rate("OBLIGATION", "again", ADMIN, [good("e3", 7)])
            await Obligations.update("again", { status: "APPROVED" }, ADMIN)
            expect(await obligationOf("again")).toEqual({ status: "AWAITING_RATING", due: true })
            expect(await points("e3")).toEqual(before)
            await Rating.rate("OBLIGATION", "again", ADMIN, [good("e3", 8)])
            expect(Number((await points("e3"))[0].split(" ")[1])).toBe(Number(before[0].split(" ")[1]) + 8)
        })

        it("rated, then archived, keeps its points", async () => {
            await obligation("kept", ["e3"])
            await Obligations.update("kept", { status: "APPROVED" }, ADMIN)
            await Rating.rate("OBLIGATION", "kept", ADMIN, [good("e3", 7)])
            const rated = await points("e3")
            await Obligations.update("kept", { status: "ARCHIVED" }, ADMIN)
            expect(await points("e3")).toEqual(rated)
            expect((await db.query(`SELECT 1 FROM "WorkRating" WHERE "obligationId" = 'kept'`)).rows).toHaveLength(1)
        })

        it("repeating, has its next one made once it's awaiting its rating, as once approved", async () => {
            await obligation("monthly", ["e2"], { recurrence: "MONTHLY" })
            await Obligations.update("monthly", { status: "APPROVED" }, ADMIN)
            const due = await stillToRecur(prisma, { id: "monthly" })
            expect(due.map(d => d.obl.id)).toEqual(["monthly"])
        })

        it("deleted, takes back the points its ratings gave", async () => {
            await obligation("filed", ["e3"])
            await Obligations.update("filed", { status: "APPROVED" }, ADMIN)
            const before = await points("e3")
            await Rating.rate("OBLIGATION", "filed", ADMIN, [good("e3", 9)])
            await Obligations.delete("filed", ADMIN)
            expect(await points("e3")).toEqual(before)
        })

        it("reverted, takes back the points its ratings gave", async () => {
            const before = await points("e1")
            await Obligations.revert("vat", { user: { id: "sa", role: "SUPER_ADMIN", name: "Root" } }, { reason: "More work needed" })
            expect(await obligationOf("vat")).toEqual({ status: "IN_PROGRESS", due: false })
            expect(Number((await points("e1"))[0].split(" ")[1])).toBe(Number(before[0].split(" ")[1]) - 8)
        })
    })

    describe("who hears about it", () => {
        const notices = (relatedId: string | null, type: string) => prisma.notification.findMany({
            where: { ...(relatedId ? { relatedId } : {}), type }, select: { userId: true, messageKey: true, messageParams: true }, orderBy: { userId: "asc" },
        })

        it("a task handed in made by the Super Admin, its reviewers in the company hear of it", async () => {
            const id = "sa-made"
            await task(id, ["e3"], { status: "IN_PROGRESS" })
            await db.query(`UPDATE "Task" SET "createdBy" = NULL WHERE id = $1`, [id])
            await Tasks.submit(id, "e3", as("e3", "EMPLOYEE"), {})
            // Amal reviews company-wide; Essam has no leader, and the Super Admin isn't one of the company's people.
            expect((await notices(id, "TASK_SUBMITTED")).map(n => n.userId)).toEqual(["a1"])
        })

        it("approved or rejected, the people on it are told, by name, but not the reviewer", async () => {
            await task("told-yes", ["e1", "e2"], { cost: 50 })
            await Tasks.review("told-yes", ADMIN, { status: "APPROVED" })
            expect(await notices("told-yes", "TASK_REVIEWED")).toEqual([
                { userId: "e1", messageKey: "notice_task_approved", messageParams: { title: "told-yes" } },
                { userId: "e2", messageKey: "notice_task_approved", messageParams: { title: "told-yes" } },
            ])
            await task("told-no", ["e1"])
            await Tasks.review("told-no", LEADER, { status: "REJECTED" })
            expect(await notices("told-no", "TASK_REVIEWED")).toEqual([{ userId: "e1", messageKey: "notice_task_rejected", messageParams: { title: "told-no" } }])
        })

        it("waiting for its rating, whoever may rate it is told, but not who approved it or anyone on it", async () => {
            await task("to-rate", ["e1", "e2"])
            await Tasks.review("to-rate", LEADER, { status: "APPROVED" })
            const waiting = await notices("to-rate", "TASK_RATING_WAITING")
            expect(waiting.map(n => n.userId)).toEqual(["a1"])
            expect(waiting[0]).toMatchObject({ messageKey: "notice_task_rating_waiting", messageParams: { title: "to-rate" } })
            // Ehab's obligation, approved by Amal: Tarek leads him and rates his team's.
            await obligation("ob-to-rate", ["e1"])
            await Obligations.update("ob-to-rate", { status: "APPROVED" }, ADMIN)
            expect(await obligationOf("ob-to-rate")).toMatchObject({ status: "AWAITING_RATING" })
            expect((await notices("ob-to-rate", "OBLIGATION_RATING_WAITING")).map(n => n.userId)).toEqual(["t1"])
            // Rated, so it doesn't stay waiting for the tests after this one.
            await Rating.rate("OBLIGATION", "ob-to-rate", ADMIN, [good("e1")])
            await Rating.rate("TASK", "to-rate", ADMIN, [good("e1"), good("e2")])
        })

        it("the morning's sweep tells whoever wasn't told, and reminds each once two days on", async () => {
            const { sweepRatingsWaiting, REMIND_AFTER_MS } = await import("@/lib/services/work-notices")
            // Paid after it was approved: it starts waiting without anyone being told.
            await task("swept", ["e1"], { status: "AWAITING_RATING", ratingDue: true })
            await sweepRatingsWaiting()
            expect((await notices("swept", "TASK_RATING_WAITING")).map(n => n.userId)).toEqual(["a1", "t1"])
            await sweepRatingsWaiting()
            expect(await notices("swept", "TASK_RATING_WAITING")).toHaveLength(2)
            expect(await notices("swept", "TASK_RATING_REMINDER")).toEqual([])
            const later = new Date(Date.now() + REMIND_AFTER_MS + 60_000)
            await sweepRatingsWaiting(later)
            await sweepRatingsWaiting(later)
            expect(await notices("swept", "TASK_RATING_REMINDER")).toEqual([
                { userId: "a1", messageKey: "notice_task_rating_reminder", messageParams: { title: "swept" } },
                { userId: "t1", messageKey: "notice_task_rating_reminder", messageParams: { title: "swept" } },
            ])
            // Rated, it isn't waiting any more, and nobody hears of it again.
            await Rating.rate("TASK", "swept", ADMIN, [good("e1")])
            expect(await sweepRatingsWaiting(new Date(Date.now() + 10 * REMIND_AFTER_MS))).toBe(0)
        })

        it("whoever was already reminded, as by Rate later, isn't told again", async () => {
            const { sweepRatingsWaiting, REMIND_AFTER_MS } = await import("@/lib/services/work-notices")
            await task("asked-later", ["e2"], { status: "AWAITING_RATING", ratingDue: true })
            await prisma.notification.create({ data: { userId: "a1", type: "TASK_RATING_REMINDER", relatedId: "asked-later", message: "reminder" } })
            await sweepRatingsWaiting()
            await sweepRatingsWaiting(new Date(Date.now() + 3 * REMIND_AFTER_MS))
            expect((await notices("asked-later", "TASK_RATING_WAITING")).map(n => n.userId)).toEqual(["t1"])
            expect((await notices("asked-later", "TASK_RATING_REMINDER")).map(n => n.userId)).toEqual(["a1", "t1"])
        })

        it("old notices pruned don't start the waiting and the reminder again", async () => {
            const { sweepRatingsWaiting, REMIND_AFTER_MS } = await import("@/lib/services/work-notices")
            const { MaintenanceService } = await import("@/lib/services/maintenance.service")
            await task("long-wait", ["e2"], { status: "AWAITING_RATING", ratingDue: true })
            await task("long-done", ["e2"], { status: "COMPLETED" })
            const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000)
            for (const [type, relatedId] of [["TASK_RATING_WAITING", "long-wait"], ["TASK_RATING_REMINDER", "long-wait"], ["TASK_RATING_WAITING", "long-done"]]) {
                await prisma.notification.createMany({ data: ["a1", "t1"].map(userId => ({ userId, type, relatedId, message: type, read: true, createdAt: old })) })
            }
            await MaintenanceService.pruneOldNotifications()
            expect(await notices("long-done", "TASK_RATING_WAITING")).toEqual([])
            expect(await sweepRatingsWaiting(new Date(Date.now() + 3 * REMIND_AFTER_MS))).toBe(0)
            expect(await notices("long-wait", "TASK_RATING_WAITING")).toHaveLength(2)
            expect(await notices("long-wait", "TASK_RATING_REMINDER")).toHaveLength(2)
        })

        it("an account removed isn't told", async () => {
            await db.query(`UPDATE "User" SET status = 'DELETED' WHERE id = 't1'`)
            try {
                await task("not-t1", ["e2"], { status: "AWAITING_RATING", ratingDue: true })
                const { sweepRatingsWaiting } = await import("@/lib/services/work-notices")
                await sweepRatingsWaiting()
                expect((await notices("not-t1", "TASK_RATING_WAITING")).map(n => n.userId)).toEqual(["a1"])
            } finally {
                await db.query(`UPDATE "User" SET status = 'ACTIVE' WHERE id = 't1'`)
            }
        })

        it("rated, each is told which work it was", async () => {
            await task("named", ["e3"])
            await Tasks.review("named", ADMIN, { status: "APPROVED" })
            await Rating.rate("TASK", "named", ADMIN, [good("e3", 9)])
            const [rated] = await notices("named", "TASK_RATED")
            expect(rated).toMatchObject({ userId: "e3", messageKey: "notice_task_rated_titled", messageParams: { title: "named", points: { key: "rating_points_9" } } })
        })

        it("a lateness deduction, the person it falls on is told, with the task's name", async () => {
            await task("late", ["e1", "e2"], { status: "IN_PROGRESS" })
            await Tasks.applyPenalty("late", "e1", 1, ADMIN)
            expect(await notices("late", "TASK_PENALTY")).toEqual([{ userId: "e1", messageKey: "notice_task_penalty", messageParams: { amount: 1, title: "late" } }])
        })

        it("deleted, the people on it are told, by name", async () => {
            await task("bye", ["e1", "e3"])
            await Tasks.delete("bye", ADMIN)
            const gone = (await notices(null, "TASK_DELETED")).filter(n => (n.messageParams as { title?: string })?.title === "bye")
            expect(gone.map(n => [n.userId, n.messageKey])).toEqual([["e1", "notice_task_deleted"], ["e3", "notice_task_deleted"]])
        })
    })

    describe("a Rate later asked for before it was taken away (§7.56)", () => {
        it("is reminded once the next morning, while it's still waiting", async () => {
            await task("later", ["e2"])
            await Tasks.review("later", ADMIN, { status: "APPROVED" })
            await askedEarlier("TASK", "later", ADMIN)
            expect((await db.query(`SELECT count(*)::int AS n FROM "RatingLater" WHERE "taskId" = 'later'`)).rows[0].n).toBe(1)
            // Not before the run after it was asked for.
            expect(await Rating.remind(new Date(Date.now() - 60_000))).toBe(0)
            const tomorrow = new Date(Date.now() + 86_400_000)
            // Two runs at once send it once.
            const [one, two] = await Promise.all([Rating.remind(tomorrow), Rating.remind(tomorrow)])
            expect(one + two).toBeGreaterThanOrEqual(1)
            const reminded = (await db.query(`SELECT "messageParams" AS params FROM "Notification" WHERE "relatedId" = 'later' AND "userId" = 'a1' AND type = 'TASK_RATING_REMINDER'`)).rows
            expect(reminded.map(r => r.params.title)).toEqual(["later"])
            expect(await Rating.remind(tomorrow)).toBe(0)
        })

        it("asked for just before a morning's run, waits for the next morning's (review on PR 457)", async () => {
            await task("early", ["e2"])
            await Tasks.review("early", ADMIN, { status: "APPROVED" })
            await askedEarlier("TASK", "early", ADMIN)
            await db.query(`UPDATE "RatingLater" SET "createdAt" = '2026-12-01T05:59:00Z' WHERE "taskId" = 'early'`)
            const reminders = async () => (await db.query(`SELECT count(*)::int AS n FROM "Notification" WHERE "relatedId" = 'early' AND type = 'TASK_RATING_REMINDER'`)).rows[0].n
            // That morning's run, a minute later: not yet, and still asked for.
            await Rating.remind(new Date("2026-12-01T06:00:00Z"))
            expect(await reminders()).toBe(0)
            expect((await db.query(`SELECT count(*)::int AS n FROM "RatingLater" WHERE "taskId" = 'early'`)).rows[0].n).toBe(1)
            // The next morning's.
            await Rating.remind(new Date("2026-12-02T06:00:00Z"))
            expect(await reminders()).toBe(1)
        })

        it("counts the morning by the company's own day, not UTC's (review on PR 457)", async () => {
            // The company's calendar is Cairo's, as a company's is unless it chose another.
            expect((await db.query(`SELECT timezone FROM "Company" WHERE id = 'c1'`)).rows[0].timezone).toBe("Africa/Cairo")
            await task("cairo", ["e2"])
            await Tasks.review("cairo", ADMIN, { status: "APPROVED" })
            await askedEarlier("TASK", "cairo", ADMIN)
            // 00:30 on 1 December in Cairo, still 30 November in UTC.
            await db.query(`UPDATE "RatingLater" SET "createdAt" = '2026-11-30T22:30:00Z' WHERE "taskId" = 'cairo'`)
            const reminders = async () => (await db.query(`SELECT count(*)::int AS n FROM "Notification" WHERE "relatedId" = 'cairo' AND type = 'TASK_RATING_REMINDER'`)).rows[0].n
            await Rating.remind(new Date("2026-12-01T06:00:00Z"))
            expect(await reminders()).toBe(0)
            await Rating.remind(new Date("2026-12-02T06:00:00Z"))
            expect(await reminders()).toBe(1)
        })

        it("is dropped, not sent, once it's rated meanwhile", async () => {
            await task("meanwhile", ["e1"])
            await Tasks.review("meanwhile", ADMIN, { status: "APPROVED" })
            await askedEarlier("TASK", "meanwhile", LEADER)
            await db.query(`UPDATE "Task" SET status = 'COMPLETED' WHERE id = 'meanwhile'`)
            await Rating.remind(new Date(Date.now() + 86_400_000))
            expect((await db.query(`SELECT count(*)::int AS n FROM "Notification" WHERE "relatedId" = 'meanwhile' AND type = 'TASK_RATING_REMINDER'`)).rows[0].n).toBe(0)
            expect((await db.query(`SELECT count(*)::int AS n FROM "RatingLater" WHERE "taskId" = 'meanwhile'`)).rows[0].n).toBe(0)
        })

        it("can't be asked for any more: no service, no route (§7.56)", async () => {
            await task("asked", ["e1"])
            await Tasks.review("asked", ADMIN, { status: "APPROVED" })
            expect("later" in Rating).toBe(false)
            for (const kind of ["tasks", "obligations"]) {
                expect(readdirSync(`app/api/${kind}/[id]/rating`)).not.toContain("later")
            }
        })
    })

    describe("what people see", () => {
        it("is everyone's for whoever may rate it, one's own for the person rated, as the company shows it, and nobody else's", async () => {
            const admin = await Rating.pageFor("TASK", "pair", ADMIN.user)
            expect(admin?.ratings.map(r => [r.userId, r.points, r.note])).toEqual([["e1", 9, null], ["e2", 3, "Send the draft a day earlier."]])
            expect(admin?.ratings[0].ratedBy).toMatchObject({ firstName: "Amal" })
            expect(admin?.mayRate).toBe(false)
            const eman = await Rating.pageFor("TASK", "pair", as("e2", "EMPLOYEE").user)
            expect(eman?.ratings).toMatchObject([{ userId: "e2", points: 3, tags: ["LATE"], note: "Send the draft a day earlier." }])
            await db.query(`UPDATE "Company" SET "ratingDetailsShown" = false WHERE id = 'c1'`)
            try {
                const only = await Rating.pageFor("TASK", "pair", as("e2", "EMPLOYEE").user)
                expect(only?.ratings).toMatchObject([{ userId: "e2", points: 3, tags: [], note: null }])
            } finally {
                await db.query(`UPDATE "Company" SET "ratingDetailsShown" = true WHERE id = 'c1'`)
            }
            expect((await Rating.pageFor("TASK", "pair", EMPLOYEE.user))?.ratings).toEqual([])
        })

        it("says whoever may rate it now, the Super Admin too, even with a Rate later asked for earlier (§7.56)", async () => {
            const page = await Rating.pageFor("TASK", "asked", ADMIN.user)
            expect(page).toEqual({ mayRate: true, ratings: [] })
            await askedEarlier("TASK", "asked", ADMIN)
            // Asked for before Rate later went: the card is there all the same, nothing folds it.
            expect(await Rating.pageFor("TASK", "asked", ADMIN.user)).toEqual({ mayRate: true, ratings: [] })
            expect(await Rating.pageFor("TASK", "asked", { id: "sa", role: "SUPER_ADMIN" })).toMatchObject({ mayRate: true })
            expect(await Rating.pageFor("TASK", "asked", EMPLOYEE.user)).toMatchObject({ mayRate: false })
        })

        it("counts what's waiting for each person's rating, only what they may rate", async () => {
            const admin = await Rating.waitingFor(ADMIN.user)
            const waiting = Number((await db.query(`SELECT count(*)::int AS n FROM "Task" WHERE status = 'AWAITING_RATING' AND "companyId" = 'c1'`)).rows[0].n)
            expect(admin.tasks).toBe(waiting)
            expect(admin.obligations).toBe(2)
            // Tarek's team only: Ehab's and Eman's, not Essam's.
            const leader = await Rating.waitingFor(LEADER.user)
            expect(leader.tasks).toBeLessThan(admin.tasks)
            expect(await Rating.waitingFor(EMPLOYEE.user)).toEqual({ tasks: 0, obligations: 0 })
        })

        it("adds up someone's month, by their company's day", async () => {
            const month = await Rating.monthFor("e2", "Africa/Cairo")
            expect(month.count).toBeGreaterThanOrEqual(1)
            expect(month.recent[0]).toMatchObject({ title: expect.any(String), points: expect.any(Number) })
            expect(month.points).toBe(month.recent.reduce((s, r) => s + r.points, 0))
        })
    })

    describe("the table", () => {
        it("keeps a rating to its rules whatever writes it", async () => {
            const insert = (values: string) => db.query(`INSERT INTO "WorkRating"(id, "taskId", "obligationId", "userId", points, tags, note) VALUES ${values}`)
            await expect(insert(`('x1', 'pair', NULL, 'e3', 0, '{}', 'Too low')`)).rejects.toThrow(/WorkRating_points/)
            await expect(insert(`('x2', 'pair', NULL, 'e3', 11, '{}', NULL)`)).rejects.toThrow(/WorkRating_points/)
            await expect(insert(`('x3', 'pair', NULL, 'e3', 3, '{}', NULL)`)).rejects.toThrow(/WorkRating_note/)
            await expect(insert(`('x9', 'pair', NULL, 'e3', 8, '{}', '${"x".repeat(1001)}')`)).rejects.toThrow(/WorkRating_note/)
            await expect(insert(`('x10', 'pair', NULL, 'e3', 8, '{}', '')`)).rejects.toThrow(/WorkRating_note/)
            await expect(insert(`('x4', 'pair', NULL, 'e3', 8, '{LATE}', NULL)`)).rejects.toThrow(/WorkRating_tags/)
            await expect(insert(`('x5', 'pair', NULL, 'e3', 5, '{ON_TIME}', NULL)`)).rejects.toThrow(/WorkRating_tags/)
            await expect(insert(`('x6', 'pair', 'vat', 'e3', 8, '{}', NULL)`)).rejects.toThrow(/WorkRating_one_work/)
            await expect(insert(`('x7', NULL, NULL, 'e3', 8, '{}', NULL)`)).rejects.toThrow(/WorkRating_one_work/)
            await expect(insert(`('x8', 'pair', NULL, 'e1', 8, '{}', NULL)`)).rejects.toThrow(/WorkRating_taskId_userId_key/)
            // Excluded (§7.57): 0 of 0 only, with no tags and no note; not excluded, never 0.
            const excluded = (values: string) => db.query(`INSERT INTO "WorkRating"(id, "taskId", "obligationId", "userId", points, tags, note, excluded) VALUES ${values}`)
            await expect(excluded(`('x11', 'pair', NULL, 'e3', 5, '{}', NULL, true)`)).rejects.toThrow(/WorkRating_points/)
            await expect(excluded(`('x12', 'pair', NULL, 'e3', 0, '{LATE}', NULL, true)`)).rejects.toThrow(/WorkRating_points/)
            await expect(excluded(`('x13', 'pair', NULL, 'e3', 0, '{}', 'Why', true)`)).rejects.toThrow(/WorkRating_points/)
            await expect(excluded(`('x14', 'pair', NULL, 'e3', 0, '{}', NULL, false)`)).rejects.toThrow(/WorkRating_points/)
            await excluded(`('x15', 'pair', NULL, 'e3', 0, '{}', NULL, true)`)
            await db.query(`DELETE FROM "WorkRating" WHERE id = 'x15'`)
            const rls = (await db.query(`SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('WorkRating', 'RatingLater') ORDER BY relname`)).rows
            expect(rls).toEqual([{ relname: "RatingLater", relrowsecurity: true }, { relname: "WorkRating", relrowsecurity: true }])
        })
    })
})

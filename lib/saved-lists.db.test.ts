import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "@/lib/permissions/test-actors"
import { BUILT_IN_GRANTS } from "@/lib/permissions/built-in"
import { grantsFromRows } from "@/lib/permissions/grant-rules"

/**
 * The saved lists of cost names and task titles (CLIENTS_PLAN.md §5), against
 * a real Postgres: what the database holds a name to, what a picker suggests,
 * adding a name only by "+ Add", renaming, merging and archiving, and a
 * task's title and a cost's name kept as typed with the name picked.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

vi.mock("@/lib/storage", () => ({ supabase: { storage: { from: () => ({ remove: async () => ({ data: [], error: null }) }) } }, uploadToCloud: async () => { throw new Error("no uploads here") } }))

const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now()), ('c2', 'Two', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId", "teamLeaderId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1', NULL),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1', NULL),
 ('a2', 'a2@x', 'p', 'Adel', 'Two', 'ADMIN', 2026, 'a2', 'c2', NULL);
`
const PLACES = `
DELETE FROM "Location";
INSERT INTO "Location"(id, "companyId", "clientId", name, "isHq", latitude, longitude, "updatedAt") VALUES ('port', 'c1', NULL, 'Port gate', false, 31.18, 29.87, now());
`

/**
 * A company's own roles before 5b's migration (CLIENTS_PLAN.md §5.10): one
 * without the lists' permissions, and one an Admin gave Add list names in
 * the role editor already.
 */
const OWN_ROLES = `
INSERT INTO "Role"(id, "companyId", name, "baseRole", version, "updatedAt") VALUES
 ('own-desk', 'c1', 'Front desk', 'EMPLOYEE', 3, now()),
 ('own-stores', 'c2', 'Stores', 'EMPLOYEE', 5, now());
INSERT INTO "RoleGrant"("roleId", permission, scope) VALUES ('own-desk', 'tasks.view', 'TEAM'), ('own-stores', 'lists.add', 'COMPANY');
`
const LISTS_GRANTED = "20261116000000_lists_granted"

const admin = { user: withGrants({ id: "a1", role: "ADMIN", companyId: "c1", name: "Amal One" }) } as any
const employee = { user: withGrants({ id: "e1", role: "EMPLOYEE", companyId: "c1", name: "Ehab One" }) } as any
const otherAdmin = { user: withGrants({ id: "a2", role: "ADMIN", companyId: "c2", name: "Adel Two" }) } as any
/** Someone whose company took the list permissions away from their role. */
const nobody = { user: { id: "e1", role: "EMPLOYEE", companyId: "c1", name: "Ehab One", grants: "" } } as any
const superAdmin = { user: { id: "sa1", role: "SUPER_ADMIN", companyId: null, name: "Sam Admin" } } as any

const later = () => new Date(Date.now() + 2 * 86_400_000).toISOString()
const task = (over: Record<string, unknown>) => ({ title: "Fix the door", description: "The side door sticks", assigneeIds: ["e1"], deadline: later(), difficulty: 1, locationId: "port", ...over })

describe.skipIf(!ADMIN_URL)("saved lists, in Postgres", () => {
    const dbName = `saved_lists_test_${Date.now()}`
    let db: Client
    let Lists: typeof import("@/lib/services/list.service").ListService
    let Tasks: typeof import("@/lib/services/task.service").TaskService
    let versionsBefore: Record<string, number> = {}
    // As 5b's migration left them, before later ones gave roles more.
    let versionsAfter: Record<string, number> = {}
    /** Every role's rows and version, to see a migration run again change nothing. */
    const roleState = async () => ({
        grants: (await db.query(`SELECT "roleId", permission, scope FROM "RoleGrant" ORDER BY 1, 2`)).rows,
        versions: (await db.query(`SELECT id, version FROM "Role" ORDER BY id`)).rows,
    })
    // Run again straight after it ran: a later one writes what it gave as
    // its parts (PR 385), so run again after that, it would give it again.
    let ranAgain: { before: unknown; after: unknown } = { before: null, after: undefined }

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
            if (m === "20261115000000_saved_lists") {
                await db.query(OWN_ROLES)
                versionsBefore = Object.fromEntries((await db.query(`SELECT id, version FROM "Role"`)).rows.map(r => [r.id, r.version]))
            }
            if (m === LISTS_GRANTED) {
                versionsAfter = Object.fromEntries((await db.query(`SELECT id, version FROM "Role"`)).rows.map(r => [r.id, r.version]))
                const before = await roleState()
                await db.query(sql(m))
                ranAgain = { before, after: await roleState() }
            }
        }
        await db.query(PLACES)
        await db.query(`INSERT INTO "SuperAdmin"(id, email, password, "firstName", "lastName", username, "isProtected", "updatedAt") VALUES ('sa1', 'sa@x', 'p', 'Sam', 'Admin', 'sa1', true, now())`)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        Lists = (await import("@/lib/services/list.service")).ListService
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

    const names = async (kind: string, company = "c1") => (await db.query(`SELECT name FROM "ListEntry" WHERE "companyId" = $1 AND kind = $2 ORDER BY lower(name)`, [company, kind])).rows.map(r => r.name)
    const suggested = async (q: string, session = employee, kind = "COST_NAME") => (await Lists.suggest(session, { kind, q })).map(n => n.name)

    describe("the migration", () => {
        it("holds a name to a list once, ignoring capitals, trimmed and not empty", async () => {
            const add = (id: string, company: string, kind: string, name: string) => db.query(`INSERT INTO "ListEntry"(id, "companyId", kind, name, "updatedAt") VALUES ($1, $2, $3, $4, now())`, [id, company, kind, name])
            await add("m1", "c1", "COST_NAME", "Fuel")
            await expect(add("m2", "c1", "COST_NAME", "FUEL")).rejects.toThrow(/ListEntry_name_once/)
            // Another list, and another company, may have it.
            await add("m3", "c1", "TASK_TITLE", "Fuel")
            await add("m4", "c2", "COST_NAME", "fuel")
            await expect(add("m5", "c1", "COST_NAME", " Padded ")).rejects.toThrow(/ListEntry_name_trimmed/)
            await expect(add("m6", "c1", "COST_NAME", "")).rejects.toThrow(/ListEntry_name_trimmed/)
            await expect(add("m7", "c1", "COST_NAME", "x".repeat(201))).rejects.toThrow(/ListEntry_name_length/)
            await db.query(`DELETE FROM "ListEntry"`)
        })

        it("leaves Row Level Security on, as on every table", async () => {
            expect((await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname = 'ListEntry'`)).rows).toEqual([{ relrowsecurity: true }])
        })
    })

    describe("the companies already there (5b)", () => {
        const listGrants = async () => (await db.query(`
            SELECT r.id, r."companyId", r."builtIn", g.permission, g.scope FROM "Role" r JOIN "RoleGrant" g ON g."roleId" = r.id
            WHERE g.permission LIKE 'lists.%' ORDER BY r."companyId", r.id, g.permission`)).rows

        it("gives each built-in role the lists' permissions a new company's has", async () => {
            const rows = await listGrants()
            for (const company of ["c1", "c2"]) {
                for (const builtIn of ["ADMIN", "TEAM_LEADER", "EMPLOYEE"] as const) {
                    // As the rows are read: lists.manage as its parts since PR 379, and written so since PR 385.
                    const given = grantsFromRows(rows.filter(r => r.companyId === company && r.builtIn === builtIn))
                    const theirs = Object.fromEntries(Object.entries(BUILT_IN_GRANTS[builtIn]).filter(([permission]) => permission.startsWith("lists.")))
                    expect(given, `${company} ${builtIn}`).toEqual(theirs)
                }
            }
            // Only the built-in Admin manages the lists: lists.manage, written as its parts since PR 385.
            expect(rows.filter(r => ["lists.rename", "lists.merge", "lists.archive"].includes(r.permission)).map(r => r.builtIn)).toEqual(Array(6).fill("ADMIN"))
        })

        it("gives a company's own roles Add list names, as Everyone has it, and keeps what they held", async () => {
            const own = (await db.query(`SELECT "roleId", permission, scope FROM "RoleGrant" WHERE "roleId" LIKE 'own-%' ORDER BY "roleId", permission`)).rows
            // And Ask for leave, which 2b gives every role of a company's own (UI_PLAN.md §2.3),
            // and Add own expenses and Create task requests, which later migrations give every role
            // (LATER_CHANGES_PLAN.md §7.25, §7.50).
            expect(own).toEqual([
                { roleId: "own-desk", permission: "cash_advances.hold", scope: "OWN" },
                { roleId: "own-desk", permission: "dayoff.request", scope: "OWN" },
                { roleId: "own-desk", permission: "expenses.add_own", scope: "OWN" },
                { roleId: "own-desk", permission: "lists.add", scope: "COMPANY" },
                { roleId: "own-desk", permission: "task_requests.create", scope: "OWN" },
                { roleId: "own-desk", permission: "tasks.view", scope: "TEAM" },
                { roleId: "own-stores", permission: "cash_advances.hold", scope: "OWN" },
                { roleId: "own-stores", permission: "dayoff.request", scope: "OWN" },
                { roleId: "own-stores", permission: "expenses.add_own", scope: "OWN" },
                { roleId: "own-stores", permission: "lists.add", scope: "COMPANY" },
                { roleId: "own-stores", permission: "task_requests.create", scope: "OWN" },
            ])
        })

        it("has the holders of a role given one reload their grants, and only them", async () => {
            expect(Object.keys(versionsBefore).length).toBeGreaterThan(2)
            for (const [id, before] of Object.entries(versionsBefore)) {
                // Stores held Add list names already, so nothing changed for it.
                expect(versionsAfter[id], id).toBe(id === "own-stores" ? before : before + 1)
            }
        })

        it("changes nothing run again", () => {
            expect((ranAgain.before as { grants: unknown[] }).grants.length).toBeGreaterThan(0)
            expect(ranAgain.after).toEqual(ranAgain.before)
        })
    })

    describe("adding a name", () => {
        it("is \"+ Add\", for whoever may add names, trimmed", async () => {
            expect(await Lists.add(employee, { kind: "COST_NAME", name: "  Transport " })).toMatchObject({ name: "Transport" })
            await expect(Lists.add(nobody, { kind: "COST_NAME", name: "Parking" })).rejects.toMatchObject({ message: "LIST_NAME_FORBIDDEN" })
            expect(await names("COST_NAME")).toEqual(["Transport"])
            const [row] = (await db.query(`SELECT "userId", details FROM "AuditLog" WHERE action = 'ADD_LIST_NAME'`)).rows
            expect(row).toEqual({ userId: "e1", details: { kind: "COST_NAME", name: "Transport" } })
        })

        it("gives back the name already there, ignoring capitals, rather than a second", async () => {
            const [first] = (await db.query(`SELECT id FROM "ListEntry" WHERE name = 'Transport'`)).rows
            expect(await Lists.add(admin, { kind: "COST_NAME", name: "TRANSPORT" })).toEqual({ id: first.id, name: "Transport" })
            const both = await Promise.all([Lists.add(employee, { kind: "COST_NAME", name: "Tolls" }), Lists.add(admin, { kind: "COST_NAME", name: "tolls" })])
            expect(both[0].id).toBe(both[1].id)
            expect(await names("COST_NAME")).toEqual(["Tolls", "Transport"])
        })

        it("holds a title to what a task's title takes, and a cost's name to 200 characters", async () => {
            await expect(Lists.add(admin, { kind: "TASK_TITLE", name: "Go" })).rejects.toMatchObject({ message: "LIST_NAME_TOO_SHORT" })
            await expect(Lists.add(admin, { kind: "TASK_TITLE", name: "x".repeat(101) })).rejects.toMatchObject({ message: "LIST_NAME_TOO_LONG" })
            await expect(Lists.add(admin, { kind: "COST_NAME", name: "   " })).rejects.toMatchObject({ message: "LIST_NAME_REQUIRED" })
            await expect(Lists.add(admin, { kind: "OTHER", name: "Fine" })).rejects.toMatchObject({ message: "LIST_KIND_INVALID" })
            expect(await Lists.add(admin, { kind: "COST_NAME", name: "x".repeat(200) })).toMatchObject({ name: "x".repeat(200) })
            await db.query(`DELETE FROM "ListEntry" WHERE length(name) = 200`)
        })

        it("is a Super Admin's in the company they pick, which must exist", async () => {
            await expect(Lists.add(superAdmin, { kind: "TASK_TITLE", name: "Inspect" })).rejects.toMatchObject({ message: "COMPANY_SELECTION_REQUIRED" })
            await expect(Lists.add(superAdmin, { kind: "TASK_TITLE", name: "Inspect", companyId: "nope" })).rejects.toMatchObject({ message: "COMPANY_NOT_FOUND" })
            await Lists.add(superAdmin, { kind: "TASK_TITLE", name: "Inspect the lift", companyId: "c2" })
            expect(await names("TASK_TITLE", "c2")).toEqual(["Inspect the lift"])
        })
    })

    describe("what a picker suggests", () => {
        it("is the names that contain what's typed, ignoring capitals, those starting with it first", async () => {
            await Lists.add(admin, { kind: "COST_NAME", name: "Rail transport" })
            expect(await suggested("trans")).toEqual(["Transport", "Rail transport"])
            expect(await suggested("TOLL")).toEqual(["Tolls"])
            expect(await suggested("")).toEqual([])
        })

        it("is eight at most, never another company's, and takes % and _ as typed", async () => {
            for (let i = 1; i <= 10; i++) await Lists.add(admin, { kind: "COST_NAME", name: `Fee ${i}` })
            expect(await suggested("fee")).toHaveLength(8)
            await Lists.add(otherAdmin, { kind: "COST_NAME", name: "Transport fee" })
            expect(await suggested("transport")).toEqual(["Transport", "Rail transport"])
            await Lists.add(admin, { kind: "COST_NAME", name: "10% discount" })
            expect(await suggested("%")).toEqual(["10% discount"])
            expect(await suggested("_")).toEqual([])
        })
    })

    describe("managing a list", () => {
        const idOf = async (name: string, company = "c1") => (await db.query(`SELECT id FROM "ListEntry" WHERE name = $1 AND "companyId" = $2`, [name, company])).rows[0].id

        it("lists every name, archived ones too, with how often each is used, for whoever manages lists", async () => {
            await expect(Lists.list(employee, { kind: "COST_NAME" })).rejects.toMatchObject({ message: "LIST_NAME_FORBIDDEN" })
            const all = await Lists.list(admin, { kind: "COST_NAME" })
            expect(all.find(n => n.name === "Transport")).toMatchObject({ archived: false, uses: 0 })
        })

        it("renames a name, but not to another already there, and not another company's", async () => {
            const id = await idOf("Rail transport")
            await expect(Lists.rename(employee, { id, name: "Train" })).rejects.toMatchObject({ message: "LIST_NAME_FORBIDDEN" })
            await expect(Lists.rename(admin, { id, name: "transport" })).rejects.toMatchObject({ message: "LIST_NAME_TAKEN" })
            await expect(Lists.rename(otherAdmin, { id, name: "Train" })).rejects.toMatchObject({ message: "LIST_NAME_NOT_FOUND" })
            expect(await Lists.rename(admin, { id, name: "Train" })).toEqual({ id, name: "Train" })
            // Its own capitals may change.
            expect(await Lists.rename(admin, { id, name: "TRAIN" })).toEqual({ id, name: "TRAIN" })
        })

        it("archives a name, so it isn't suggested or added again, and restores it", async () => {
            const id = await idOf("Tolls")
            await Lists.setArchived(admin, { id, archived: true })
            expect(await suggested("toll")).toEqual([])
            await expect(Lists.add(employee, { kind: "COST_NAME", name: "tolls" })).rejects.toMatchObject({ message: "LIST_NAME_ARCHIVED" })
            expect((await Lists.list(admin, { kind: "COST_NAME" })).find(n => n.id === id)).toMatchObject({ archived: true })
            await Lists.setArchived(admin, { id, archived: false })
            expect(await suggested("toll")).toEqual(["Tolls"])
        })
    })

    describe("a task's title and a cost's name", () => {
        let taskId: string
        const titleOf = async (id: string) => (await db.query(`SELECT title, "titleEntryId" FROM "Task" WHERE id = $1`, [id])).rows[0]
        const idOf = async (name: string) => (await db.query(`SELECT id FROM "ListEntry" WHERE name = $1 AND "companyId" = 'c1'`, [name])).rows[0].id

        it("keeps the title as typed, with the name it was picked as", async () => {
            const picked = await Lists.add(admin, { kind: "TASK_TITLE", name: "Fix the door" })
            taskId = (await Tasks.create(task({ title: "Fix the door", titleEntryId: picked.id }) as any, admin)).id
            expect(await titleOf(taskId)).toEqual({ title: "Fix the door", titleEntryId: picked.id })
        })

        it("drops a name typed over since it was picked, and refuses another company's or an archived one", async () => {
            const picked = await idOf("Fix the door")
            const typed = (await Tasks.create(task({ title: "Fix the front door", titleEntryId: picked }) as any, admin)).id
            expect(await titleOf(typed)).toEqual({ title: "Fix the front door", titleEntryId: null })
            const theirs = (await Lists.add(otherAdmin, { kind: "TASK_TITLE", name: "Their title" })).id
            await expect(Tasks.create(task({ title: "Their title", titleEntryId: theirs }) as any, admin)).rejects.toMatchObject({ message: "LIST_NAME_NOT_FOUND" })
            const costName = await idOf("Transport")
            await expect(Tasks.create(task({ title: "Transport", titleEntryId: costName }) as any, admin)).rejects.toMatchObject({ message: "LIST_NAME_NOT_FOUND" })
            const old = (await Lists.add(admin, { kind: "TASK_TITLE", name: "Old title" })).id
            await Lists.setArchived(admin, { id: old, archived: true })
            await expect(Tasks.create(task({ title: "Old title", titleEntryId: old }) as any, admin)).rejects.toMatchObject({ message: "LIST_NAME_ARCHIVED" })
        })

        it("keeps an edited task's name while its title stays, and its new title's, or none if typed", async () => {
            const picked = await idOf("Fix the door")
            await Tasks.updateDetails(taskId, { description: "The side door sticks badly" } as any, admin)
            expect(await titleOf(taskId)).toEqual({ title: "Fix the door", titleEntryId: picked })
            // Archived since, it stays with the task it's on.
            await Lists.setArchived(admin, { id: picked, archived: true })
            await Tasks.updateDetails(taskId, { title: "Fix the door", titleEntryId: picked } as any, admin)
            expect((await titleOf(taskId)).titleEntryId).toBe(picked)
            await Tasks.updateDetails(taskId, { title: "Fix the hinge" } as any, admin)
            expect(await titleOf(taskId)).toEqual({ title: "Fix the hinge", titleEntryId: null })
            await Lists.setArchived(admin, { id: picked, archived: false })
        })

        it("keeps a cost's name as typed, with the name it was picked as", async () => {
            const transport = await idOf("Transport")
            await db.query(`UPDATE "Task" SET status = 'IN_PROGRESS' WHERE id = $1`, [taskId])
            await Tasks.submit(taskId, "e1", employee, { isDraft: true, costs: [{ amount: 50, description: "transport", nameEntryId: transport }, { amount: 20, description: "Taxi home", nameEntryId: transport }] })
            const rows = (await db.query(`SELECT description, "nameEntryId" FROM "TaskCost" WHERE "taskId" = $1 ORDER BY amount DESC`, [taskId])).rows
            expect(rows).toEqual([{ description: "transport", nameEntryId: transport }, { description: "Taxi home", nameEntryId: null }])
        })

        it("follows a name merged into another, its text as it was, and the merged one goes", async () => {
            const transport = await idOf("Transport")
            const train = await idOf("TRAIN")
            await expect(Lists.merge(admin, { id: transport, into: transport })).rejects.toMatchObject({ message: "LIST_MERGE_SELF" })
            await expect(Lists.merge(admin, { id: transport, into: await idOf("Fix the door") })).rejects.toMatchObject({ message: "LIST_NAME_NOT_FOUND" })
            await expect(Lists.merge(employee, { id: transport, into: train })).rejects.toMatchObject({ message: "LIST_NAME_FORBIDDEN" })
            // An expense named Transport too (LATER_CHANGES_PLAN.md §7.25, the owner's choice on PR 460).
            await db.query(`INSERT INTO "Expense"(id, "companyId", "userId", "addedById", amount, "spentOn", purpose, "nameEntryId", "updatedAt") VALUES ('x-transport', 'c1', 'e1', 'e1', 30, '2026-11-20', 'Transport', $1, now())`, [transport])
            expect((await Lists.list(admin, { kind: "COST_NAME" })).find(n => n.id === transport)).toMatchObject({ uses: 2, split: { costs: 1, expenses: 1 } })
            expect(await Lists.merge(admin, { id: transport, into: train })).toEqual({ id: train, name: "TRAIN" })
            const rows = (await db.query(`SELECT description, "nameEntryId" FROM "TaskCost" WHERE "taskId" = $1 AND "nameEntryId" IS NOT NULL`, [taskId])).rows
            expect(rows).toEqual([{ description: "transport", nameEntryId: train }])
            expect((await db.query(`SELECT purpose, "nameEntryId" FROM "Expense" WHERE id = 'x-transport'`)).rows).toEqual([{ purpose: "Transport", nameEntryId: train }])
            expect(await names("COST_NAME")).not.toContain("Transport")
            expect((await Lists.list(admin, { kind: "COST_NAME" })).find(n => n.id === train)).toMatchObject({ uses: 2, split: { costs: 1, expenses: 1 } })
            // A task title's uses aren't split: tasks are all it has.
            expect((await Lists.list(admin, { kind: "TASK_TITLE" })).every(n => !("split" in n))).toBe(true)
            const [log] = (await db.query(`SELECT details FROM "AuditLog" WHERE action = 'MERGE_LIST_NAMES'`)).rows
            expect(log.details).toEqual({ name: "Transport", into: "TRAIN", uses: 2 })
            await db.query(`DELETE FROM "Expense" WHERE id = 'x-transport'`)
        })

        it("keeps a cost's name to the saved list where the company says so: picked, or typed as one of it", async () => {
            const train = await idOf("TRAIN")
            const count = async () => (await db.query(`SELECT count(*)::int AS n FROM "TaskCost" WHERE "taskId" = $1`, [taskId])).rows[0].n
            const before = await count()
            const refused = (costs: unknown[]) => expect(Tasks.submit(taskId, "e1", employee, { isDraft: true, costs } as any)).rejects.toMatchObject({ message: "COST_NAME_NOT_ON_LIST" })
            await db.query(`UPDATE "Company" SET "costNamesFromListOnly" = true WHERE id = 'c1'`)
            try {
                // Typed and on no list, with no name, or picked and then typed over.
                await refused([{ amount: 5, description: "Taxi home" }])
                await refused([{ amount: 5, description: "" }])
                await refused([{ amount: 5, description: "Train fare", nameEntryId: train }])
                // A name on another list, or another company's, isn't one.
                await refused([{ amount: 5, description: "Fix the door" }])
                // Typed as a pattern, "%" or "TRAI_", it's not the name: matched as typed.
                await refused([{ amount: 5, description: "%" }])
                await refused([{ amount: 5, description: "TRAI_" }])
                // Refused, a submission adds none of its costs.
                await refused([{ amount: 5, description: "TRAIN", nameEntryId: train }, { amount: 5, description: "Taxi home" }])
                expect(await count()).toBe(before)
                // Picked; or typed as the list has it, capitals and spaces aside, and saved in its words.
                await Tasks.submit(taskId, "e1", employee, { isDraft: true, costs: [{ amount: 7, description: "TRAIN", nameEntryId: train }, { amount: 6, description: "  train " }] } as any)
                const rows = (await db.query(`SELECT description, "nameEntryId" FROM "TaskCost" WHERE "taskId" = $1 AND amount IN (6, 7) ORDER BY amount DESC`, [taskId])).rows
                expect(rows).toEqual([{ description: "TRAIN", nameEntryId: train }, { description: "TRAIN", nameEntryId: train }])
                // A saved name keeps the spaces inside it: typed as it is, it's that name; typed with one, it isn't (Codex on PR 238).
                await db.query(`INSERT INTO "ListEntry"(id, "companyId", kind, name, "updatedAt") VALUES ('double-space', 'c1', 'COST_NAME', 'Taxi  home', now())`)
                try {
                    await Tasks.submit(taskId, "e1", employee, { isDraft: true, costs: [{ amount: 8, description: " taxi  HOME" }] } as any)
                    expect((await db.query(`SELECT description, "nameEntryId" FROM "TaskCost" WHERE "taskId" = $1 AND amount = 8`, [taskId])).rows).toEqual([{ description: "Taxi  home", nameEntryId: "double-space" }])
                    await refused([{ amount: 5, description: "Taxi home" }])
                } finally {
                    await db.query(`DELETE FROM "TaskCost" WHERE "nameEntryId" = 'double-space'`)
                    await db.query(`DELETE FROM "ListEntry" WHERE id = 'double-space'`)
                }
                // Archived, a name isn't on the list to type.
                await Lists.setArchived(admin, { id: train, archived: true })
                await refused([{ amount: 4, description: "train" }])
                await Lists.setArchived(admin, { id: train, archived: false })
            } finally {
                await db.query(`UPDATE "Company" SET "costNamesFromListOnly" = false WHERE id = 'c1'`)
            }
            // Off, a typed name is kept as typed, as before.
            await Tasks.submit(taskId, "e1", employee, { isDraft: true, costs: [{ amount: 3, description: "Taxi home" }] } as any)
            expect((await db.query(`SELECT description, "nameEntryId" FROM "TaskCost" WHERE "taskId" = $1 AND amount = 3`, [taskId])).rows).toEqual([{ description: "Taxi home", nameEntryId: null }])
        })

        it("links a cost's name typed as a saved one where the company doesn't keep to the list, as an expense's is (the owner, PR 460)", async () => {
            const train = await idOf("TRAIN")
            const at = (amount: number) => db.query(`SELECT description, "nameEntryId" FROM "TaskCost" WHERE "taskId" = $1 AND amount = $2`, [taskId, amount]).then(r => r.rows)
            // Off: typed as the list has it, capitals and spaces aside, it's that name, in its words.
            await Tasks.submit(taskId, "e1", employee, { isDraft: true, costs: [{ amount: 11, description: "  train " }] } as any)
            expect(await at(11)).toEqual([{ description: "TRAIN", nameEntryId: train }])
            // Picked and then typed over, or typed as no saved name, it's kept as typed, with no name.
            await Tasks.submit(taskId, "e1", employee, { isDraft: true, costs: [{ amount: 12, description: "Train fare", nameEntryId: train }, { amount: 13, description: "Parking" }] } as any)
            expect(await at(12)).toEqual([{ description: "Train fare", nameEntryId: null }])
            expect(await at(13)).toEqual([{ description: "Parking", nameEntryId: null }])
            // Typed as a pattern, it's not the name; typed as another list's name, neither.
            await Tasks.submit(taskId, "e1", employee, { isDraft: true, costs: [{ amount: 14, description: "TRAI_" }, { amount: 15, description: "Fix the door" }] } as any)
            expect([...(await at(14)), ...(await at(15))]).toEqual([{ description: "TRAI_", nameEntryId: null }, { description: "Fix the door", nameEntryId: null }])
            // Archived, a saved name isn't one to link to: kept as typed, and not refused.
            await Lists.setArchived(admin, { id: train, archived: true })
            try {
                await Tasks.submit(taskId, "e1", employee, { isDraft: true, costs: [{ amount: 16, description: "train" }] } as any)
                expect(await at(16)).toEqual([{ description: "train", nameEntryId: null }])
            } finally {
                await Lists.setArchived(admin, { id: train, archived: false })
            }
        })
    })

    describe("filters by a saved name (5c)", () => {
        let prisma: typeof import("@/lib/prisma").prisma
        let filters: typeof import("@/lib/saved-lists")
        let costs: typeof import("@/lib/services/costs-query")
        const deadline = new Date(Date.now() + 86_400_000)
        const made = (id: string, company: string, title: string, over: Record<string, unknown> = {}) => prisma.task.create({ data: { id, title, description: "d", deadline, status: "PENDING", companyId: company, ...over } as any })

        beforeAll(async () => {
            prisma = (await import("@/lib/prisma")).prisma
            filters = await import("@/lib/saved-lists")
            costs = await import("@/lib/services/costs-query")
            await db.query(`
                INSERT INTO "ListEntry"(id, "companyId", kind, name, "archivedAt", "updatedAt") VALUES
                 ('f-audit', 'c1', 'TASK_TITLE', 'Quarterly audit', NULL, now()),
                 ('f-audit-c2', 'c2', 'TASK_TITLE', 'Quarterly audit', NULL, now()),
                 ('f-old', 'c1', 'TASK_TITLE', 'Old checklist', now(), now()),
                 ('f-diesel', 'c1', 'COST_NAME', 'Diesel', NULL, now())`)
            await made("f1", "c1", "Quarterly audit", { titleEntryId: "f-audit" })
            await made("f2", "c1", "quarterly AUDIT")
            await made("f3", "c1", "Quarterly audit of the stores")
            await made("f4", "c2", "Quarterly audit")
            // Two costs waiting to be paid: Ehab's Diesel, picked and typed, beside a taxi.
            const owed = { status: "APPROVED", paymentStatus: "PENDING_PAYMENT", assignees: { connect: [{ id: "e1" }] } }
            await made("g1", "c1", "Generator run", { ...owed, totalCost: 82.5, memberCosts: { e1: 82.5 }, costs: { create: [
                { authorId: "e1", amount: 40, description: "Diesel", nameEntryId: "f-diesel" },
                { authorId: "e1", amount: 12.5, description: "diesel" },
                { authorId: "e1", amount: 30, description: "Taxi" },
            ] } })
            await made("g2", "c1", "Site visit", { ...owed, totalCost: 20, memberCosts: { e1: 20 }, costs: { create: [{ authorId: "e1", amount: 20, description: "Taxi" }] } })
        })

        const titled = async (where: Record<string, unknown>) => (await prisma.task.findMany({ where: { AND: [where, { id: { startsWith: "f" } }] }, select: { id: true }, orderBy: { id: "asc" } })).map(t => t.id)

        it("keeps the tasks picked as a title, or typed the same, ignoring capitals, in its company", async () => {
            const audit = await Lists.filterName("TASK_TITLE", "f-audit", "c1")
            expect(audit).toEqual({ id: "f-audit", name: "Quarterly audit", companyId: "c1" })
            expect(await titled(filters.titleNamed(audit))).toEqual(["f1", "f2"])
            // A Super Admin who picked no company: still the name's company only.
            expect(await titled(filters.titleNamed(await Lists.filterName("TASK_TITLE", "f-audit", null)))).toEqual(["f1", "f2"])
        })

        it("keeps nothing for another company's name, or one from the other list", async () => {
            expect(await Lists.filterName("TASK_TITLE", "f-audit", "c2")).toBeNull()
            expect(await Lists.filterName("COST_NAME", "f-audit", "c1")).toBeNull()
            expect(await titled(filters.titleNamed(null))).toEqual([])
        })

        it("takes a name's % and _ as typed, not as a pattern (Codex on PR 107)", async () => {
            await db.query(`
                INSERT INTO "ListEntry"(id, "companyId", kind, name, "archivedAt", "updatedAt") VALUES
                 ('f-gate', 'c1', 'TASK_TITLE', 'Gate_2', NULL, now()),
                 ('f-half', 'c1', 'COST_NAME', '50% advance', NULL, now())`)
            await made("f5", "c1", "gate_2")
            await made("f6", "c1", "GateX2")
            expect(await titled(filters.titleNamed(await Lists.filterName("TASK_TITLE", "f-gate", "c1")))).toEqual(["f5"])
            await made("g5", "c1", "Advances", { costs: { create: [
                { authorId: "e1", amount: 10, description: "50% ADVANCE" },
                { authorId: "e1", amount: 20, description: "50 and a half advance" },
            ] } })
            const half = (await Lists.filterName("COST_NAME", "f-half", "c1"))!
            const counted = await prisma.taskCost.findMany({ where: { AND: [{ taskId: "g5" }, filters.costNamed(half)] }, select: { description: true } })
            expect(counted.map(c => c.description)).toEqual(["50% ADVANCE"])
        })

        it("offers every name for a filter, archived ones too, to anyone in the company", async () => {
            const offered = await Lists.forFilters(employee, { kind: "TASK_TITLE" })
            expect(offered).toEqual(expect.arrayContaining([{ id: "f-audit", name: "Quarterly audit", archived: false }, { id: "f-old", name: "Old checklist", archived: true }]))
            expect(offered.map(n => n.id)).not.toContain("f-audit-c2")
            await expect(Lists.forFilters(superAdmin, { kind: "TASK_TITLE" })).rejects.toMatchObject({ message: "COMPANY_SELECTION_REQUIRED" })
        })

        it("lists the costs waiting to be paid that have a cost of the name, and adds up those costs only", async () => {
            const payer = admin.user
            const where = await costs.pendingCostsWhere(payer, { costNameId: "f-diesel" })
            const named = await costs.costNameOf(payer, { costNameId: "f-diesel" })
            const rows = await prisma.task.findMany({ where: where!, select: { id: true, memberCosts: true, memberPaymentStatus: true, costs: { where: filters.costNamed(named!), select: { authorId: true, amount: true } } } })
            expect(rows.map(r => r.id)).toEqual(["g1"])
            const { namedParts } = await import("@/lib/costs-total")
            expect(namedParts(rows as any)).toEqual([{ taskId: "g1", userId: "e1", amount: 52.5 }])
            // Another company's payer: that name is none there.
            expect(await costs.costNameOf(otherAdmin.user, { costNameId: "f-diesel" })).toBeNull()
        })

        it("lists and counts only the tasks with a cost of the name still due (Codex on PR 107)", async () => {
            const owed = { status: "APPROVED", paymentStatus: "PENDING_PAYMENT", assignees: { connect: [{ id: "e1" }, { id: "a1" }] } }
            // Ehab's Diesel is paid, and Amal still has bolts to be paid for: no Diesel of it is due.
            await made("g3", "c1", "Pump repair", { ...owed, totalCost: 70, memberCosts: { e1: 40, a1: 30 }, memberPaymentStatus: { e1: "PAID" }, costs: { create: [
                { authorId: "e1", amount: 40, description: "Diesel", nameEntryId: "f-diesel" },
                { authorId: "a1", amount: 30, description: "Bolts" },
            ] } })
            // Amal's Diesel and Ehab's taxi: Diesel is due, but none of Ehab's.
            await made("g4", "c1", "Truck hire", { ...owed, totalCost: 85, memberCosts: { e1: 25, a1: 60 }, costs: { create: [
                { authorId: "a1", amount: 60, description: "diesel" },
                { authorId: "e1", amount: 25, description: "Taxi" },
            ] } })
            const listed = async (filters: Record<string, string>) => {
                const where = (await costs.pendingCostsWhere(admin.user, { costNameId: "f-diesel", ...filters }))!
                const ids = (await prisma.task.findMany({ where, select: { id: true }, orderBy: { id: "asc" } })).map(t => t.id)
                // What the page counts, for its pages, is what it lists.
                expect(await prisma.task.count({ where })).toBe(ids.length)
                return ids
            }
            expect(await listed({})).toEqual(["g1", "g4"])
            expect(await listed({ employeeId: "e1" })).toEqual(["g1"])
            expect(await listed({ employeeId: "a1" })).toEqual(["g4"])
        })

        it("saves an imported title as the saved one it names, ignoring capitals, never one the request names", async () => {
            const made = await Tasks.bulkCreate([
                task({ title: "  quarterly audit ", titleEntryId: "f-audit-c2" }),
                task({ title: "Old checklist" }),
                task({ title: "Something new", titleEntryId: "f-audit" }),
            ], admin)
            const saved = await prisma.task.findMany({ where: { id: { in: made.map((t: any) => t.id) } }, select: { title: true, titleEntryId: true } })
            expect(saved).toHaveLength(3)
            expect(saved).toEqual(expect.arrayContaining([
                // Its title as typed, and the company's saved one.
                { title: "  quarterly audit ", titleEntryId: "f-audit" },
                // An archived name isn't offered, so isn't matched.
                { title: "Old checklist", titleEntryId: null },
                { title: "Something new", titleEntryId: null },
            ]))
        })
    })
})

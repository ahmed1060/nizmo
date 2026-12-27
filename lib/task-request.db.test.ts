import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { encodeGrants, type Grants } from "./permissions/grants"
import { resolveBundles, serializeAccess } from "./features/bundles"
import { taskReferenceAmountText, taskReferenceAmountValue, taskRequestDecision, taskRequestFields } from "./task-request-values"

const maintenanceUrl = process.env.ROLES_TEST_DATABASE_URL
const employee = (id: string, grants: Grants, companyId = "c1") => ({
    id, role: "EMPLOYEE", companyId,
    grants: encodeGrants(grants),
    featureAccess: serializeAccess(resolveBundles({ hasCompanyManagement: true, hasHR: false })),
})
const requester = employee("report", { "task_requests.create": "OWN" })
const reviewer = employee("leader", { "task_requests.approve": "TEAM" })
const outsider = employee("elsewhere", { "task_requests.approve": "COMPANY", "tasks.create": "COMPANY" }, "c2")
const creator = employee("creator", { "tasks.create": "COMPANY", "tasks.transfer": "COMPANY", "tasks.view": "COMPANY" })
const fields = {
    title: "Renew trade licence", description: "Prepare and submit the renewal.",
    clientId: "client-own", fees: 1500, expectedCost: 0,
}

describe("task request values", () => {
    it("leaves both amounts empty by default and accepts only nonnegative EGP amounts with at most two decimal places", () => {
        const task = { title: fields.title, description: fields.description }
        expect(taskRequestFields.parse(task)).toMatchObject({ fees: null, expectedCost: null })
        expect(taskRequestFields.parse({ ...task, fees: null, expectedCost: 0 })).toMatchObject({ fees: null, expectedCost: 0 })
        expect(taskRequestFields.safeParse({ ...task, fees: 15.29 }).success).toBe(true)
        for (const fees of [-1, 15.291, 10_000_000_000]) {
            expect(taskRequestFields.safeParse({ ...task, fees }).success).toBe(false)
        }
        expect(taskRequestDecision.safeParse({ ...task, decision: "REJECTED", reason: " " }).success).toBe(false)
    })

    it("shows an empty box, with 0 only as the placeholder, for no amount or 0, and reads an empty box as no amount", () => {
        expect([taskReferenceAmountText(null), taskReferenceAmountText(undefined), taskReferenceAmountText(0)]).toEqual(["", "", ""])
        expect(taskReferenceAmountText(1500.5)).toBe("1500.5")
        expect([taskReferenceAmountValue(""), taskReferenceAmountValue("  ")]).toEqual([null, null])
        expect([taskReferenceAmountValue("0"), taskReferenceAmountValue("250.75")]).toEqual([0, 250.75])
    })
})

describe.skipIf(!maintenanceUrl)("task requests in PostgreSQL", () => {
    const name = `task_request_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("./prisma").prisma
    let requests: typeof import("./services/task-request.service").TaskRequestService
    let TaskService: typeof import("./services/task.service").TaskService
    let closeTaskRequest: typeof import("./services/task-request.service").closeTaskRequest

    beforeAll(async () => {
        const admin = new Client({ connectionString: maintenanceUrl })
        await admin.connect()
        await admin.query(`CREATE DATABASE ${name}`)
        await admin.end()
        const url = new URL(maintenanceUrl!)
        url.pathname = `/${name}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const file of readdirSync("prisma/migrations").filter(dir => dir !== "migration_lock.toml").sort()) {
            await db.query(readFileSync(`prisma/migrations/${file}/migration.sql`, "utf8"))
            if (file === "20260920000000_team_leader") {
                await db.query(`
            INSERT INTO "Company" (id, name, "updatedAt") VALUES ('c1', 'One', now()), ('c2', 'Two', now());
            INSERT INTO "User" (id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId", "teamLeaderId") VALUES
                ('leader', 'leader@x', 'x', 'Lead', 'One', 'TEAM_LEADER', 2026, 'leader', 'c1', NULL),
                ('creator', 'creator@x', 'x', 'Creator', 'One', 'ADMIN', 2026, 'creator', 'c1', NULL),
                ('report', 'report@x', 'x', 'Report', 'One', 'EMPLOYEE', 2026, 'report', 'c1', 'leader'),
                ('peer', 'peer@x', 'x', 'Peer', 'One', 'EMPLOYEE', 2026, 'peer', 'c1', NULL),
                ('elsewhere', 'elsewhere@x', 'x', 'Outside', 'Two', 'ADMIN', 2026, 'elsewhere', 'c2', NULL);
                `)
            }
        }
        await db.query(`
            INSERT INTO "Client" (id, "companyId", name, "ownerName", "mobileNumber", "locationName", "responsibleAccountantId", "updatedAt") VALUES
                ('client-own', 'c1', 'Atlas', 'Egypt', '0123', 'Office', 'report', now()),
                ('client-peer', 'c1', 'Halley', 'Egypt', '0124', 'Office', 'peer', now());
            INSERT INTO "Location" (id, "companyId", name, latitude, longitude, "radiusMeters", "updatedAt") VALUES
                ('shared', 'c1', 'Shared office', 30, 31, 50, now());
            INSERT INTO "Task" (id, "companyId", title, description, status, deadline, "updatedAt") VALUES
                ('old-task', 'c1', 'Old task', 'An existing task', 'PENDING', now(), now());
        `)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        prisma = (await import("./prisma")).prisma
        requests = (await import("./services/task-request.service")).TaskRequestService
        TaskService = (await import("./services/task.service")).TaskService
        closeTaskRequest = (await import("./services/task-request.service")).closeTaskRequest
    }, 120_000)

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const admin = new Client({ connectionString: maintenanceUrl })
        await admin.connect()
        await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
        await admin.end()
    })

    it("scopes clients and queues, keeps approved details, and creates and links just one task under concurrency", async () => {
        expect(await requests.clients(requester, "c1")).toEqual([{ id: "client-own", name: "Atlas", nameAr: null }])
        await expect(requests.submit(requester, { ...fields, clientId: "client-peer" })).rejects.toThrow("TASK_REQUEST_CLIENT")
        await expect(requests.submit({ ...requester, grants: null }, fields)).rejects.toThrow("ACCESS_DENIED")
        // The team leader's role reviews their team's requests, as the reviewer's session says (§7.55).
        await prisma.roleGrant.create({ data: {
            permission: "task_requests.approve", scope: "TEAM",
            role: { connect: { id: (await prisma.user.findUniqueOrThrow({ where: { id: "leader" }, select: { roleId: true } })).roleId! } },
        } })
        const { id } = await requests.submit(requester, fields)
        expect((await requests.list(reviewer, { state: "waiting" }, 1, 20)).rows.map(r => r.id)).toContain(id)
        expect((await requests.list(outsider, { state: "waiting" }, 1, 20)).rows).toEqual([])
        // Whoever may review it is told it's waiting: the company's Admin, and
        // the asker's team leader. Not the asker, nor another company (§7.55).
        const told = await prisma.notification.findMany({ where: { relatedId: id, type: "TASK_REQUEST_NEW" } })
        expect(told.map(n => n.userId).sort()).toEqual(["creator", "leader"])
        expect(JSON.stringify(told)).toContain("notice_task_request_new")
        expect(await requests.waitingCount(reviewer)).toBeGreaterThan(0)
        expect(await requests.waitingCount(outsider)).toBe(0)
        // The number and the list it opens are the same requests, for each of them.
        for (const viewer of [reviewer, creator, requester, outsider]) {
            const list = await requests.list(viewer, { state: "on_me" }, 1, 100)
            expect(list.total).toBe(await requests.waitingCount(viewer))
            expect(list.counts.onMe ?? 0).toBe(list.total)
        }
        // One list, narrowed by words and the days it was sent between.
        expect((await requests.list(reviewer, { search: fields.title.slice(0, 5).toLowerCase() }, 1, 20)).rows.map(r => r.id)).toContain(id)
        expect((await requests.list(reviewer, { search: "no such words" }, 1, 20)).rows).toEqual([])
        // The asker's full name as the card shows it, first and last name together.
        expect((await requests.list(reviewer, { search: "report one" }, 1, 20)).rows.map(r => r.id)).toContain(id)
        expect((await requests.list(reviewer, { search: "report nobody" }, 1, 20)).rows).toEqual([])
        expect((await requests.list(reviewer, { to: "2020-01-01" }, 1, 20)).rows).toEqual([])
        expect(await requests.read(outsider, id)).toBeNull()
        expect(await requests.read(creator, id)).toBeNull()
        await requests.decide(reviewer, id, { ...fields, expectedCost: 400, decision: "APPROVED" })
        await expect(requests.decide(reviewer, id, { ...fields, expectedCost: 500, decision: "APPROVED" })).rejects.toThrow("TASK_REQUEST_DECIDED")
        expect((await requests.list(creator, { state: "ready" }, 1, 20)).rows.map(r => r.id)).toContain(id)
        expect((await requests.read(creator, id))?.mayCreate).toBe(true)

        const draft = {
            sourceRequestId: id, title: "Trade licence renewal", description: fields.description, difficulty: 0,
            assigneeIds: ["report"], deadline: new Date(Date.now() + 86_400_000).toISOString(),
            locationId: "shared", clientId: fields.clientId, fees: 1500, expectedCost: 450,
        }
        const results = await Promise.allSettled([
            TaskService.create(draft, { user: creator }), TaskService.create(draft, { user: creator }),
        ])
        const successful = results.flatMap(result => result.status === "fulfilled" ? [result.value] : [])
        expect(successful).toHaveLength(1)
        expect(results.find(result => result.status === "rejected")).toMatchObject({
            reason: { message: "TASK_REQUEST_ALREADY_CREATED" },
        })
        const [task] = successful
        expect(Number(task.expectedCost)).toBe(450)
        expect(Number(task.totalCost)).toBe(0)
        const read = await requests.read(requester, id)
        expect(read?.mayCreate).toBe(false)
        expect(read?.row.createdTaskId).toBe(task.id)
        expect(read?.row.status).toBe("APPROVED")
        expect(Number(read?.row.expectedCost)).toBe(400)
        expect(read?.row.original).toMatchObject({ expectedCost: 0 })
        expect((await requests.list(creator, { state: "ready" }, 1, 20)).rows).toEqual([])
        const previous = await prisma.task.findUniqueOrThrow({ where: { id: "old-task" } })
        expect([Number(previous.fees), Number(previous.expectedCost)]).toEqual([0, 0])

        const transfer = await TaskService.transfer(task.id, { user: { ...creator, name: "Creator One" } }, { newAssigneeIds: ["peer"] })
        expect(transfer.taskId).toBe(task.id)
        const moved = await prisma.task.findUniqueOrThrow({ where: { id: task.id } })
        expect([Number(moved.fees), Number(moved.expectedCost), Number(moved.totalCost)]).toEqual([1500, 450, 0])
        expect(await prisma.task.count({ where: { title: { startsWith: "Trade licence renewal" } } })).toBe(1)

        await prisma.task.delete({ where: { id: task.id } })
        await expect(TaskService.create(draft, { user: creator })).rejects.toThrow("TASK_REQUEST_ALREADY_CREATED")
    })

    it("keeps amounts left empty as empty while waiting and on rejection, and writes a real 0 only on approval", async () => {
        const empty = { title: "Audit pack", description: fields.description, clientId: fields.clientId }
        const { id } = await requests.submit(requester, taskRequestFields.parse(empty))
        const waiting = await requests.read(reviewer, id)
        expect([waiting?.row.fees, waiting?.row.expectedCost]).toEqual([null, null])
        expect((await requests.list(reviewer, { state: "waiting" }, 1, 20)).rows.find(r => r.id === id)).toMatchObject({ fees: null, expectedCost: null })
        await requests.decide(reviewer, id, { ...taskRequestFields.parse({ ...empty, expectedCost: 300 }), decision: "APPROVED" })
        const approved = await requests.read(creator, id)
        expect([Number(approved?.row.fees), Number(approved?.row.expectedCost)]).toEqual([0, 300])
        expect(approved?.row.fees).not.toBeNull()
        expect(approved?.row.original).toMatchObject({ fees: null, expectedCost: null })

        const rejected = await requests.submit(requester, taskRequestFields.parse({ ...empty, title: "Audit pack two" }))
        await requests.decide(reviewer, rejected.id, { ...taskRequestFields.parse({ ...empty, title: "Audit pack two" }), decision: "REJECTED", reason: "Not ours" })
        const read = await requests.read(requester, rejected.id)
        expect([read?.row.fees, read?.row.expectedCost]).toEqual([null, null])
    })

    it("closes an approved request as not created, with a reason, and no task can be made from it after", async () => {
        const { id } = await requests.submit(requester, { ...fields, title: "Annual return" })
        await expect(closeTaskRequest(creator, id, "Not needed")).rejects.toThrow("TASK_REQUEST_NOT_FOUND")
        await requests.decide(reviewer, id, { ...fields, title: "Annual return", decision: "APPROVED" })
        expect((await requests.list(creator, { state: "ready" }, 1, 20)).counts.ready).toBeGreaterThan(0)
        await expect(closeTaskRequest(requester, id, "Not needed")).rejects.toThrow("TASK_REQUEST_NOT_FOUND")
        await closeTaskRequest(creator, id, "The client filed it themselves")
        await expect(closeTaskRequest(creator, id, "Again")).rejects.toThrow("TASK_REQUEST_CLOSED")
        expect((await requests.list(creator, { state: "ready" }, 1, 20)).rows.map(r => r.id)).not.toContain(id)
        expect((await requests.list(creator, { state: "not_created" }, 1, 20)).rows.map(r => r.id)).toContain(id)
        expect((await requests.list(requester, { state: "not_created" }, 1, 20)).rows.map(r => r.id)).toContain(id)
        const read = await requests.read(creator, id)
        expect(read?.mayCreate).toBe(false)
        expect(read?.row.closeReason).toBe("The client filed it themselves")
        await expect(TaskService.create({
            sourceRequestId: id, title: "Annual return", description: fields.description, difficulty: 0,
            assigneeIds: ["report"], deadline: new Date(Date.now() + 86_400_000).toISOString(),
            locationId: "shared", clientId: fields.clientId, fees: 0, expectedCost: 0,
        }, { user: creator })).rejects.toThrow("TASK_REQUEST_CLOSED")
        const notice = await prisma.notification.findFirst({ where: { userId: "report", relatedId: id }, orderBy: { createdAt: "desc" } })
        expect(JSON.stringify(notice)).toContain("notice_task_request_not_created")
    })

    it("creates independent linked tasks under one original and protects the group boundary", async () => {
        const draft = {
            title: "Prepare client filing", description: "Prepare the client's filing.", difficulty: 0,
            locationId: "shared", assigneeIds: ["report"], deadline: new Date(Date.now() + 86_400_000).toISOString(),
        }
        const root = await TaskService.create(draft, { user: creator })
        const [documents, forms] = await Promise.all([
            TaskService.create({ ...draft, title: "Collect documents" }, { user: creator }, root.id),
            TaskService.create({ ...draft, title: "Prepare forms", assigneeIds: ["peer"] }, { user: creator }, root.id),
        ])
        expect(documents).toMatchObject({ nestedUnderTaskId: root.id, status: "PENDING" })
        expect(forms).toMatchObject({ nestedUnderTaskId: root.id, status: "PENDING" })
        expect(await prisma.task.findUniqueOrThrow({
            where: { id: forms.id }, include: { assignees: { select: { id: true } } },
        })).toMatchObject({ assignees: [{ id: "peer" }] })
        expect(await prisma.task.findUniqueOrThrow({
            where: { id: root.id }, include: { nestedTasks: { select: { id: true } } },
        })).toMatchObject({
            createdAt: root.createdAt, nestedFinishedAt: null,
            nestedTasks: expect.arrayContaining([{ id: documents.id }, { id: forms.id }]),
        })
        await expect(TaskService.create(draft, { user: creator }, documents.id)).rejects.toThrow("NESTED_TASK_ORIGINAL_REQUIRED")
        await expect(TaskService.create(draft, { user: requester }, root.id)).rejects.toThrow("ACCESS_DENIED")
        await expect(TaskService.create({ ...draft, assigneeIds: ["elsewhere"] }, { user: outsider }, root.id)).rejects.toThrow("NESTED_TASK_NOT_FOUND")
        await prisma.task.update({ where: { id: root.id }, data: { nestedFinishedAt: new Date() } })
        await expect(TaskService.create(draft, { user: creator }, root.id)).rejects.toThrow("NESTED_TASK_GROUP_FINISHED")
        expect(await prisma.task.count({ where: { nestedUnderTaskId: root.id } })).toBe(2)
    })

    it("finishes a nested group only after every task is approved and keeps the timestamp on retry", async () => {
        const { finishNestedTask } = await import("./services/nested-task.service")
        const manager = employee("creator", { "tasks.create": "COMPANY", "tasks.review": "COMPANY", "tasks.revert": "COMPANY", "tasks.view": "COMPANY" })
        const draft = {
            title: "Finish this filing", description: "Review all work in the group.", difficulty: 0,
            locationId: "shared", assigneeIds: ["report"], deadline: new Date(Date.now() + 86_400_000).toISOString(),
        }
        const original = await TaskService.create(draft, { user: manager })
        const member = await TaskService.create({ ...draft, title: "Verify the filing" }, { user: manager }, original.id)
        await expect(finishNestedTask(original.id, manager)).rejects.toThrow("NESTED_TASK_APPROVALS_PENDING")
        await expect(finishNestedTask(original.id, outsider)).rejects.toThrow("NESTED_TASK_NOT_FOUND")
        for (const task of [original, member]) {
            await TaskService.submit(task.id, "report", { user: requester }, {})
            expect((await TaskService.review(task.id, { user: manager }, { status: "APPROVED" })).status).toBe("AWAITING_RATING")
        }
        await TaskService.revert(member.id, { user: manager }, { reason: "Check totals again" })
        await expect(finishNestedTask(original.id, manager)).rejects.toThrow("NESTED_TASK_APPROVALS_PENDING")
        await TaskService.submit(member.id, "report", { user: requester }, {})
        await TaskService.review(member.id, { user: manager }, { status: "APPROVED" })
        const [first, retry] = await Promise.all([finishNestedTask(original.id, manager), finishNestedTask(original.id, manager)])
        expect(first).toEqual(retry)
        expect((await prisma.task.findUniqueOrThrow({ where: { id: original.id } })).nestedFinishedAt).toEqual(first)
        expect(await prisma.auditLog.count({ where: { entityId: original.id, action: "FINISH_NESTED_TASK" } })).toBe(1)
        await expect(TaskService.create(draft, { user: manager }, original.id)).rejects.toThrow("NESTED_TASK_GROUP_FINISHED")
        await expect(TaskService.revert(member.id, { user: manager }, { reason: "Try another revision" })).rejects.toThrow("NESTED_TASK_GROUP_FINISHED")
    })

    it("saves a reason, notifies the requester, and keeps rejected requests out of task creation", async () => {
        const { id } = await requests.submit(requester, { ...fields, clientId: null })
        await requests.decide(reviewer, id, { ...fields, clientId: null, decision: "REJECTED", reason: "Duplicate request" })
        expect((await requests.read(requester, id))?.row.rejectionReason).toBe("Duplicate request")
        expect(await requests.read(creator, id)).toBeNull()
        const notification = await prisma.notification.findFirst({ where: { userId: requester.id, relatedId: id } })
        expect(notification?.messageKey).toBe("notice_task_request_rejected")
    })
    it("approves a request as it's sent by whoever may review it, and settles a record's renewal as its task is handed in", async () => {
        await db.query(`
            INSERT INTO "ClientSection" (id, title, "clientId", "updatedAt") VALUES ('licences', 'Licences', 'client-own', now());
            INSERT INTO "ClientNote" (id, content, "sectionId", "updatedAt", "expiryDate") VALUES
                ('trade-licence', 'Trade licence', 'licences', now(), now() + interval '10 days');
        `)
        // The team leader may review their own request (§7.62): approved at once, its empty amounts a real 0, nobody told it waits.
        const leader = employee("leader", { "task_requests.create": "OWN", "task_requests.approve": "TEAM", "records.view": "COMPANY" })
        const own = await requests.submit(leader, taskRequestFields.parse({ title: "Office supplies", description: "Order paper." }))
        const ownRow = await prisma.taskRequest.findUniqueOrThrow({ where: { id: own.id } })
        expect(ownRow.status).toBe("APPROVED")
        expect(ownRow.decidedById).toBe("leader")
        expect([Number(ownRow.fees), Number(ownRow.expectedCost)]).toEqual([0, 0])
        expect(await prisma.notification.count({ where: { relatedId: own.id, type: "TASK_REQUEST_NEW" } })).toBe(0)

        // A renewal names its record, whose client it takes; one renewal at a time.
        const asker = employee("report", { "task_requests.create": "OWN", "records.view": "COMPANY" })
        await expect(requests.submit(requester, { ...fields, recordId: "trade-licence" })).rejects.toThrow("RECORD_NOT_FOUND")
        const renewal = await requests.submit(asker, { ...fields, clientId: null, recordId: "trade-licence" })
        expect(await prisma.taskRequest.findUniqueOrThrow({ where: { id: renewal.id } })).toMatchObject({ status: "PENDING", recordId: "trade-licence", clientId: "client-own" })
        await expect(requests.submit(asker, { ...fields, clientId: null, recordId: "trade-licence" })).rejects.toThrow("RECORD_RENEWAL_OPEN")
        expect((await requests.read(asker, renewal.id))?.record).toMatchObject({ id: "trade-licence", content: "Trade licence", expired: false, canOpen: true })
        // Its badge opens the request for whoever may open it: the one who sent it, or one who may review it; plain for anyone else.
        const { RecordService } = await import("./services/record.service")
        const badge = async (user: ReturnType<typeof employee>) => (await RecordService.get({ user } as never, "trade-licence")).renewalRequestId
        expect(await badge(asker)).toBe(renewal.id)
        expect(await badge(employee("leader", { "task_requests.approve": "TEAM", "records.view": "COMPANY" }))).toBe(renewal.id)
        expect(await badge(employee("peer", { "records.view": "COMPANY" }))).toBeNull()

        await requests.decide(reviewer, renewal.id, { ...fields, decision: "APPROVED" })
        const task = await TaskService.create({
            sourceRequestId: renewal.id, title: "Renew trade licence", description: fields.description, difficulty: 0,
            assigneeIds: ["report"], deadline: new Date(Date.now() + 86_400_000).toISOString(),
            locationId: "shared", clientId: "client-own", fees: 1500, expectedCost: 0,
        }, { user: creator })
        expect(task.recordId).toBe("trade-licence")
        await expect(requests.submit(asker, { ...fields, clientId: null, recordId: "trade-licence" })).rejects.toThrow("RECORD_RENEWAL_OPEN")

        // Handed in by someone who doesn't add and edit records: the record waits for its document.
        await expect(TaskService.submit(task.id, "report", { user: asker }, {
            renewal: { issued: true, expiryDate: "2030-01-01", files: [] },
        })).rejects.toThrow("RECORD_RENEWAL_INVALID")
        await TaskService.submit(task.id, "report", { user: asker }, { renewal: { issued: false } })
        const settled = await prisma.task.findUniqueOrThrow({ where: { id: task.id } })
        expect(settled.renewalSettledAt).not.toBeNull()
        expect((await prisma.clientRecord.findUniqueOrThrow({ where: { id: "trade-licence" } })).awaitingIssueAt).not.toBeNull()
        await expect(requests.submit(asker, { ...fields, clientId: null, recordId: "trade-licence" })).rejects.toThrow("RECORD_RENEWAL_OPEN")

        // Handed in by a transfer, it settles the same way (Codex on PR 558): its record waits for its document.
        await db.query(`INSERT INTO "ClientNote" (id, content, "sectionId", "updatedAt", "expiryDate") VALUES ('tax-card', 'Tax card', 'licences', now(), now() + interval '10 days')`)
        const second = await requests.submit(asker, { ...fields, clientId: null, recordId: "tax-card" })
        await requests.decide(reviewer, second.id, { ...fields, decision: "APPROVED" })
        const moved = await TaskService.create({
            sourceRequestId: second.id, title: "Renew tax card", description: fields.description, difficulty: 0,
            assigneeIds: ["report"], deadline: new Date(Date.now() + 86_400_000).toISOString(),
            locationId: "shared", clientId: "client-own", fees: 0, expectedCost: 0,
        }, { user: creator })
        await TaskService.transfer(moved.id, { user: { ...creator, name: "Creator One" } }, { newAssigneeIds: ["peer"] })
        const handedOver = await prisma.task.findUniqueOrThrow({ where: { id: moved.id } })
        expect(handedOver.status).toBe("PENDING_CONFIRMATION")
        expect(handedOver.renewalSettledAt).not.toBeNull()
        expect((await prisma.clientRecord.findUniqueOrThrow({ where: { id: "tax-card" } })).awaitingIssueAt).not.toBeNull()

        // An archived client's record takes no renewal request (Codex on PR 558).
        await db.query(`INSERT INTO "ClientNote" (id, content, "sectionId", "updatedAt", "expiryDate") VALUES ('permit', 'Permit', 'licences', now(), now() - interval '1 day')`)
        await prisma.client.update({ where: { id: "client-own" }, data: { archivedAt: new Date() } })
        await expect(requests.submit(asker, { ...fields, clientId: null, recordId: "permit" })).rejects.toThrow("TASK_REQUEST_CLIENT")
        expect(await requests.renewing(asker, "permit")).toBeNull()
        await prisma.client.update({ where: { id: "client-own" }, data: { archivedAt: null } })
    })
})

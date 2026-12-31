import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest"
import { readFileSync } from "node:fs"
import { withGrants } from "./permissions/test-actors"

/**
 * Who opens an uploaded file (LATER_CHANGES_PLAN.md §7.77): whoever sees what
 * carries it, by that thing's own rule, and nobody else. The rows here stand
 * in for the database's; each kind's own rule is the real one, but for the
 * lists of expenses and charges, whose rules are their services' (their own
 * tests, on a real Postgres).
 */

const STORED = "https://abc.supabase.co/storage/v1/object/public/app-assets/"
const url = (path: string) => STORED + path

type Row = Record<string, any>
const db = vi.hoisted(() => ({ tasks: [] as any[], obligations: [] as any[], records: [] as any[], costs: [] as any[], entries: [] as any[], users: [] as any[], statements: [] as any[], asked: [] as string[] }))
const lists = vi.hoisted(() => ({ expense: false, clientExpense: false, charges: null as null | object }))

vi.mock("@/lib/prisma", () => {
    const text = (v: unknown) => typeof v === "string" ? v : JSON.stringify(v ?? "")
    const ofCompany = (row: any, where: any) => !where.companyId || row.companyId === where.companyId
    const nameIn = (where: any): string => where.receiptUrl ?? where.photoUrl ?? where.avatar
    return { prisma: {
        task: {
            findMany: async ({ where, take }: any) => { db.asked.push("task"); return db.tasks.filter(t => ofCompany(t, where) && text(t.attachments).includes(where.OR[0].attachments.array_contains[0].url)).slice(0, take).map(t => ({ _count: { nestedTasks: 0 }, nestedUnderTaskId: null, ...t })) },
            findUnique: async ({ where }: any) => db.tasks.find(t => t.id === where.id) ?? null,
        },
        obligation: {
            findMany: async ({ where }: any) => { db.asked.push("obligation"); return db.obligations.filter(o => ofCompany(o, where) && text(o.attachments).includes(where.attachments.contains)) },
            findUnique: async ({ where }: any) => db.obligations.find(o => o.id === where.id) ?? null,
        },
        clientRecord: { findMany: async ({ where }: any) => {
            db.asked.push("record")
            const asked = where.section.client
            return db.records.filter(r => (!asked.companyId || r.section.client.companyId === asked.companyId) && (!asked.OR || r.on?.includes(asked.OR[0].responsibleAccountantId)) && (text(r.attachment).includes(where.OR[0].attachment.contains) || text(r.earlierFiles).includes(where.OR[0].attachment.contains)))
        } },
        taskCost: { findFirst: async ({ where }: any) => where.AND
            ? db.costs.find(c => c.id === where.AND[0].id && c.charged) ?? null
            : db.costs.map(c => ({ ...c, task: { _count: { nestedTasks: 0 }, nestedUnderTaskId: null, ...db.tasks.find(t => t.id === c.taskId) } })).find(c => c.receiptUrl === nameIn(where) && (!where.task || c.task.companyId === where.task.companyId)) ?? null },
        cashAdvanceEntry: { findFirst: async ({ where }: any) => db.entries.find(e => e.photoUrl === nameIn(where) && ofCompany(e, where)) ?? null },
        issuedClientStatement: { findFirst: async ({ where }: any) => db.statements.find(s => s.receiptUrls.includes(where.receiptUrls.has) && (!where.client || s.companyId === where.client.companyId)) ?? null },
        user: { findFirst: async ({ where }: any) => db.users.find(u => u.avatar === nameIn(where) && ofCompany(u, where)) ?? null },
    } }
})
vi.mock("@/lib/services/expense.service", () => ({ ExpenseService: { seesReceipt: async () => lists.expense } }))
vi.mock("@/lib/services/client-expense.service", () => ({ seesClientExpenseReceipt: async () => lists.clientExpense }))
vi.mock("@/lib/services/charge.service", () => ({ chargesWhere: async () => lists.charges }))

const who = (id: string, role: string, companyId: string | null = "c1", more: Row = {}) => ({ user: withGrants({ id, role, companyId, ...more }) }) as any
const ADMIN = who("a1", "ADMIN"), OTHER = who("a2", "ADMIN", "c2"), SUPER = who("sa1", "SUPER_ADMIN", null)
const LEADER = who("l1", "TEAM_LEADER"), LEADER2 = who("l2", "TEAM_LEADER"), EHAB = who("e1", "EMPLOYEE")
/** The same person in a company whose package has no tasks, obligations, records or costs. */
const without = (session: any) => ({ user: { ...session.user, featureAccess: { unrestricted: false, bundles: ["HR"] } } })
const ehab = { id: "e1", teamLeaderId: "l1" }, dina = { id: "e2", teamLeaderId: "l2" }

const open = async (session: any, path: string) => (await import("./services/file-access.service")).fileFor(session, path.split("/"))

const before = process.env.NEXT_PUBLIC_SUPABASE_URL
beforeAll(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = "https://abc.supabase.co" })
afterAll(() => { if (before === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = before })
beforeEach(() => {
    for (const rows of Object.values(db)) rows.length = 0
    Object.assign(lists, { expense: false, clientExpense: false, charges: null })
})

describe("a file of another company's", () => {
    it("is refused before anything is looked up, whatever it's on; a Super Admin opens any company's", async () => {
        db.tasks.push({ id: "t1", companyId: "c1", assignees: [ehab], formerAssignees: [], attachments: [{ url: url("c1/misc/1.pdf") }] })
        expect(await open(OTHER, "c1/misc/1.pdf")).toBeNull()
        for (const path of ["c1/logos/1.png", "c1/avatars/1.png", "c1/records/1.pdf", "c1/receipts/1.jpg"]) expect(await open(OTHER, path), path).toBeNull()
        expect(db.asked).toEqual([])
        expect(await open(SUPER, "c1/misc/1.pdf")).toMatchObject({ path: "c1/misc/1.pdf" })
        // Someone of no company, as an account being set up.
        expect(await open(who("x", "EMPLOYEE", null), "c1/logos/1.png")).toBeNull()
    })
})

describe("a task's file", () => {
    beforeEach(() => { db.tasks.push({ id: "t1", companyId: "c1", assignees: [ehab], formerAssignees: [], attachments: [{ url: url("c1/misc/1.pdf"), name: "Totals.pdf" }] }) })

    it("opens for whoever its page opens for, under its name", async () => {
        for (const session of [ADMIN, LEADER, EHAB, SUPER]) expect(await open(session, "c1/misc/1.pdf"), session.user.id).toEqual({ path: "c1/misc/1.pdf", name: "Totals.pdf" })
        // Another team's leader.
        expect(await open(LEADER2, "c1/misc/1.pdf")).toBeNull()
    })

    it("someone taken off the task still opens it, as its page still does", async () => {
        db.tasks[0].assignees = [dina]
        expect(await open(LEADER, "c1/misc/1.pdf")).toBeNull()
        db.tasks[0].formerAssignees = [ehab]
        expect(await open(EHAB, "c1/misc/1.pdf")).not.toBeNull()
    })

    it("in a group, only a task of it they see", async () => {
        db.tasks[0]._count = { nestedTasks: 1 }
        expect(await open(EHAB, "c1/misc/1.pdf")).not.toBeNull()
        db.tasks[0].assignees = [dina]
        expect(await open(EHAB, "c1/misc/1.pdf")).toBeNull()
        expect(await open(ADMIN, "c1/misc/1.pdf")).not.toBeNull()
    })

    it("on many tasks, opens for whoever sees any one of them", async () => {
        const theirs = db.tasks.pop()
        for (let i = 0; i < 40; i++) db.tasks.push({ ...theirs, id: `copy${i}`, assignees: [dina] })
        expect(await open(LEADER, "c1/misc/1.pdf")).toBeNull()
        db.tasks.push(theirs)
        expect(await open(LEADER, "c1/misc/1.pdf")).not.toBeNull()
    })

    it("not without the Tasks module", async () => {
        expect(await open(without(ADMIN), "c1/misc/1.pdf")).toBeNull()
    })

    it("a file nothing carries is nobody's, a Super Admin's included", async () => {
        for (const session of [ADMIN, SUPER]) expect(await open(session, "c1/misc/never-saved.pdf")).toBeNull()
        // Nor a folder no upload is saved from.
        for (const path of ["c1/other/1.pdf", "templates/template_ar.xlsx", "c1/misc/../records/1.pdf"]) expect(await open(SUPER, path), path).toBeNull()
    })
})

describe("an obligation's file", () => {
    it("opens for whoever sees the obligation", async () => {
        db.obligations.push({ id: "o1", companyId: "c1", assignees: [ehab], attachments: JSON.stringify([{ url: url("c1/misc/2.pdf"), name: "Licence.pdf" }]) })
        for (const session of [ADMIN, LEADER, EHAB]) expect(await open(session, "c1/misc/2.pdf"), session.user.id).toEqual({ path: "c1/misc/2.pdf", name: "Licence.pdf" })
        expect(await open(LEADER2, "c1/misc/2.pdf")).toBeNull()
        expect(await open(without(ADMIN), "c1/misc/2.pdf")).toBeNull()
    })

    it("not for an address that only begins as its own does", async () => {
        db.obligations.push({ id: "o1", companyId: "c1", assignees: [ehab], attachments: JSON.stringify([{ url: url("c1/misc/2.pdfx") }]) })
        expect(await open(ADMIN, "c1/misc/2.pdf")).toBeNull()
    })
})

describe("a record's file", () => {
    const record = (companyId: string, more: Row) => ({ attachment: null, earlierFiles: null, section: { client: { companyId } }, ...more })

    it("opens for whoever sees records, one a renewal replaced included", async () => {
        db.records.push(record("c1", { attachment: JSON.stringify([{ url: url("c1/records/1.pdf"), name: "Licence.pdf", size: 5 }]), earlierFiles: JSON.stringify([{ url: url("c1/records/0.pdf"), name: "Old.pdf", size: 5, replacedAt: "2026-12-01T00:00:00Z" }]) }))
        expect(await open(ADMIN, "c1/records/1.pdf")).toEqual({ path: "c1/records/1.pdf", name: "Licence.pdf" })
        expect(await open(ADMIN, "c1/records/0.pdf")).toEqual({ path: "c1/records/0.pdf", name: "Old.pdf" })
        // Someone who isn't on its client, until they are (CLIENTS_PLAN.md §9.2).
        expect(await open(EHAB, "c1/records/1.pdf")).toBeNull()
        db.records[0].on = ["e1"]
        for (const path of ["c1/records/1.pdf", "c1/records/0.pdf"]) expect(await open(EHAB, path), path).not.toBeNull()
        // Someone whose role holds no See records.
        expect(await open({ user: { ...EHAB.user, grants: "" } }, "c1/records/1.pdf")).toBeNull()
        expect(await open(without(ADMIN), "c1/records/1.pdf")).toBeNull()
    })

    it("a Super Admin's upload opens in the company whose record carries it, and no other", async () => {
        db.records.push(record("c1", { attachment: JSON.stringify([{ url: url("platform/records/1.pdf"), name: "Licence.pdf", size: 5 }]) }))
        expect(await open(ADMIN, "platform/records/1.pdf")).not.toBeNull()
        expect(await open(SUPER, "platform/records/1.pdf")).not.toBeNull()
        expect(await open(OTHER, "platform/records/1.pdf")).toBeNull()
    })
})

describe("a receipt", () => {
    const path = "c1/receipts/1.jpg"

    it("on a task's cost: with its task, for whoever added it, and in what its client owes", async () => {
        db.tasks.push({ id: "t1", companyId: "c1", assignees: [ehab], formerAssignees: [], attachments: [] })
        db.costs.push({ id: "k1", taskId: "t1", authorId: "l2", receiptUrl: url(path), charged: true })
        for (const session of [ADMIN, LEADER, EHAB, LEADER2, SUPER]) expect(await open(session, path), session.user.id).toEqual({ path })
        db.costs[0].authorId = "e1"
        expect(await open(LEADER2, path)).toBeNull()
        lists.charges = {}
        expect(await open(LEADER2, path)).toEqual({ path })
        db.costs[0].charged = false
        expect(await open(LEADER2, path)).toBeNull()
    })

    it("on an expense or a client's expense, as their lists reach it", async () => {
        expect(await open(EHAB, path)).toBeNull()
        lists.expense = true
        expect(await open(EHAB, path)).toEqual({ path })
        lists.expense = false
        lists.clientExpense = true
        expect(await open(EHAB, path)).toEqual({ path })
        expect(await open(without(EHAB), path)).toBeNull()
    })

    it("kept with a statement, for whoever sees the company's charges", async () => {
        db.statements.push({ companyId: "c1", receiptUrls: [url(path)] })
        expect(await open(ADMIN, path)).toEqual({ path })
        expect(await open(EHAB, path)).toBeNull()
    })
})

describe("a cash advance's hand-over photo", () => {
    it("opens for whose advance it is, their leader and the company's", async () => {
        db.entries.push({ companyId: "c1", photoUrl: url("c1/cash-advances/1.jpg"), user: ehab })
        for (const session of [EHAB, LEADER, ADMIN]) expect(await open(session, "c1/cash-advances/1.jpg"), session.user.id).not.toBeNull()
        for (const session of [who("e2", "EMPLOYEE"), LEADER2]) expect(await open(session, "c1/cash-advances/1.jpg"), session.user.id).toBeNull()
    })
})

describe("a logo and a person's photo", () => {
    it("open for their company's people, kept by the browser", async () => {
        for (const path of ["c1/logos/1.png", "c1/avatars/1.png"]) expect(await open(EHAB, path)).toEqual({ path, keep: true })
    })

    it("a photo a Super Admin uploaded, where it's on one of the company's", async () => {
        expect(await open(EHAB, "platform/avatars/1.png")).toBeNull()
        db.users.push({ companyId: "c1", avatar: url("platform/avatars/1.png") })
        expect(await open(EHAB, "platform/avatars/1.png")).not.toBeNull()
        expect(await open(OTHER, "platform/avatars/1.png")).toBeNull()
    })

    it("till their mobile number is given, the logo of the page that asks for it, and nothing else", async () => {
        const asked = who("e1", "EMPLOYEE", "c1", { emailVerified: true, employeeMobileMissing: true })
        expect(await open(asked, "c1/logos/1.png")).not.toBeNull()
        expect(await open(asked, "c1/avatars/1.png")).toBeNull()
    })
})

describe("how it's sent", () => {
    it("both routes ask first, and send from Nizmo's own address", () => {
        const people = readFileSync("app/api/files/[...path]/route.ts", "utf8")
        expect(people).toContain("await fileFor(session, path)")
        expect(people).toContain("if (!file) return new NextResponse(null, { status: 404 })")
        const portal = readFileSync("app/api/portal/logo/[name]/route.ts", "utf8")
        expect(portal).toContain('storedPath([viewer.companyId, "logos", name])')
        // Their area's bar has it while they set up the two-factor their company asks for.
        expect(portal).toContain("allowClientMfaSetup: true")
        const sent = readFileSync("lib/services/stored-file.ts", "utf8")
        for (const header of ['"X-Content-Type-Options": "nosniff"', '"private, no-store"', '"application/octet-stream"']) expect(sent, header).toContain(header)
    })
})

import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * Who's told a client's record is expiring (CLIENTS_PLAN.md §0.2, §9.2):
 * everyone at work who sees the client and may open its records, by an open
 * task or obligation for it too, whoever added it, each once. With nobody to tell, it stays owed.
 *
 * Against a real Postgres: lib/records.db.test.ts.
 */

vi.setConfig({ testTimeout: 60_000 })

type Person = { id: string; companyId: string; status: string; permissions: string[] }
const VIEWS = ["records.view"]
const PEOPLE: Person[] = [
    // The responsible accountant, whose role sees every client too.
    { id: "accountant", companyId: "c1", status: "ACTIVE", permissions: [...VIEWS, "clients.view_all"] },
    { id: "staff", companyId: "c1", status: "OFFLINE", permissions: VIEWS },
    { id: "admin", companyId: "c1", status: "ACTIVE", permissions: [...VIEWS, "clients.view_all"] },
    // Not on it, with an open task for it, and with an open obligation.
    { id: "tasked", companyId: "c1", status: "ACTIVE", permissions: VIEWS },
    { id: "obliged", companyId: "c1", status: "ACTIVE", permissions: VIEWS },
    // On the client, without See records; on it, and suspended; and on none.
    { id: "noRecords", companyId: "c1", status: "ACTIVE", permissions: [] },
    { id: "away", companyId: "c1", status: "SUSPENDED", permissions: VIEWS },
    { id: "elsewhere", companyId: "c1", status: "ACTIVE", permissions: VIEWS },
    { id: "otherAdmin", companyId: "c2", status: "ACTIVE", permissions: [...VIEWS, "clients.view_all"] },
]
const ACCOUNTANT = "accountant"
const STAFF = ["staff", "noRecords", "away"]
/** Who has open work for it. */
const OPEN = { tasks: ["tasked", "staff"], obligations: ["obliged"] }
const DAY = 86_400_000

const db = { people: PEOPLE, module: true, record: null as any, notices: [] as any[], client: [] as string[] }

/** Whether a person is one this asks for: the parts of it that toldOf writes. */
function asks(person: Person, where: any): boolean {
    return Object.entries(where).every(([key, value]: [string, any]) => {
        if (key === "AND") return value.every((one: any) => asks(person, one))
        if (key === "OR") return value.some((one: any) => asks(person, one))
        if (key === "companyId") return person.companyId === value
        if (key === "status") return value.in.includes(person.status)
        if (key === "assignedRole") return person.permissions.includes(value.grants.some.permission)
        if (key === "accountantFor") return value.some.id === "noor" && person.id === ACCOUNTANT
        if (key === "clientStaff") return value.some.clientId === "noor" && STAFF.includes(person.id)
        if (key === "tasks" || key === "obligations") return value.some.clientId === "noor" && value.some.status.in.includes("PENDING") && !value.some.status.in.includes("APPROVED") && OPEN[key].includes(person.id)
        throw new Error(`not read here: ${key}`)
    })
}

vi.mock("@/lib/prisma", () => {
    const prisma: any = {
        company: {
            findMany: async () => [{ timezone: "Africa/Cairo" }],
            findUnique: async () => ({ package: { hasCompanyManagement: db.module, hasHR: true, hasClientPortal: true } }),
        },
        client: { findUnique: async () => ({ companyId: "c1" }) },
        user: { findMany: async ({ where }: any) => db.people.filter(person => asks(person, where)).map(({ id }) => ({ id })) },
        clientRecord: {
            // Expiring today is asked for by a day's end, a reminder by its days.
            findMany: async ({ where }: any) => {
                const today = "notifiedOnExpiry" in where
                const due = today ? db.record.expiryDate >= where.expiryDate.gte && db.record.expiryDate < where.expiryDate.lt : db.record.expiryDate >= where.expiryDate.gte && db.record.reminderDays > 0
                return due && !db.record[today ? "notifiedOnExpiry" : "notifiedDaysBefore"] ? [{ ...db.record }] : []
            },
            updateMany: async ({ data }: any) => { Object.assign(db.record, data); return { count: 1 } },
        },
        notification: { createMany: async ({ data }: any) => { db.notices.push(...data); return { count: data.length } } },
        $queryRaw: async (sql: TemplateStringsArray, value: any) => sql.join("?").includes('FROM "User"') ? value.map((id: string) => ({ id })) : [{ clientId: "noor" }],
        $transaction: async (run: any) => run(prisma),
    }
    return { prisma }
})
vi.mock("@/lib/storage", () => ({ supabase: { storage: { from: () => ({}) } } }))
vi.mock("@/lib/services/portal-documents.service", () => ({
    addDocumentReminder: async (_tx: unknown, id: string) => { db.client.push(id) }, notifyDocumentChange: async () => {}, remindOfMovedRecord: async () => {},
}))

const due = (inDays: number, over: object = {}) => {
    const today = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date()) + "T00:00:00Z").getTime()
    return {
        id: "r1", content: "E-invoice token", expiryDate: new Date(today + inDays * DAY), reminderDays: 30, notifiedOnExpiry: false, notifiedDaysBefore: false,
        createdById: null, createdBySuperAdminId: null, section: { clientId: "noor", sharedWithClientAt: null, client: { name: "Al Noor", nameAr: "النور" } }, ...over,
    }
}
const run = async () => (await import("./services/record.service")).RecordService.checkExpiries()
const told = () => db.notices.map(notice => notice.userId).sort()

const start = (record: any, over: object = {}) => Object.assign(db, { people: PEOPLE, module: true, notices: [], client: [], record }, over)

describe("a record's reminder", () => {
    it("goes to its client's accountant, the others on it, whoever has open work for it and whoever sees every client, each once", async () => {
        start(due(10))
        expect(await run()).toMatchObject({ expiringToday: 0, reminded: 1 })
        expect(told()).toEqual(["accountant", "admin", "obliged", "staff", "tasked"])
        expect(db.notices[0]).toMatchObject({ type: "NOTE_REMINDER", relatedId: "/dashboard/records/r1" })
        // Once for the deadline, and the client beside them.
        await run()
        expect(db.notices).toHaveLength(5)
        expect(db.client).toEqual(["r1"])
    })

    it("goes to the same people on the day it expires", async () => {
        start(due(0))
        expect(await run()).toMatchObject({ expiringToday: 1, reminded: 0 })
        expect(told()).toEqual(["accountant", "admin", "obliged", "staff", "tasked"])
        expect(db.notices[0].type).toBe("NOTE_EXPIRING")
    })

    it("doesn't go to whoever added it for adding it, a Super Admin included", async () => {
        start(due(10, { createdById: "elsewhere" }))
        await run()
        expect(told()).not.toContain("elsewhere")
        start(due(10, { createdBySuperAdminId: "sa" }))
        await run()
        expect(db.notices.filter(notice => notice.superAdminId)).toEqual([])
        expect(told()).toEqual(["accountant", "admin", "obliged", "staff", "tasked"])
    })

    it("stays owed while nobody at work sees the client, and goes once somebody does", async () => {
        for (const [record, mark] of [[due(10), "notifiedDaysBefore"], [due(0), "notifiedOnExpiry"]] as const) {
            start(record, { people: PEOPLE.filter(person => ["noRecords", "away", "elsewhere", "otherAdmin"].includes(person.id)) })
            expect(await run()).toMatchObject({ expiringToday: 0, reminded: 0 })
            expect(db.record[mark]).toBe(false)
            expect(db.notices).toEqual([])
            db.people = PEOPLE
            await run()
            expect(db.record[mark]).toBe(true)
            expect(told()).toEqual(["accountant", "admin", "obliged", "staff", "tasked"])
        }
    })

    it("tells nobody at a company whose package has no records, and still reminds the client", async () => {
        start(due(10), { module: false })
        await run()
        expect(db.notices).toEqual([])
        expect(db.record.notifiedDaysBefore).toBe(true)
        expect(db.client).toEqual(["r1"])
    })
})

describe("the form", () => {
    it("says who's reminded, in both languages", () => {
        expect(en.records_reminder_hint).toBe("Everyone who sees this client is reminded then, and again on the day.")
        expect(ar.records_reminder_hint).toBe("يُذكَّر حينها كل من يظهر له هذا العميل، ثم في يوم الانتهاء.")
        expect(readFileSync("components/records/RecordForm.tsx", "utf8")).toContain("hint={t('records_reminder_hint')}")
    })
})

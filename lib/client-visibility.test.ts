import { describe, it, expect, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { withGrants } from "./permissions/test-actors"
import { stripComments } from "./strip-comments"
import { PERMISSIONS } from "./permissions/catalogue"
import { BUILT_IN_GRANTS } from "./permissions/built-in"
import { decodeGrants, encodeGrants } from "./permissions/grants"

/**
 * Who sees which clients (CLIENTS_PLAN.md §9.2): those they're on, as the
 * responsible accountant or one of the others who work on the client; every
 * one of the company's with See all clients, the built-in Admin's alone until
 * the owner gives it; every company's for a Super Admin.
 *
 * The rule here, and that nothing reads a client without it. What the records
 * routes answer is lib/client-visibility-routes.test.ts's.
 */

type Fixture = { id: string; companyId: string; responsibleAccountantId: string | null; staff: { userId: string }[] }
const CLIENTS: Fixture[] = [
    { id: "answers", companyId: "c1", responsibleAccountantId: "e1", staff: [] },
    { id: "works", companyId: "c1", responsibleAccountantId: "l1", staff: [{ userId: "e2" }, { userId: "e1" }] },
    { id: "another", companyId: "c1", responsibleAccountantId: "l1", staff: [{ userId: "e2" }] },
    { id: "nobody", companyId: "c1", responsibleAccountantId: null, staff: [] },
    // Another company's, with someone of the first still on it, as after a mistake in the data.
    { id: "theirs", companyId: "c2", responsibleAccountantId: "e1", staff: [{ userId: "e1" }] },
]

/** Whether a row is one a condition asks for, as Prisma reads it: the parts this rule uses. */
function matches(row: any, where: any): boolean {
    return Object.entries(where ?? {}).every(([key, asked]: [string, any]) => {
        if (key === "AND") return asked.every((one: any) => matches(row, one))
        if (key === "OR") return asked.some((one: any) => matches(row, one))
        if (asked && typeof asked === "object") {
            if ("in" in asked) return asked.in.includes(row[key])
            if ("some" in asked) return row[key].some((one: any) => matches(one, asked.some))
            throw new Error(`not read here: ${key} ${JSON.stringify(asked)}`)
        }
        return row[key] === asked
    })
}

const asked: unknown[] = []
vi.mock("@/lib/prisma", () => ({ prisma: { client: { findFirst: async ({ where }: any) => {
    asked.push(where)
    return CLIENTS.find(client => matches(client, where)) ?? null
} } } }))

const who = (id: string, role: string, companyId: string | null = "c1") => withGrants({ id, role, companyId }) as any
const SUPER = who("sa", "SUPER_ADMIN", null), ADMIN = who("a1", "ADMIN"), LEADER = who("l1", "TEAM_LEADER"), EMPLOYEE = who("e1", "EMPLOYEE")
/** An employee the owner gave See all clients. */
const GIVEN = { ...EMPLOYEE, id: "e9", grants: encodeGrants({ ...decodeGrants(EMPLOYEE.grants), "clients.view": "COMPANY", "clients.view_all": "COMPANY" }) }

const rule = () => import("./services/client-visibility")

describe("which clients someone sees", () => {
    it("are the ones they're on, as the accountant or beside them, and no others", async () => {
        const { seenClients, seesClient } = await rule()
        const seen = (user: any) => CLIENTS.filter(client => matches(client, seenClients(user))).map(client => client.id)
        expect(seen(EMPLOYEE)).toEqual(["answers", "works"])
        expect(seen(LEADER)).toEqual(["works", "another"])
        expect(seen(who("e7", "EMPLOYEE"))).toEqual([])
        for (const user of [EMPLOYEE, LEADER, ADMIN, GIVEN, SUPER, who("a2", "ADMIN", "c2")])
            for (const client of CLIENTS) expect(await seesClient(user, { clientId: client.id, companyId: client.companyId }), `${user.id} ${client.id}`).toBe(seen(user).includes(client.id))
    })

    it("are all of the company's with See all clients, and every company's for a Super Admin, with nothing read", async () => {
        const { seenClients, seesClient, seesAllClients } = await rule()
        asked.length = 0
        const seen = (user: any) => CLIENTS.filter(client => matches(client, seenClients(user))).map(client => client.id)
        for (const user of [ADMIN, GIVEN]) {
            expect(seesAllClients(user)).toBe(true)
            expect(seen(user)).toEqual(["answers", "works", "another", "nobody"])
            expect(await seesClient(user, { clientId: "nobody", companyId: "c1" })).toBe(true)
            expect(await seesClient(user, { clientId: "theirs", companyId: "c2" })).toBe(false)
        }
        expect(seen(SUPER)).toHaveLength(CLIENTS.length)
        expect(await seesClient(SUPER, { clientId: "theirs", companyId: "c2" })).toBe(true)
        expect(asked).toEqual([])
    })

    it("are none for one with no company, or who can't be told apart", async () => {
        const { seenClients, seesClient, andSeenClient } = await rule()
        for (const user of [{ ...EMPLOYEE, companyId: null }, { ...EMPLOYEE, id: undefined }, { ...ADMIN, companyId: null }]) {
            expect(CLIENTS.filter(client => matches(client, seenClients(user)))).toEqual([])
            expect(await seesClient(user, { clientId: "answers", companyId: "c1" })).toBe(false)
        }
        expect(andSeenClient({ ...EMPLOYEE, id: undefined }).sql).toBe("AND FALSE")
    })

    it("narrow what's theirs the same way, leaving what's no client's", async () => {
        const { ofSeenClients, ofSeenClientsOrNone, seenClients } = await rule()
        for (const user of [ADMIN, GIVEN, SUPER]) {
            expect(ofSeenClients(user)).toEqual({})
            expect(ofSeenClientsOrNone(user)).toEqual({})
        }
        expect(ofSeenClients(EMPLOYEE)).toEqual({ client: seenClients(EMPLOYEE) })
        expect(ofSeenClientsOrNone(EMPLOYEE)).toEqual({ OR: [{ clientId: null }, { client: seenClients(EMPLOYEE) }] })
    })

    it("are the same ones in SQL", async () => {
        const { andSeenClient } = await rule()
        for (const user of [ADMIN, GIVEN, SUPER]) expect(andSeenClient(user).sql).toBe("")
        const { sql, values } = andSeenClient(EMPLOYEE)
        expect(sql.replace(/\s+/g, " ")).toBe(`AND c."companyId" = ? AND (c."responsibleAccountantId" = ? OR EXISTS (SELECT 1 FROM "ClientStaff" cs WHERE cs."clientId" = c.id AND cs."userId" = ?))`)
        expect(values).toEqual(["c1", "e1", "e1"])
    })
})

describe("See all clients", () => {
    it("is for the whole company, brings See clients, and is the built-in Admin's alone", () => {
        expect(PERMISSIONS["clients.view_all"]).toMatchObject({ code: 139, module: "CLIENTS", scopes: ["COMPANY"], implies: ["clients.view"] })
        expect(BUILT_IN_GRANTS.ADMIN["clients.view_all"]).toBe("COMPANY")
        for (const role of ["TEAM_LEADER", "EMPLOYEE"] as const) expect(BUILT_IN_GRANTS[role]["clients.view_all"], role).toBeUndefined()
    })

    it("is written for the companies there by the migration that keeps who works on a client", () => {
        const sql = readFileSync("prisma/migrations/20270421000000_client_staff/migration.sql", "utf8")
        expect(sql).toContain('CREATE TABLE "ClientStaff"')
        expect(sql).toContain('ALTER TABLE "ClientStaff" ENABLE ROW LEVEL SECURITY')
        expect(sql).toContain("'clients.view_all', 'COMPANY'")
        // Additions only.
        expect(sql).not.toMatch(/\bDROP\b|\bDELETE FROM\b/)
    })
})

/**
 * What reads a client, or what's a client's, without the rule, and why it may.
 * Everything else that does asks it, so a new way in without it fails here.
 */
const WITHOUT: Record<string, string> = {
    "lib/client-password-reset.ts": "the client's own person",
    "lib/client-password-change.ts": "the client's own person",
    "lib/client-sign-in.ts": "the client's own person",
    "lib/auth.ts": "the client's own person",
    "app/api/portal/language/route.ts": "the client's own person",
    "app/api/auth/mfa-recovery/request/route.ts": "the client's own person",
    "lib/services/client-invitation.service.ts": "the client's own person",
    "lib/services/client-notifications.service.ts": "the client's own people",
    "lib/services/device-notice.service.ts": "sends what was already told",
    "lib/services/tax-update-email.service.ts": "sent by the clock, to the client's own people",
    "lib/services/document-reminder-email.service.ts": "sent by the clock, to the client's own people",
    "lib/services/maintenance.service.ts": "a Super Admin's",
    "lib/services/company.service.ts": "a Super Admin's, and the company's own logo",
    "lib/services/dashboard-stats.service.ts": "a Super Admin's",
    "lib/services/rollback-expenses.ts": "a Super Admin's",
    "lib/services/rollback-custody.ts": "a Super Admin's",
    "lib/services/rollback-money.ts": "a Super Admin's",
    "lib/services/audit-company.ts": "which company a log entry is of",
    "lib/services/list.service.ts": "a saved name merged into another, wherever it's used",
    "lib/services/cost-receipts.ts": "whether a receipt is in use, answered yes or no",
    "lib/services/name-spelling.service.ts": "spellings learned from the company's names",
}
const READS = /\b(prisma|tx|db)\.(client|recordSection|clientRecord|clientAccount|clientFee|clientExpense|issuedClientStatement|clientStaff|taxPosition|taxClaim|taxNotice|location)\.(find|count|group|aggregate|update|delete|create|upsert)|(FROM|JOIN|UPDATE|INTO) "(Client|ClientNote|ClientSection|ClientExpense|ClientFee|Location)"/
const ASKS = /\b(seesClient|seenClients|ofSeenClients|ofSeenClientsOrNone|andSeenClient|seesAllClients|seersOf|clientFor)\(/

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? sources(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) && !/\.(test|harness)\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : [])

describe("everything that reads a client", () => {
    it("asks who sees it, or says here why it needn't", () => {
        const reading = [...sources("lib"), ...sources("app")].filter(file => READS.test(stripComments(readFileSync(file, "utf8"))))
        const silent = reading.filter(file => !ASKS.test(stripComments(readFileSync(file, "utf8"))))
        expect(silent.sort()).toEqual(Object.keys(WITHOUT).sort())
    })
})

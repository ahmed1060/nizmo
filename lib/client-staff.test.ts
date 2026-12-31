import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { withGrants } from "./permissions/test-actors"
import { encodeGrants } from "./permissions/grants"
import { AUDIT_ACTIONS } from "./audit-codes"
import { KNOWN_REFUSALS } from "./api-errors"
import { STAFF_AT_ONCE } from "./client-team"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * The others who work on a client beside its responsible accountant
 * (CLIENTS_PLAN.md §9.2): who sees them, who adds and takes them off, and
 * what's refused.
 */

const db = {
    client: { id: "noor", companyId: "c1", name: "Al Noor", archivedAt: null as Date | null, responsibleAccountantId: "l1" as string | null },
    staff: [] as string[],
    people: [
        { id: "e1", firstName: "Eman", lastName: "One", companyId: "c1", role: "EMPLOYEE", status: "ACTIVE" },
        { id: "e2", firstName: "Ehab", lastName: "Two", companyId: "c1", role: "EMPLOYEE", status: "SUSPENDED" },
        { id: "l1", firstName: "Lina", lastName: "Lead", companyId: "c1", role: "TEAM_LEADER", status: "ACTIVE" },
        { id: "gone", firstName: "Gamal", lastName: "Gone", companyId: "c1", role: "EMPLOYEE", status: "ARCHIVED" },
        { id: "far", firstName: "Farah", lastName: "Far", companyId: "c2", role: "EMPLOYEE", status: "ACTIVE" },
    ],
    logged: [] as { action: string; people: string[] }[],
}
const reset = () => { Object.assign(db, { staff: ["e2"], logged: [] }); Object.assign(db.client, { archivedAt: null, responsibleAccountantId: "l1" }) }

vi.mock("@/lib/prisma", () => {
    const prisma: any = {
        client: {
            findUnique: async ({ where }: any) => where.id === db.client.id ? db.client : null,
            // Whether they're on it, as the rule asks (client-visibility.ts).
            findFirst: async ({ where }: any) => {
                const [{ id }, seen] = where.AND
                const user = seen.OR[0].responsibleAccountantId
                return id === db.client.id && seen.companyId === db.client.companyId && (db.client.responsibleAccountantId === user || db.staff.includes(user)) ? { id } : null
            },
        },
        clientStaff: {
            findMany: async ({ where }: any) => db.staff.filter(id => where.userId.in.includes(id)).map(userId => ({ userId })),
            createMany: async ({ data }: any) => { db.staff.push(...data.map((row: any) => row.userId)); return { count: data.length } },
            deleteMany: async ({ where }: any) => { const was = db.staff.length; db.staff = db.staff.filter(id => id !== where.userId); return { count: was - db.staff.length } },
        },
        user: { findUnique: async ({ where }: any) => db.people.find(p => p.id === where.id) ?? null },
        $queryRaw: async (sql: TemplateStringsArray, value: any) => sql.join("?").includes('FROM "Client"') ? [db.client] : db.people.filter(p => value.includes(p.id)),
        $transaction: async (run: any) => run(prisma),
    }
    return { prisma }
})
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async (action: string, _type: string, _id: string, { details }: any) => { db.logged.push({ action, people: details.people }) } } }))

const who = (id: string, role: string, companyId: string | null = "c1") => withGrants({ id, role, companyId }) as any
/** Someone who may pick who's responsible, and sees only their own. */
const picks = (id: string) => ({ ...who(id, "EMPLOYEE"), grants: encodeGrants({ "clients.view": "COMPANY", "clients.pick_accountant": "COMPANY" }) })
const ADMIN = who("a1", "ADMIN")
const service = () => import("./services/client-staff.service")
const refusal = (work: Promise<unknown>) => work.then(() => "done", (error: Error) => error.message)

describe("adding people to a client", () => {
    it("adds those who aren't on it yet, once each, and says who in the audit log", async () => {
        reset()
        const { addClientStaff } = await service()
        expect(await addClientStaff(ADMIN, { clientId: "noor", userIds: ["e1", "e1", "e2", "l1"] })).toEqual({ added: 1 })
        expect(db.staff).toEqual(["e2", "e1"])
        expect(db.logged).toEqual([{ action: "ADD_CLIENT_STAFF", people: ["Eman One"] }])
        // Again changes nothing, and writes nothing down.
        expect(await addClientStaff(ADMIN, { clientId: "noor", userIds: ["e1"] })).toEqual({ added: 0 })
        expect(db.logged).toHaveLength(1)
    })

    it("is for whoever may pick who's responsible, on a client they see", async () => {
        reset()
        const { addClientStaff } = await service()
        const add = (user: any) => refusal(addClientStaff(user, { clientId: "noor", userIds: ["e1"] }))
        expect(await add({ ...picks("l1"), grants: encodeGrants({ "clients.view": "COMPANY" }) })).toBe("CLIENT_STAFF_FORBIDDEN")
        expect(await add(picks("e9"))).toBe("CLIENT_NOT_FOUND")
        expect(await add(who("a2", "ADMIN", "c2"))).toBe("CLIENT_NOT_FOUND")
        expect(db.staff).toEqual(["e2"])
        // Its accountant, and one of the others on it.
        expect(await add(picks("l1"))).toBe("done")
        db.staff = ["e2"]
        expect(await add(picks("e2"))).toBe("done")
    })

    it("refuses another company's people, one whose contract ended, and an archived client", async () => {
        reset()
        const { addClientStaff } = await service()
        const add = (userIds: unknown) => refusal(addClientStaff(ADMIN, { clientId: "noor", userIds }))
        for (const people of [["far"], ["nobody"], ["e1", "far"]]) expect(await add(people)).toBe("CLIENT_STAFF_NOT_IN_COMPANY")
        expect(await add(["e1", "gone"])).toBe("CLIENT_STAFF_CONTRACT_ENDED")
        for (const people of [undefined, [], "e1", [""], [1], Array(STAFF_AT_ONCE + 1).fill("e1")]) expect(await add(people)).toBe("CLIENT_STAFF_PEOPLE_REQUIRED")
        db.client.archivedAt = new Date(0)
        expect(await add(["e1"])).toBe("CLIENT_ARCHIVED")
        expect(db.staff).toEqual(["e2"])
        expect(db.logged).toEqual([])
    })
})

describe("taking someone off a client", () => {
    it("closes it to them at once, and says who in the audit log", async () => {
        reset()
        const { removeClientStaff } = await service()
        const { seesClient } = await import("./services/client-visibility")
        const sees = () => seesClient(who("e2", "EMPLOYEE"), { clientId: "noor", companyId: "c1" })
        expect(await sees()).toBe(true)
        expect(await removeClientStaff(ADMIN, "noor", "e2")).toEqual({ removed: true })
        expect(await sees()).toBe(false)
        expect(db.logged).toEqual([{ action: "REMOVE_CLIENT_STAFF", people: ["Ehab Two"] }])
        // Taken off already: nothing more to write down.
        expect(await removeClientStaff(ADMIN, "noor", "e2")).toEqual({ removed: false })
        expect(db.logged).toHaveLength(1)
    })

    it("is refused as adding is", async () => {
        reset()
        const { removeClientStaff } = await service()
        expect(await refusal(removeClientStaff(picks("e9"), "noor", "e2"))).toBe("CLIENT_NOT_FOUND")
        expect(await refusal(removeClientStaff(ADMIN, "noor", ""))).toBe("CLIENT_STAFF_PEOPLE_REQUIRED")
        db.client.archivedAt = new Date(0)
        expect(await refusal(removeClientStaff(ADMIN, "noor", "e2"))).toBe("CLIENT_ARCHIVED")
        expect(db.staff).toEqual(["e2"])
    })
})

describe("around it", () => {
    it("whoever adds a client and doesn't see them all is on it from the start", () => {
        const service = readFileSync("lib/services/client.service.ts", "utf8")
        expect(service).toContain("if (byUser && !seesAllClients(session.user)) await tx.clientStaff.create({ data: { clientId: client.id, userId: byUser } })")
    })

    it("one of them picked as its accountant is no longer among them", () => {
        expect(readFileSync("lib/services/client-accountant.service.ts", "utf8")).toContain("if (userId) await tx.clientStaff.deleteMany({ where: { clientId: client.id, userId: userId as string } })")
    })

    it("a tax number another client has names it only to whoever sees it", async () => {
        const { refuseTakenTaxNumber } = await import("./services/client.service")
        const taken = async (user: any, on: boolean) => {
            const found = { id: "noor", name: "Al Noor", nameAr: "النور" }
            const reads = { client: { findFirst: async ({ where }: any) => where.taxNumberKey ? found : on ? found : null } }
            return refuseTakenTaxNumber(reads as any, user, "c1", "123-456-789").then(() => "free", (error: any) => error.client)
        }
        expect(await taken(ADMIN, false)).toEqual({ name: "Al Noor", nameAr: "النور" })
        expect(await taken(who("e1", "EMPLOYEE"), true)).toEqual({ name: "Al Noor", nameAr: "النور" })
        expect(await taken(who("e1", "EMPLOYEE"), false)).toBeNull()
        const page = readFileSync("app/(dashboard)/dashboard/clients/page.tsx", "utf8")
        expect(page).toContain(": t('client_tax_number_taken_other')")
    })

    it("is said in both languages: the section, the audit log and the refusals", () => {
        for (const action of ["ADD_CLIENT_STAFF", "REMOVE_CLIENT_STAFF"] as const) {
            expect(AUDIT_ACTIONS).toContain(action)
            expect(en[`audit_action_${action}`]).toBeTruthy()
            expect(ar[`audit_action_${action}`]).toBeTruthy()
        }
        expect([en.client_team, ar.client_team]).toEqual(["Who's responsible for this client", "المسؤولون عن العميل"])
        expect([en.perm_clients_view_all, ar.perm_clients_view_all]).toEqual(["See all clients", "عرض جميع العملاء"])
        expect(KNOWN_REFUSALS.CLIENT_STAFF_FORBIDDEN.status).toBe(403)
        expect(KNOWN_REFUSALS.CLIENT_STAFF_PEOPLE_REQUIRED.status).toBe(400)
        expect(KNOWN_REFUSALS.CLIENT_STAFF_NOT_IN_COMPANY.status).toBe(400)
        expect(KNOWN_REFUSALS.CLIENT_STAFF_CONTRACT_ENDED.status).toBe(409)
    })
})

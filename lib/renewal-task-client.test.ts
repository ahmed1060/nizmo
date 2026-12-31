import { describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { withGrants } from "./permissions/test-actors"

/**
 * A renewal's task and the record behind it (CLIENTS_PLAN.md §9.2): it's
 * read and renewed by whoever sees the record's client, as the task's people
 * do while it's open (lib/client-visibility.test.ts). One who doesn't, as
 * where the task was moved to another client, hands it in as one who can't
 * renew it does.
 */

const { reads, prisma } = vi.hoisted(() => {
    const reads = { on: [] as string[], record: true }
    const prisma: any = {
        clientRecord: { findUnique: async () => reads.record ? { section: { clientId: "k1" } } : null },
        client: { findFirst: async ({ where }: any) => {
            const [, seen] = where.AND
            return reads.on.includes(seen.OR[0].responsibleAccountantId) ? { id: "k1" } : null
        } },
    }
    return { reads, prisma }
})
vi.mock("@/lib/prisma", () => ({ prisma }))
vi.mock("@/lib/storage", () => ({ supabase: null }))
vi.mock("@/lib/services/portal-documents.service", () => ({ notifyDocumentChange: async () => {}, addDocumentReminder: async () => {}, remindOfMovedRecord: async () => {} }))

const { RecordService } = await import("./services/record.service")
const as = (id: string, role: string, companyId: string | null = "c1") => ({ user: withGrants({ id, role, companyId }) }) as any
const mayRenew = (session: any, companyId: string | null = "c1") => RecordService.mayRenew(session, companyId, "r1")

describe("a renewal's task", () => {
    it("renews the record for whoever adds and edits records and sees its client", async () => {
        reads.on = ["l1"]
        expect(await mayRenew(as("l1", "TEAM_LEADER"))).toBe(true)
        expect(await mayRenew(as("a1", "ADMIN"))).toBe(true)
    })

    it("doesn't for one who doesn't see the client, whatever they may do with records", async () => {
        reads.on = ["someone-else"]
        expect(await mayRenew(as("l1", "TEAM_LEADER"))).toBe(false)
    })

    it("nor for another company's people, or a Super Admin, who sends no renewal", async () => {
        reads.on = ["l1"]
        expect(await mayRenew(as("l1", "TEAM_LEADER", "c2"))).toBe(false)
        expect(await mayRenew(as("sa", "SUPER_ADMIN", null))).toBe(false)
        expect(await mayRenew(as("l1", "TEAM_LEADER"), null)).toBe(false)
    })

    it("sends the record's text to the page by that alone, and is asked again as it's handed in", () => {
        const page = readFileSync("app/(dashboard)/dashboard/tasks/[id]/page.tsx", "utf8")
        expect(page).toContain("renews: task.record && task.recordId && await RecordService.mayRenew(")
        expect(page).toContain("record: undefined,")
        const service = readFileSync("lib/services/task.service.ts", "utf8")
        expect(service.match(/!await RecordService\.mayRenew\(/g)).toHaveLength(2)
    })
})

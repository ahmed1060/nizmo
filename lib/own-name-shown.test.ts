import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

/**
 * One's own name in the page's language (LATER_CHANGES_PLAN.md §3.1, step
 * 8o): the session keeps it in both languages, at sign-in and on its minute's
 * check, as it does the company's (lib/company-name-shown.test.ts), so one
 * completed or corrected by whoever may edit it shows without signing in
 * again; and the account button and its menu show the page's.
 */

const db = vi.hoisted(() => ({ user: null as any }))
vi.mock("@/lib/prisma", () => ({
    prisma: {
        // What's asked of the row and nothing else, as Postgres answers.
        user: { findUnique: async ({ select }: any) => db.user && Object.fromEntries(Object.entries(db.user).filter(([key]) => !select || key in select)), update: async () => ({}) },
        systemSettings: { findUnique: async () => null },
    },
}))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {}, logSystemError: async () => "ref" } }))

import { authOptions } from "@/lib/auth"
import { CATALOGUE_VERSION } from "@/lib/permissions/catalogue"
import { sessionPersonName } from "@/lib/names"

const jwt = (args: any) => authOptions.callbacks!.jwt!(args) as Promise<any>
const session = (token: any) => authOptions.callbacks!.session!({ session: { user: {} } as any, token } as any) as Promise<any>
const HANA = {
    sessionVersion: 0, keptSession: null, status: "ACTIVE", emailVerifiedAt: new Date(), mfaEnabled: false, mustChangePassword: false, whatsappNumber: "0100",
    role: "ADMIN", roleId: null, assignedRole: null, actingUntil: null, company: null,
    firstName: "Hana", lastName: "Saad", firstNameAr: "هنا", lastNameAr: "سعد",
}
const token = (more: object = {}) => ({ sub: "u1", role: "ADMIN", roleId: null, roleVersion: 0, grants: "", catalogue: CATALOGUE_VERSION, sessionVersion: 0, checkedAt: Date.now() - 61_000, firstName: "Hanna", lastName: "Saad", name: "Hanna Saad", ...more })

beforeEach(() => { db.user = { ...HANA } })

describe("one's own name", () => {
    it("is caught up in both languages on the session's minute's check", async () => {
        const caught = await jwt({ token: token() })
        expect(caught).toMatchObject({ name: "Hana Saad", firstName: "Hana", lastName: "Saad", firstNameAr: "هنا", lastNameAr: "سعد" })
        const { user } = await session(caught)
        expect(sessionPersonName(user, "ar")).toBe("هنا سعد")
        expect(sessionPersonName(user, "en")).toBe("Hana Saad")
    })

    it("is left as it is between two checks", async () => {
        expect(await jwt({ token: token({ checkedAt: Date.now() }) })).toMatchObject({ firstName: "Hanna", name: "Hanna Saad" })
    })

    it("is the one there is while it's in one language only, and a whole one where that's all a session has", () => {
        expect(sessionPersonName({ firstName: "Hana", lastName: "Saad", firstNameAr: null, lastNameAr: null }, "ar")).toBe("Hana Saad")
        expect(sessionPersonName({ firstName: "هنا", lastName: "سعد", firstNameAr: "هنا", lastNameAr: "سعد" }, "en")).toBe("هنا سعد")
        // One of a client's people, kept by one name.
        expect(sessionPersonName({ name: "Mona Fouad" }, "ar")).toBe("Mona Fouad")
        expect(sessionPersonName({}, "ar")).toBe("")
    })

    it("is what the account button and its menu show", () => {
        const header = readFileSync("components/DashboardHeader.tsx", "utf8")
        expect(header).toContain("name: sessionPersonName(currentUser, locale),")
        expect(readFileSync("components/FacePhoto.tsx", "utf8")).toContain("sessionPersonName(session.user, locale)")
        expect(readFileSync("components/expenses/ExpensesTab.tsx", "utf8")).toMatch(/viewerName = viewer \? sessionPersonName\(/)
    })
})

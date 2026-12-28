import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

/**
 * The invitation a client's people are sent, and the page it opens, name
 * the office, the client and whoever wrote to them in the reader's language
 * (LATER_CHANGES_PLAN.md §3.1, step 8n). The email said them in English to
 * those who read Arabic.
 */

const fake = vi.hoisted(() => ({ person: null as unknown }))
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findUnique: async () => fake.person } } }))

import { senderIn, senderOf } from "./services/client-account.service"

const staff = { id: "a1", role: "ADMIN", companyId: "c1" }

beforeEach(() => {
    fake.person = { firstName: "Amal", lastName: "Ali", firstNameAr: "أمل", lastNameAr: "علي", email: "amal@office.invalid" }
})

describe("the invitation", () => {
    it("names whoever sends it in the language it's written in, and no one for a Super Admin", async () => {
        const sender = await senderOf(staff)
        expect(senderIn("ar", sender)).toEqual({ name: "أمل علي", email: "amal@office.invalid" })
        expect(senderIn("en", sender)).toEqual({ name: "Amal Ali", email: "amal@office.invalid" })
        expect(senderIn("ar", await senderOf({ id: "s1", role: "SUPER_ADMIN" }))).toBeNull()
    })

    it("says the one name there is where the sender has one only", async () => {
        fake.person = { firstName: "Amal", lastName: "Ali", firstNameAr: null, lastNameAr: null, email: "amal@office.invalid" }
        expect(senderIn("ar", await senderOf(staff))?.name).toBe("Amal Ali")
    })

    it("is written with the office's and the client's names in both languages, and its page shows the page's", () => {
        const service = readFileSync("lib/services/client-account.service.ts", "utf8")
        expect(service.match(/client: saved\.client,/g)).toHaveLength(2)
        expect(service).toContain("office: nameIn(invitation.language, invitation.office),")
        expect(service).toContain("client: nameIn(invitation.language, invitation.client),")
        const page = readFileSync("app/(auth)/invitation/page.tsx", "utf8")
        expect(page).toContain("office: nameIn(locale, { en: view.office, ar: view.officeAr })")
        expect(page).toContain("client: nameIn(locale, { en: view.client, ar: view.clientAr })")
    })
})

import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

/**
 * What a client's people are sent, and the page their invitation opens, name
 * the office, the client and whoever wrote to them in the reader's language
 * (LATER_CHANGES_PLAN.md §3.1, step 8n). The email said them in English to
 * those who read Arabic.
 */

type Mail = { fromName: string; replyTo: { name: string; address: string } | null; subject: string; text: string }
const fake = vi.hoisted(() => ({ send: vi.fn<(mail: Mail) => Promise<string>>(async () => "SENT"), person: null as unknown, account: null as unknown }))
vi.mock("@/lib/email", () => ({ sendOfficeEmail: fake.send }))
vi.mock("@/lib/page-brand-colour", () => ({ defaultBrandColour: async () => null }))
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findUnique: async () => fake.person }, clientAccount: { findUnique: async () => fake.account } } }))

import { sendTaxUpdateEmails, taxEmailPlan } from "./services/tax-update-email.service"
import { senderIn, senderOf } from "./services/client-account.service"

const PEOPLE = [
    { name: "Mona Fouad", email: "mona@client.invalid", language: "ar" },
    { name: "Omar Adel", email: "omar@client.invalid", language: "en" },
]
const OFFICE = { name: "Al Amal Accounting", nameAr: "الأمل للمحاسبة", taxUpdateEmails: true, package: { hasCompanyManagement: true, hasHR: true, hasClientPortal: true } }
const tx = (company: object) => ({ company: { findUniqueOrThrow: async () => company }, clientAccount: { findMany: async () => PEOPLE } }) as never
const staff = { id: "a1", role: "ADMIN", companyId: "c1" }

beforeEach(() => {
    fake.send.mockClear()
    fake.person = { firstName: "Amal", lastName: "Ali", firstNameAr: "أمل", lastNameAr: "علي", email: "amal@office.invalid" }
})

async function sent(company: object, client: { name: string; nameAr: string | null }) {
    const plan = await taxEmailPlan(tx(company), { id: "k1", companyId: "c1", ...client }, null, "2026-12-28", "2026-12-27")
    if (plan.state !== "send") throw new Error(plan.state)
    await sendTaxUpdateEmails(plan, staff, "k1", "https://nizmo.vercel.app", Date.now() + 5000)
    const [arabic, english] = fake.send.mock.calls.map(([mail]) => mail)
    return { arabic, english }
}

describe("the update email", () => {
    it("names the office, the client and the sender in each reader's own language", async () => {
        const { arabic, english } = await sent(OFFICE, { name: "Al Noor Trading", nameAr: "النور للتجارة" })
        expect(arabic.fromName).toBe("الأمل للمحاسبة")
        expect(arabic.replyTo).toEqual({ name: "أمل علي", address: "amal@office.invalid" })
        expect(arabic.subject).toContain("النور للتجارة")
        for (const inEnglish of ["Al Amal", "Al Noor", "Amal Ali"]) expect(arabic.subject + arabic.text).not.toContain(inEnglish)

        expect(english.fromName).toBe("Al Amal Accounting")
        expect(english.replyTo?.name).toBe("Amal Ali")
        expect(english.subject).toContain("Al Noor Trading")
        expect(english.subject + english.text).not.toMatch(/النور|الأمل|أمل/)
    })

    it("says the one name there is where a name is in one language only", async () => {
        const { arabic, english } = await sent({ ...OFFICE, nameAr: null }, { name: "Al Noor Trading", nameAr: null })
        expect(arabic.fromName).toBe("Al Amal Accounting")
        expect(arabic.subject).toContain("Al Noor Trading")
        expect(english.subject).toContain("Al Noor Trading")
    })
})

describe("the invitation", () => {
    it("names whoever sends it in the language it's written in, and no one for a Super Admin", async () => {
        const sender = await senderOf(staff)
        expect(senderIn("ar", sender)).toEqual({ name: "أمل علي", email: "amal@office.invalid" })
        expect(senderIn("en", sender)).toEqual({ name: "Amal Ali", email: "amal@office.invalid" })
        expect(senderIn("ar", await senderOf({ id: "s1", role: "SUPER_ADMIN" }))).toBeNull()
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

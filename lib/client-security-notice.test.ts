import { beforeEach, expect, it, vi } from "vitest"

const fake = vi.hoisted(() => ({ later: [] as (() => Promise<void>)[], send: vi.fn<(mail: { fromName: string; text: string }) => Promise<string>>(async () => "SENT") }))
vi.mock("next/server", async importOriginal => ({ ...(await importOriginal<typeof import("next/server")>()), after: (run: () => Promise<void>) => { fake.later.push(run) } }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/lib/page-brand-colour", () => ({ defaultBrandColour: async () => null }))
vi.mock("@/lib/email", () => ({ sendOfficeEmail: fake.send }))

import { sendClientSecurityNotice } from "./services/client-security-notice.service"

beforeEach(() => { fake.later.length = 0; fake.send.mockClear() })

// PR 572: it named the office in English to those who read Arabic.
it("names the office in the reader's language in a security email", async () => {
    const person = { id: "p1", name: "A Person", email: "person@example.invalid", company: { name: "An Office", nameAr: "مكتب" } }
    sendClientSecurityNotice({ ...person, language: "ar" }, "password")
    sendClientSecurityNotice({ ...person, language: "en" }, "password")
    sendClientSecurityNotice({ ...person, language: "ar", company: { name: "An Office", nameAr: null } }, "password")
    for (const run of fake.later) await run()
    expect(fake.send.mock.calls.map(([mail]) => mail.fromName)).toEqual(["مكتب", "An Office", "An Office"])
    expect(fake.send.mock.calls[0][0].text).toContain("مكتب")
})

import { afterEach, expect, it, vi } from "vitest"

const fake = vi.hoisted(() => ({
    jar: new Map<string, string>(),
    add: vi.fn(),
    send: vi.fn(),
}))
vi.mock("next/headers", () => ({
    cookies: async () => ({
        get: (name: string) => ({ value: fake.jar.get(name) }),
        set: (name: string, value: string) => fake.jar.set(name, value),
    }),
}))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/lib/services/client-security-notice.service", () => ({
    addClientSecurityNotice: fake.add,
    sendClientSecurityNotice: fake.send,
}))

import { recognizeClientBrowser } from "./client-browser-recognition"

afterEach(() => vi.unstubAllEnvs())

it("recognizes browsers per client account independently of device trust", async () => {
    vi.stubEnv("NEXTAUTH_SECRET", "browser-recognition-test-only")
    const person = { id: "p1", name: "A Person", email: "person@example.invalid", language: "en", company: { name: "An Office", nameAr: null } }
    const another = { ...person, id: "p2", email: "another@example.invalid" }
    await recognizeClientBrowser(person)
    await recognizeClientBrowser(person)
    await recognizeClientBrowser(another)
    await recognizeClientBrowser(person)
    expect(fake.add.mock.calls.map(([, id, event]) => [id, event])).toEqual([["p1", "newBrowser"], ["p2", "newBrowser"]])
    expect(fake.send.mock.calls).toEqual([[person, "newBrowser"], [another, "newBrowser"]])
    fake.jar.clear()
    await recognizeClientBrowser(person)
    expect(fake.send).toHaveBeenCalledTimes(3)
})

import { describe, it, expect, vi, beforeEach } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

/**
 * `GET /api/version` (LATER_CHANGES_PLAN.md §7.44): the Super Admin's own
 * What's new goes to a signed-in Super Admin and to nobody else, and a Super
 * Admin always sees What's new, whatever System settings says.
 */
const session = vi.hoisted(() => ({ current: null as null | { user: { role: string } } }))
vi.mock("next-auth", () => ({ getServerSession: vi.fn(async () => session.current) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/lib/services/release.service", () => ({
    currentRelease: vi.fn(async () => ({ kind: "preview", code: "abc1234", builtAt: null })),
    whatsNewShown: vi.fn(async () => false),
}))

async function ask() {
    const { GET } = await import("@/app/api/version/route")
    return (await GET()).json()
}

describe("GET /api/version, by who asks", () => {
    beforeEach(() => { session.current = null })

    it("sends nobody signed out the Super Admin's entries, and follows System settings", async () => {
        const body = await ask()
        expect(body.adminNews).toBeUndefined()
        expect(body.whatsNew).toBe(false)
    })

    it("sends a company's people none either", async () => {
        session.current = { user: { role: "ADMIN" } }
        const body = await ask()
        expect(body.adminNews).toBeUndefined()
        expect(body.whatsNew).toBe(false)
    })

    it("sends a Super Admin their entries, with What's new always on", async () => {
        session.current = { user: { role: "SUPER_ADMIN" } }
        const body = await ask()
        expect(body.whatsNew).toBe(true)
        expect(Array.isArray(body.adminNews) && body.adminNews.length).toBeGreaterThan(0)
    })
})

describe("the Super Admin's entries in the browser", () => {
    it("are imported by no screen", () => {
        const found: string[] = []
        const walk = (dir: string) => {
            for (const name of readdirSync(dir)) {
                const path = join(dir, name)
                if (statSync(path).isDirectory()) { walk(path); continue }
                if (!/\.tsx?$/.test(name) || /\.test\./.test(name)) continue
                const text = readFileSync(path, "utf8")
                if (/^['"]use client['"]/m.test(text) && /whats-new-admin/.test(text)) found.push(path)
            }
        }
        walk("components")
        walk("app")
        expect(found).toEqual([])
    })
})

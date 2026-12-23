import { describe, it, expect, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { withGrants } from "./permissions/test-actors"

/**
 * Every refusal a service throws as a code gets an answer that says what it
 * is. Fifteen had none: asking for leave on a day already asked for, or on a
 * past day, came back as a 500 with an error reference, logged as a fault.
 */

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !e.name.includes(".test.") ? [join(dir, e.name)] : [])

// Not refusals: a code the system itself should never produce. They stay a
// 500, logged with a reference, because something is wrong.
// FOLDER_INVALID: a caller asking MaintenanceService.removeFolder for the
// whole bucket or a path, which only code can do, and CompanyService.delete
// catches and logs it.
// INVALID_USERNAME_CODE: a code that isn't letters reaching lib/username.ts,
// which the schemas keep from happening. USERNAME_CODE_UNAVAILABLE and
// USERNAME_UNAVAILABLE: every code, or a hundred numbers in a row, taken.
// SALARY_ADVANCE_INSTALLMENT_CHANGED and _UNREADABLE: an approved month's
// installment line that isn't the next one not taken, or not one Nizmo wrote,
// which holding the salary advances while it's approved keeps from happening
// (§7.5, step 4); the approval is undone.
// TRUSTED_DEVICE_OWNER_MISSING: trusted devices removed with no account named,
// which every caller names: without it the filter would match everyone's.
const FAULTS = new Set(["BUILT_IN_ROLE_MISSING", "FOLDER_INVALID", "INVALID_USERNAME_CODE", "USERNAME_CODE_UNAVAILABLE", "USERNAME_UNAVAILABLE", "SALARY_ADVANCE_INSTALLMENT_CHANGED", "SALARY_ADVANCE_INSTALLMENT_UNREADABLE", "TRUSTED_DEVICE_OWNER_MISSING"])

describe("codes a service throws", () => {
    it("are each answered by a route, a shared answer, or the refusals map", async () => {
        const { KNOWN_REFUSALS } = await import("./api-errors")
        const thrown = new Set<string>()
        for (const f of files("lib")) {
            for (const m of readFileSync(f, "utf8").matchAll(/throw new Error\(["']([A-Z][A-Z0-9_]{3,})["']\)/g)) thrown.add(m[1])
        }
        // Anything outside the services that names the code answers it: a
        // route, a shared answer such as lib/role-errors.ts, or the sign-in page.
        const answering = [...files("app"), ...files("components"), ...files("lib").filter(f => !f.startsWith("lib/services/") && f !== "lib/api-errors.ts")]
            .map(f => readFileSync(f, "utf8").replace(/throw new Error\(["'][A-Z0-9_]+["']\)/g, ""))
            .join("\n")
        const unanswered = [...thrown].filter(c => !FAULTS.has(c) && !Object.hasOwn(KNOWN_REFUSALS, c) && !answering.includes(c)).sort()
        expect(thrown.size).toBeGreaterThan(100)
        expect(unanswered).toEqual([])
    })
})

const state = { session: null as any }
vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))

describe("the handler", () => {
    it("answers a known refusal with its status and message, not a 500", async () => {
        const { withStandardHandler } = await import("@/lib/api-utils")
        state.session = { user: withGrants({ id: "u", role: "EMPLOYEE", companyId: "c1" }) }
        const route = withStandardHandler(async () => { throw new Error("OVERLAPPING_REQUEST") })
        const res = await route(new Request("https://nizmo.test/api/day-off-requests", { method: "POST" }))
        expect(res.status).toBe(409)
        expect(await res.json()).toMatchObject({ error: "You already have a leave request for that day.", code: "OVERLAPPING_REQUEST" })
    })

    it("and a code that means nothing is still not taken for one", async () => {
        const { knownRefusal } = await import("./api-errors")
        expect(knownRefusal(new Error("toString"))).toBeUndefined()
        expect(knownRefusal(new Error("SOMETHING_ELSE"))).toBeUndefined()
        expect(knownRefusal("DATE_IN_PAST")).toBeUndefined()
    })
})

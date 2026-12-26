import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Whose notices the check-in app's push leaves for their browsers
 * (lib/services/push.service.ts, LATER_CHANGES_PLAN.md §7.76). They're left
 * out of the query itself: taken and put back, a batch of them would keep
 * everybody else's from going (Codex on PR 609).
 */
type Row = Record<string, any>
const state = vi.hoisted(() => ({ users: [] as Row[], asked: null as Row | null }))
vi.mock("@/lib/prisma", () => ({
    prisma: {
        user: { findMany: async () => state.users },
        notification: { findMany: async ({ where }: Row) => { state.asked = where; return [] } },
    },
}))
vi.mock("@/lib/services/company.service", () => ({ CompanyService: {} }))

import { PushService } from "@/lib/services/push.service"

const FULL = { hasCompanyManagement: true, hasHR: true, hasAttendanceTerminals: true, hasAttendanceMobile: true, hasClientPortal: true }
const user = (id: string, platform: "ANDROID" | "IOS", hasAttendanceMobile = true) =>
    ({ id, checkInPhones: [{ status: "ACTIVE", platform, pushToken: "tok" }], company: { package: { ...FULL, hasAttendanceMobile } } })
const flush = (...platforms: ("ANDROID" | "IOS")[]) => PushService.flush(new Date(), async () => "SENT", new Set(platforms))

beforeEach(() => { state.asked = null })

describe("the check-in app's batch", () => {
    it("leaves out whoever has a browser and an app that can't be sent to: no add-on, or no service for their phone", async () => {
        state.users = [user("app", "ANDROID"), user("no-add-on", "ANDROID", false), user("iphone", "IOS")]
        await flush("ANDROID")
        expect(state.asked?.userId).toEqual({ notIn: ["no-add-on", "iphone"] })
    })

    it("takes everybody's where the app can be sent to", async () => {
        state.users = [user("app", "ANDROID"), user("iphone", "IOS")]
        await flush("ANDROID", "IOS")
        expect(state.asked).not.toBeNull()
        expect(state.asked).not.toHaveProperty("userId")
    })
})

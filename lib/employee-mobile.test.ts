import { beforeEach, describe, expect, it, vi } from "vitest"
import { POST } from "@/app/api/account/employee-mobile/route"
import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { employeeMobileSetupPending, requiredMobileNumber } from "./employee-mobile"

const state = vi.hoisted(() => ({
    user: null as Record<string, unknown> | null,
    save: vi.fn(),
}))
vi.mock("next-auth", () => ({ getServerSession: async () => state.user ? { user: state.user } : null }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/services/user.service", () => ({ UserService: { setInitialMobile: state.save } }))

const employee = { role: "EMPLOYEE", id: "staff-a", emailVerified: true, employeeMobileMissing: true }
beforeEach(() => {
    state.user = employee
    state.save.mockReset()
})

describe("employee mobile enrollment", () => {
    it("validates with the existing rules and requires a nonempty number", () => {
        expect(requiredMobileNumber("٠١٠٠١٢٣٤٥٦٧")).toEqual({ ok: true, number: "+201001234567" })
        expect(requiredMobileNumber(" ")).toEqual({ ok: false, code: "WHATSAPP_NUMBER_REQUIRED" })
        expect(requiredMobileNumber("0221234567")).toEqual({ ok: false, code: "WHATSAPP_NUMBER_INVALID" })
    })

    it("follows the existing email and temporary password steps for staff only", () => {
        expect(employeeMobileSetupPending(employee)).toBe(true)
        expect(employeeMobileSetupPending({ ...employee, role: "ADMIN" })).toBe(true)
        for (const flags of [
            { emailVerified: false }, { mustChangePassword: true }, { employeeMobileMissing: false },
            { role: "SUPER_ADMIN" }, { role: "CLIENT_ACCOUNT" },
        ]) expect(employeeMobileSetupPending({ ...employee, ...flags })).toBe(false)
    })

    const save = async (body: unknown) => {
        return POST(new Request("http://localhost/api/account/employee-mobile", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        }))
    }

    it("saves the signed-in employee's number and refuses a blank one", async () => {
        const empty = await save({ whatsappNumber: "" })
        expect(empty.status).toBe(400)
        expect((await empty.json()).code).toBe("WHATSAPP_NUMBER_REQUIRED")
        expect((await save({ id: "staff-b", whatsappNumber: "01001234567" })).status).toBe(200)
        expect(state.save.mock.calls).toEqual([["staff-a", "+201001234567"]])
    })

    it("keeps dashboard APIs unavailable until setup completes", async () => {
        const route = withStandardHandler(async () => ApiResponse.success({ available: true }))
        const blocked = await route(new Request("http://localhost/api/employee-test"))
        expect(blocked.status).toBe(403)
        expect((await blocked.json()).code).toBe("EMPLOYEE_MOBILE_SETUP_REQUIRED")
        state.user = { ...employee, employeeMobileMissing: false }
        expect((await route(new Request("http://localhost/api/employee-test"))).status).toBe(200)
    })
})

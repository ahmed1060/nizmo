import { describe, expect, it, vi } from "vitest"

const editDetails = vi.hoisted(() => vi.fn())
vi.mock("next-auth", () => ({ getServerSession: async () => ({ user: { id: "u1", role: "ADMIN", companyId: "c1" } }) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/services/obligation.service", () => ({ ObligationService: { editDetails } }))

const details = {
    title: "Friday stock", description: "Count the remaining inventory", deadline: "2027-01-10T09:00:00.000Z",
    difficulty: 4, recurrence: "ONE_TIME", updatedAt: "2026-12-06T16:00:00.000Z",
}
async function save(body: object) {
    const { PUT } = await import("@/app/api/obligations/[id]/details/route")
    return PUT(new Request("https://nizmo.test/api/obligations/o1/details", {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }), { params: Promise.resolve({ id: "o1" }) } as never)
}

describe("editing obligation details over HTTP", () => {
    it("passes the validated form and version to the service", async () => {
        editDetails.mockResolvedValueOnce({ id: "o1" })
        expect((await save(details)).status).toBe(200)
        expect(editDetails).toHaveBeenLastCalledWith("o1", details, expect.objectContaining({ user: expect.objectContaining({ id: "u1" }) }))
    })
    it("refuses version conflicts with a code so the form can show the current record", async () => {
        editDetails.mockRejectedValueOnce(new Error("OBLIGATION_CHANGED"))
        const response = await save(details)
        expect(response.status).toBe(409)
        expect(await response.json()).toMatchObject({ code: "OBLIGATION_CHANGED" })
    })
    it("rejects unrelated data before calling the service", async () => {
        editDetails.mockClear()
        expect((await save({ ...details, status: "APPROVED" })).status).toBe(400)
        expect(editDetails).not.toHaveBeenCalled()
    })
})

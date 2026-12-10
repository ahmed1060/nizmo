import { describe, expect, it, vi } from "vitest"
import { guardConnection } from "./offline-request"

const ORIGIN = "https://nizmo.test"

function setup(online = false) {
    const response = new Response("{}", { status: 200 })
    const send = vi.fn<typeof fetch>().mockResolvedValue(response)
    const report = vi.fn()
    const fetch = guardConnection(send, { origin: ORIGIN, online: () => online, report })
    return { fetch, send, report, response, reconnect: () => { online = true }, disconnect: () => { online = false } }
}

describe("app requests when a connection is unavailable (§7.31)", () => {
    it("refuses a save offline and only sends it if the person tries again", async () => {
        const { fetch, send, report, reconnect, response } = setup()
        const save = () => fetch("/api/payroll/2026/11/approve", { method: "POST", body: "{}" })
        await expect(save()).rejects.toThrow()
        expect(send).not.toHaveBeenCalled()
        expect(report).toHaveBeenCalledExactlyOnceWith("not-sent")
        reconnect()
        await Promise.resolve()
        expect(send).not.toHaveBeenCalled()
        await expect(save()).resolves.toBe(response)
        expect(send).toHaveBeenCalledTimes(1)
    })

    it("understands Request, URL and overrides to their method", async () => {
        const { fetch, send, report } = setup()
        const request = new Request(`${ORIGIN}/api/tasks/t1`, { method: "PATCH" })
        await expect(fetch(request)).rejects.toThrow()
        await expect(fetch(new URL(`${ORIGIN}/api/tasks/t1`), { method: "DELETE" })).rejects.toThrow()
        await expect(fetch(request, { method: "GET" })).resolves.toBeInstanceOf(Response)
        expect(send).toHaveBeenCalledTimes(1)
        expect(report).toHaveBeenCalledTimes(2)
    })

    it("leaves reads and external fetches alone and keeps background saves quiet", async () => {
        const { fetch, send, report } = setup()
        await fetch("/api/tasks")
        await fetch("https://telemetry.test/upload", { method: "POST" })
        await expect(fetch("/api/user/activity", { method: "POST" })).rejects.toThrow()
        await expect(fetch("/api/records/uploads", { method: "DELETE", keepalive: true })).rejects.toThrow()
        expect(send).toHaveBeenCalledTimes(2)
        expect(report).not.toHaveBeenCalled()
    })

    it("treats a lost response as uncertain and never resends it", async () => {
        const { fetch, send, report, disconnect, reconnect } = setup(true)
        const error = new TypeError("Failed to fetch")
        send.mockImplementationOnce(async () => { disconnect(); throw error })
        await expect(fetch("/api/attendance/punches", { method: "POST" })).rejects.toBe(error)
        expect(report).toHaveBeenCalledExactlyOnceWith("unconfirmed")
        reconnect()
        expect(send).toHaveBeenCalledTimes(1)
    })

    it("preserves HTTP failures and aborts without a connection warning", async () => {
        const { fetch, send, report } = setup(true)
        const refusal = new Response(null, { status: 401 })
        const abort = new DOMException("Aborted", "AbortError")
        send.mockResolvedValueOnce(refusal).mockRejectedValueOnce(abort)
        await expect(fetch("/api/tasks", { method: "POST" })).resolves.toBe(refusal)
        await expect(fetch("/api/tasks", { method: "POST" })).rejects.toBe(abort)
        expect(report).not.toHaveBeenCalled()
    })
})

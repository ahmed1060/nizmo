import { afterEach, describe, expect, it, vi } from "vitest"
import { announcePreview, exitsPreview, watchPreview } from "./client-portal-preview"

/** Two previews in two tabs of one browser: the session keeps only the last (PR 571). */
describe("a client portal preview another tab replaced", () => {
    const stops: (() => void)[] = []
    afterEach(() => { stops.splice(0).forEach(stop => stop()) })

    it("leaves the tab of the earlier preview, and only that one", async () => {
        const first = vi.fn(), second = vi.fn()
        stops.push(watchPreview("a", first), watchPreview("b", second))
        announcePreview("b")
        await vi.waitFor(() => expect(first).toHaveBeenCalledTimes(1))
        expect(second).not.toHaveBeenCalled()
        // Ended: every tab still showing it leaves.
        announcePreview(null)
        await vi.waitFor(() => expect(second).toHaveBeenCalledTimes(1))
    })

    it("ends from a tab only the preview that tab shows", () => {
        const current = { auditId: "b", clientId: "client-b", companyId: "c1", startedAt: 0 }
        expect(exitsPreview(current, "b")).toBe(true)
        expect(exitsPreview(current, "a")).toBe(false)
        expect(exitsPreview(null, "a")).toBe(false)
    })
})

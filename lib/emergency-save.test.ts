import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { listenForEmergencySave, waitForEmergencySave } from "./emergency-save"

describe("emergency saves before an account transition", () => {
    beforeEach(() => {
        vi.stubGlobal("window", new EventTarget())
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.useRealTimers()
    })

    it("waits for the slow editor even when another editor fails first", async () => {
        const slow = Promise.withResolvers<void>()
        const fastSave = vi.fn(async () => { throw new Error("Upload failed") })
        const slowSave = vi.fn(() => slow.promise)
        listenForEmergencySave(fastSave)
        listenForEmergencySave(slowSave)

        const finished = vi.fn()
        const result = waitForEmergencySave().then(finished)
        await new Promise<void>(resolve => setImmediate(resolve))
        expect(fastSave).toHaveBeenCalledOnce()
        expect(slowSave).toHaveBeenCalledOnce()
        expect(finished).not.toHaveBeenCalled()

        slow.resolve()
        await result
        expect(finished).toHaveBeenCalledOnce()
    })

    it("times out if an editor cannot finish", async () => {
        vi.useFakeTimers()
        listenForEmergencySave(() => new Promise(() => {}))
        const finished = vi.fn()
        const result = waitForEmergencySave().then(finished)
        await vi.advanceTimersByTimeAsync(7999)
        expect(finished).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        await result
        expect(finished).toHaveBeenCalledOnce()
    })

    it("continues immediately when all editors have unmounted", async () => {
        const save = vi.fn(async () => {})
        listenForEmergencySave(save)()
        await waitForEmergencySave()
        expect(save).not.toHaveBeenCalled()
    })
})

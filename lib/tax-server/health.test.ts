import { describe, it, expect } from "vitest"
import { taxServerHealth } from "./health"
import { newTaxServerToken, taxServerToken } from "./credentials"
import { bearerToken, newAgentToken } from "@/lib/attendance/agent-credentials"

/** How the office's tax server is doing, and whose token is whose (TAX_SERVER_BUILD_PLAN.md, Task 2). */

const NOW = new Date("2026-12-25T07:12:00Z")
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000)
const server = (over: Partial<Parameters<typeof taxServerHealth>[0]> = {}) => ({ enrolledAt: hoursAgo(1000), lastHeardAt: hoursAgo(1), lastRunFailed: 0, ...over })

describe("the tax server's health", () => {
    it("waits until it's paired", () => {
        expect(taxServerHealth(server({ enrolledAt: null, lastHeardAt: null }), NOW)).toBe("WAITING")
    })

    it("is silent after three days without a word, and not a moment before", () => {
        expect(taxServerHealth(server({ lastHeardAt: hoursAgo(71) }), NOW)).toBe("CONNECTED")
        expect(taxServerHealth(server({ lastHeardAt: hoursAgo(72) }), NOW)).toBe("SILENT")
        expect(taxServerHealth(server({ lastHeardAt: hoursAgo(73) }), NOW)).toBe("SILENT")
    })

    it("has problems when its last run left clients out, unless it's silent", () => {
        expect(taxServerHealth(server({ lastRunFailed: 2 }), NOW)).toBe("PROBLEMS")
        expect(taxServerHealth(server({ lastRunFailed: 2, lastHeardAt: hoursAgo(100) }), NOW)).toBe("SILENT")
    })
})

describe("its token", () => {
    it("is never taken for a fingerprint agent's, nor an agent's for it", () => {
        const [mine, agents] = [newTaxServerToken(), newAgentToken()]
        expect(mine).toMatch(/^mkt_/)
        expect(taxServerToken(`Bearer ${mine}`)).toBe(mine)
        expect(bearerToken(`Bearer ${agents}`)).toBe(agents)
        expect(taxServerToken(`Bearer ${agents}`)).toBeNull()
        expect(bearerToken(`Bearer ${mine}`)).toBeNull()
        expect(taxServerToken(null)).toBeNull()
    })
})

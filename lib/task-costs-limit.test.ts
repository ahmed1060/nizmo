import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { stripComments } from "@/lib/strip-comments"
import { TASK_COSTS_AT_ONCE_MAX, costsWithinLimit } from "@/lib/task-costs"
import { KNOWN_REFUSALS } from "@/lib/api-errors"

/**
 * How much the costs added to a task at once may total (LATER_CHANGES_PLAN.md
 * §7.28): 10,000,000, as the owner asked on 30 November, up from 10,000.
 */
describe("the costs added to a task at once", () => {
    it("may total 10,000,000", () => {
        expect(TASK_COSTS_AT_ONCE_MAX).toBe(10_000_000)
        expect(costsWithinLimit(10_050)).toBe(true)
        expect(costsWithinLimit(10_000_000)).toBe(true)
    })

    it("are refused over it, by a single piastre", () => {
        expect(costsWithinLimit(10_000_000.01)).toBe(false)
        expect(costsWithinLimit(10_000_001)).toBe(false)
    })

    it("are refused with a message naming the same limit", () => {
        expect(KNOWN_REFUSALS.COST_LIMIT_EXCEEDED.message).toBe("Costs added at once can total at most 10,000,000.")
    })

    it("are checked against it when a task is handed in", () => {
        const service = stripComments(readFileSync("lib/services/task.service.ts", "utf8"))
        expect(service).toMatch(/if \(!costsWithinLimit\(totalAdded\)\) throw new Error\("COST_LIMIT_EXCEEDED"\)/)
        expect(service).not.toMatch(/totalAdded > 10000\b/)
    })
})

import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"

// Nizmo's text joins nothing with " · " (DESIGN.md): the statements' screens
// and words (CLIENT_PORTAL_ROUND_2_PLAN.md §2).
describe("the statements' screens and words", () => {
    it("join nothing with a middle dot", () => {
        for (const file of ["components/charges/IssuedStatements.tsx", "components/portal/PortalStatements.tsx"]) {
            expect(readFileSync(file, "utf8"), file).not.toContain("·")
        }
        for (const words of [en, ar]) {
            for (const [key, text] of Object.entries(words)) {
                if (key.startsWith("portal_statement")) expect(text, key).not.toContain("·")
            }
        }
    })
})

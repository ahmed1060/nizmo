import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"

/**
 * A client expense's corrections history (Costs > Client expenses, History
 * on a row) is a list to read, with nothing in it to press. Shown with no
 * Close button, the only way out was Escape, which a phone hasn't got, and
 * the history stayed open over the page.
 */
describe("Client expense corrections history", () => {
    const source = readFileSync("components/expenses/ClientExpensesTab.tsx", "utf8")
    const history = source.slice(source.indexOf("function CorrectionHistory("))

    it("has a Close button that closes it", () => {
        const dialog = history.slice(history.indexOf("<Dialog "), history.indexOf(">\n", history.indexOf("<Dialog ")))
        expect(dialog).toContain("onClose={onClose}")
        expect(dialog).toMatch(/actions=\{<Button onClick=\{onClose\}>\{t\('close'\)\}<\/Button>\}/)
    })
})

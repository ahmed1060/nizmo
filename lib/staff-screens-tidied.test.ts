import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { arabicNames } from "@/lib/names/arabic"
import { taskReferenceMoney } from "@/lib/task-request-values"
import { countOf } from "@/lib/plural"
import { ar } from "@/lib/translations/ar"
import { en } from "@/lib/translations/en"

/** The staff screens tidied after the review of what Codex built (LATER_CHANGES_PLAN.md, 22 December, PR 582). */

const css = readFileSync("components/ui/ui.css", "utf8")
const word = (words: Record<string, string>) => (key: string) => words[key]

describe("the staff screens' words", () => {
    it("write money one way, the currency after it", () => {
        expect(taskReferenceMoney(800, "en")).toBe("800.00 EGP")
        expect(taskReferenceMoney(1234.5, "ar")).toBe("١٬٢٣٤٫٥٠ ج.م")
        expect(taskReferenceMoney(null, "en")).toBe("0.00 EGP")
    })

    it("count task requests in the right form", () => {
        expect(countOf(word(ar) as never, "ar", 3, "task_requests")).toBe("٣ طلبات مهام")
        expect(countOf(word(ar) as never, "ar", 1, "task_requests")).toBe("طلب مهمة واحد")
        expect(countOf(word(en) as never, "en", 1, "task_requests")).toBe("1 task request")
        expect(countOf(word(en) as never, "en", 3, "task_requests")).toBe("3 task requests")
    })

    it("say waiting for approval one way in each language", () => {
        for (const key of ["client_fee_pending", "client_expense_pending", "portal_statement_waiting", "expenses_status_waiting"] as const) {
            expect(en[key], key).toBe("Waiting for approval")
            expect(ar[key], key).toBe("بانتظار الاعتماد")
        }
    })
})

describe("the staff screens' rows", () => {
    it("keep their inset in a bordered list inside a card", () => {
        expect(css).toMatch(/\.ui-card \.ui-panel\.ui-rows > li > \.ui-row \{\s*padding-inline: var\(--space-4\);/)
    })
})

describe("the Arabic name beside a stored one", () => {
    it("is read within the company, once a person, and only for those who have one", async () => {
        const findMany = vi.fn(async (query: { where: unknown }) => query && [
            { id: "a", firstName: "Mona", lastName: "Adel", firstNameAr: "منى", lastNameAr: "عادل" },
            { id: "b", firstName: "Omar", lastName: "Fathy", firstNameAr: null, lastNameAr: null },
        ])
        const names = await arabicNames({ user: { findMany } } as never, "c1", ["a", "b", "a", null, undefined])
        expect([...names]).toEqual([["a", "منى عادل"]])
        expect(findMany).toHaveBeenCalledTimes(1)
        expect(findMany.mock.calls[0][0].where).toEqual({ companyId: "c1", id: { in: ["a", "b"] } })
        expect((await arabicNames({ user: { findMany } } as never, null, ["a"])).size).toBe(0)
        expect(findMany).toHaveBeenCalledTimes(1)
    })
})

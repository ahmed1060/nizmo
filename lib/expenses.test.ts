import { describe, expect, it } from "vitest"
import {
    EXPENSE_PURPOSE_MAX, EXPENSE_REASON_MAX, amountOf, dateAllowed, mayChange, purposeOf, reasonOf, receiptNeeded, receiptHint, statusTone,
} from "./expenses"

// A cost with no task (LATER_CHANGES_PLAN.md §7.25; DESIGN.md §5.5, Expenses):
// the rules Add cost, Review and the server share, tested without a browser.

describe("an expense's amount", () => {
    it("is more than 0, to the piastre", () => {
        expect(amountOf("12.50")).toEqual({ amount: 12.5 })
        expect(amountOf("1,270.00")).toEqual({ amount: 1270 })
        expect(amountOf(" 180 ")).toEqual({ amount: 180 })
        expect(amountOf(95.5)).toEqual({ amount: 95.5 })
    })

    it("reads Arabic digits as typed on an Arabic page", () => {
        expect(amountOf("٦٥٠٫٠٠")).toEqual({ amount: 650 })
        expect(amountOf("١٬٢٧٠٫٥")).toEqual({ amount: 1270.5 })
    })

    it("refuses 0 or less, as it's money spent", () => {
        expect(amountOf("0")).toEqual({ error: "EXPENSE_AMOUNT_NOT_POSITIVE" })
        expect(amountOf("0.00")).toEqual({ error: "EXPENSE_AMOUNT_NOT_POSITIVE" })
        expect(amountOf("-5")).toEqual({ error: "EXPENSE_AMOUNT_NOT_POSITIVE" })
        expect(amountOf(-5)).toEqual({ error: "EXPENSE_AMOUNT_NOT_POSITIVE" })
    })

    it("refuses more than two decimals: 12.50, not 12.505", () => {
        expect(amountOf("12.505")).toEqual({ error: "EXPENSE_AMOUNT_PIASTRE" })
        expect(amountOf(12.505)).toEqual({ error: "EXPENSE_AMOUNT_PIASTRE" })
    })

    it("refuses what isn't a number, and nothing", () => {
        expect(amountOf("twelve")).toEqual({ error: "EXPENSE_AMOUNT_NOT_NUMBER" })
        expect(amountOf("12.5.0")).toEqual({ error: "EXPENSE_AMOUNT_NOT_NUMBER" })
        expect(amountOf("")).toEqual({ error: "EXPENSE_AMOUNT_NOT_NUMBER" })
        expect(amountOf(null)).toEqual({ error: "EXPENSE_AMOUNT_NOT_NUMBER" })
        expect(amountOf(Number.NaN)).toEqual({ error: "EXPENSE_AMOUNT_NOT_NUMBER" })
    })

    it("refuses more than the column holds", () => {
        expect(amountOf("10000000000")).toEqual({ error: "EXPENSE_AMOUNT_TOO_LARGE" })
        expect(amountOf("9999999999.99")).toEqual({ amount: 9999999999.99 })
    })
})

describe("an expense's date", () => {
    it("is today or before, by the company's day", () => {
        expect(dateAllowed("2026-11-29", "2026-11-29")).toBe(true)
        expect(dateAllowed("2026-11-01", "2026-11-29")).toBe(true)
        expect(dateAllowed("2026-11-30", "2026-11-29")).toBe(false)
    })

    it("is a real day of the calendar", () => {
        expect(dateAllowed("2026-02-30", "2026-11-29")).toBe(false)
        expect(dateAllowed("29/11/2026", "2026-11-29")).toBe(false)
        expect(dateAllowed(null, "2026-11-29")).toBe(false)
    })
})

describe("what it was for, and why it's rejected", () => {
    it("needs what it was for, trimmed, up to 200 characters", () => {
        expect(purposeOf("  Taxi to the tax office  ")).toBe("Taxi to the tax office")
        expect(purposeOf("   ")).toBeNull()
        expect(purposeOf(undefined)).toBeNull()
        expect(purposeOf("x".repeat(EXPENSE_PURPOSE_MAX))).toHaveLength(200)
        expect(purposeOf("x".repeat(EXPENSE_PURPOSE_MAX + 1))).toBeNull()
    })

    it("needs a reason to reject, up to 300 characters", () => {
        expect(reasonOf(" Meals with clients go on the client's account. ")).toBe("Meals with clients go on the client's account.")
        expect(reasonOf("")).toBeNull()
        expect(reasonOf("x".repeat(EXPENSE_REASON_MAX + 1))).toBeNull()
    })
})

describe("a receipt needed", () => {
    const asked = { receiptsAsked: true, receiptFrom: 500 }

    it("at or over the company's amount, where it asks for receipts", () => {
        expect(receiptNeeded(asked, 500)).toBe(true)
        expect(receiptNeeded(asked, 1270)).toBe(true)
        expect(receiptNeeded(asked, 499.99)).toBe(false)
    })

    it("for every expense from 0", () => {
        expect(receiptNeeded({ receiptsAsked: true, receiptFrom: 0 }, 0.01)).toBe(true)
    })

    it("never where the company doesn't ask for receipts, as it starts", () => {
        expect(receiptNeeded({ receiptsAsked: false, receiptFrom: 0 }, 9000)).toBe(false)
    })

    it("says so under the receipt, as DESIGN.md words it", () => {
        expect(receiptHint(asked, 650, false)).toEqual({ key: "expenses_receipt_needed", tone: "waiting" })
        expect(receiptHint(asked, 650, true)).toEqual({ key: "expenses_receipt_attached", tone: "muted" })
        expect(receiptHint(asked, 180, false)).toEqual({ key: "expenses_receipt_optional_under", tone: "muted" })
        expect(receiptHint(asked, null, false)).toEqual({ key: "expenses_receipt_optional_under", tone: "muted" })
        expect(receiptHint({ receiptsAsked: false, receiptFrom: 0 }, 650, false)).toEqual({ key: "expenses_receipt_optional", tone: "muted" })
    })
})

describe("who may change or withdraw one", () => {
    const waiting = { status: "WAITING" as const, addedById: "u1" }

    it("whoever added it, while it's waiting", () => {
        expect(mayChange(waiting, "u1")).toBe(true)
    })

    it("not someone else, even whose it is", () => {
        expect(mayChange(waiting, "u2")).toBe(false)
    })

    it("not once it's decided or paid", () => {
        for (const status of ["APPROVED", "REJECTED", "PAID"] as const) expect(mayChange({ status, addedById: "u1" }, "u1")).toBe(false)
    })
})

describe("its status badge", () => {
    it("waiting, info, danger and good, as DESIGN.md gives them", () => {
        expect(statusTone("WAITING")).toBe("waiting")
        expect(statusTone("APPROVED")).toBe("progress")
        expect(statusTone("REJECTED")).toBe("problem")
        expect(statusTone("PAID")).toBe("good")
    })
})

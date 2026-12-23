import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import {
    EXPENSE_PURPOSE_MAX, EXPENSE_REASON_MAX, EXPENSE_RECEIPT_ACCEPT, amountOf, dateAllowed, detailsOf, expenseBody, latest, nameToSend, mayChange, purposeOf, reasonOf, receiptNeeded, receiptHint, statusTone,
    type ExpenseRow,
} from "./expenses"
import { moduleForApiPath } from "./features/routes"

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

describe("what Add cost offers and asks (Codex on PR 460)", () => {
    it("offers only receipt formats an upload takes", () => {
        const upload = readFileSync("app/api/upload/route.ts", "utf8")
        const allowed = upload.slice(upload.indexOf("allowedExtensions"), upload.indexOf("]", upload.indexOf("allowedExtensions")))
        for (const ext of EXPENSE_RECEIPT_ACCEPT.split(",")) expect(allowed, ext).toContain(`'${ext}'`)
    })

    it("asks addresses that are Costs', as the Costs page is, so a company without Costs reaches none", () => {
        for (const path of ["/api/expenses", "/api/expenses/x", "/api/expenses/x/decision"]) expect(moduleForApiPath(path), path).toBe("COSTS")
    })
})

describe("Review, after the list is drawn again (Codex on PR 460)", () => {
    const row = (over: Partial<ExpenseRow>): ExpenseRow => ({
        id: "x", userId: "e1", personName: "Ehab One", addedById: "e1", addedByName: "Ehab One", amount: "180.00", spentOn: "2026-11-26",
        purpose: "Taxi", nameEntryId: null, details: null, receiptUrl: null, status: "WAITING", createdAt: "2026-11-26T10:00:00.000Z", updatedAt: "2026-11-26T10:00:00.000Z",
        decidedAt: null, decidedByName: null, rejectionReason: null, mayChange: false, mayDelete: false, mayDecide: true, mayPay: false, payWay: null, fromCustody: null, paidAt: null, paidOn: null, paidByName: null, payslip: null, ...over,
    })

    it("shows the expense as it is now, changed meanwhile", () => {
        const opened = row({})
        const changed = row({ amount: "900.00", updatedAt: "2026-11-26T11:00:00.000Z" })
        expect(latest(opened, [row({ id: "y" }), changed])).toBe(changed)
    })

    it("keeps what it showed when it's no longer listed, withdrawn or off the page", () => {
        const opened = row({})
        expect(latest(opened, [row({ id: "y" })])).toBe(opened)
        expect(latest(null, [opened])).toBeNull()
    })
})

describe("an expense's details (the owner's choice on PR 460)", () => {
    it("are optional: none when nothing's written", () => {
        expect(detailsOf(undefined)).toBeNull()
        expect(detailsOf(null)).toBeNull()
        expect(detailsOf("   ")).toBeNull()
    })

    it("are trimmed, up to 200 characters, and text only", () => {
        expect(detailsOf("  to the bank ")).toBe("to the bank")
        expect(detailsOf("x".repeat(200))).toBe("x".repeat(200))
        expect(detailsOf("x".repeat(201))).toBeUndefined()
        expect(detailsOf(12)).toBeUndefined()
    })
})

describe("the cost name Add cost sends (the owner's choice on PR 460)", () => {
    const saved = [{ id: "ln-taxi", name: "Taxi" }, { id: "ln-paper", name: "Printer paper" }]
    const suggest = async (typed: string) => saved.filter(n => n.name.toLowerCase().includes(typed.toLowerCase()))
    const broken = async (): Promise<never> => { throw new Error("offline") }

    it("is the saved name, typed as it with the list's spelling, where the list is asked for", async () => {
        expect(await nameToSend({ text: " taxi ", entryId: null }, true, suggest)).toEqual({ name: { text: "Taxi", entryId: "ln-taxi" } })
        expect(await nameToSend({ text: "Taxi", entryId: "ln-taxi" }, true, suggest)).toEqual({ name: { text: "Taxi", entryId: "ln-taxi" } })
    })

    it("says why where it's not on the list, or there's none", async () => {
        expect(await nameToSend({ text: "Uber", entryId: null }, true, suggest)).toEqual({ problem: "not_listed", typed: "Uber" })
        expect(await nameToSend({ text: "  ", entryId: null }, true, suggest)).toEqual({ problem: "needed", typed: "" })
    })

    it("is sent as it is where the list isn't asked for, or doesn't answer, for the server to check", async () => {
        expect(await nameToSend({ text: "Uber", entryId: null }, false, suggest)).toEqual({ name: { text: "Uber", entryId: null } })
        expect(await nameToSend({ text: "Uber", entryId: null }, true, broken)).toEqual({ name: { text: "Uber", entryId: null } })
    })

    it("goes with the saved name's id and the details, and whose and as seen only when there are", () => {
        const base = { amount: "60", spentOn: "2026-11-29", name: { text: "Taxi", entryId: "ln-taxi" }, details: "to the bank", receiptUrl: null }
        expect(expenseBody(base)).toEqual({ amount: "60", spentOn: "2026-11-29", purpose: "Taxi", nameEntryId: "ln-taxi", details: "to the bank", receiptUrl: null })
        expect(expenseBody({ ...base, forUserId: "e1", seenAt: "2026-11-29T10:00:00.000Z" })).toMatchObject({ forUserId: "e1", seenAt: "2026-11-29T10:00:00.000Z" })
        expect(expenseBody({ ...base, forUserId: null, seenAt: null })).not.toHaveProperty("forUserId")
        expect(expenseBody({ ...base, forUserId: null, seenAt: null })).not.toHaveProperty("seenAt")
    })
})

describe("Add cost sends what it checked (PR 460)", () => {
    const dialog = readFileSync("components/expenses/ExpenseDialog.tsx", "utf8")
    it("checks the name with the company's switch, and sends the body built from it", () => {
        expect(dialog).toContain("await nameToSend(name, namesFromList, costNames.suggest)")
        expect(dialog).toMatch(/const body = expenseBody\(\{\s+amount, spentOn: date, name: checked\.name, details, receiptUrl/)
    })
})

describe("My costs' task-cost cards (PR 497)", () => {
    it("say paid back, as the Expenses cards do, and don't repeat the tab's name", async () => {
        const { en } = await import("./translations/en")
        const { ar } = await import("./translations/ar")
        expect(en.my_costs_task_outstanding).toBe("Still to be paid back")
        expect(en.expenses_total_paid_month).toContain("Paid back")
        expect(en.my_costs_task_recorded_month).toBe("Recorded this month")
        expect(ar.my_costs_task_outstanding).toContain("يُرد")
        expect(ar.my_costs_task_recorded_month).not.toContain("تكاليف المهام")
    })
})

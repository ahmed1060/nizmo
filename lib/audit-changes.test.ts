import { describe, it, expect } from "vitest"
import { changesOf } from "./audit-changes"
import { describeEntry } from "./audit-details"
import { en } from "./translations/en"
import { ar } from "./translations/ar"
import type { TranslationKey } from "./translations"

/** What an act changed, kept before and after it, and read back (LATER_CHANGES_PLAN.md §7.66, PR 4). */

const reader = (dict: Record<string, string>, locale: string) => ({ t: (k: TranslationKey) => dict[k] ?? "", locale })
const EN = reader(en as Record<string, string>, "en")
const AR = reader(ar as Record<string, string>, "ar")

describe("changesOf", () => {
    it("keeps only the fields that changed", () => {
        expect(changesOf({ amount: "180.00", purpose: "Taxi", details: null }, { amount: "95.00", purpose: "Taxi", details: null }))
            .toEqual({ before: { amount: "180.00" }, after: { amount: "95.00" } })
        expect(changesOf({ amount: "180.00" }, { amount: "180.00" })).toEqual({})
    })

    it("has a field on one side alone empty on the other, and none that's empty on both", () => {
        expect(changesOf({ details: undefined }, { details: "from the airport" })).toEqual({ before: { details: null }, after: { details: "from the airport" } })
        expect(changesOf({ details: undefined }, { details: null })).toEqual({})
    })

    it("keeps the whole of what's added or deleted, on its one side", () => {
        expect(changesOf(null, { amount: "95.00" })).toEqual({ after: { amount: "95.00" } })
        expect(changesOf({ amount: "95.00" }, null)).toEqual({ before: { amount: "95.00" } })
    })

    it("compares what's stored: a date by its moment, and lists by what's in them", () => {
        const at = "2026-12-23T00:00:00.000Z"
        expect(changesOf({ on: new Date(at), days: [1, 2] }, { on: new Date(at), days: [1, 2] })).toEqual({})
        expect(changesOf({ on: new Date(at) }, { on: null })).toEqual({ before: { on: at }, after: { on: null } })
    })

    it("hides a secret, as a request's body does", () => {
        expect(changesOf(null, { email: "a@b.test", password: "typed" })).toEqual({ after: { email: "a@b.test", password: "[REDACTED]" } })
    })
})

describe("describeEntry", () => {
    const pair = (label: string, before: string, after: string, arrow = " → ") => ({ label, value: before + arrow + after, change: { before, after } })

    it("reads each change as before and after, then the rest of what the entry kept", () => {
        const entry = { before: { amount: "180.00", details: null }, after: { amount: "95.00", details: "from the airport" }, details: { attachmentReplaced: true } }
        expect(describeEntry(entry, EN)).toEqual([
            pair("Amount", "180.00", "95.00"),
            pair("Details", en.audit_value_none, "from the airport"),
            { label: "Attachment replaced", value: "Yes" },
        ])
        expect(describeEntry(entry, AR)[0]).toEqual(pair(ar.audit_field_amount, "180.00", "95.00", " ← "))
    })

    it("reads something deleted or added by its own values", () => {
        expect(describeEntry({ before: { amount: "95.00" }, after: null, details: null }, EN)).toEqual([{ label: "Amount", value: "95.00" }])
        expect(describeEntry({ before: null, after: { amount: "95.00" }, details: null }, EN)).toEqual([{ label: "Amount", value: "95.00" }])
    })

    it("reads an entry from before the columns as it always did", () => {
        expect(describeEntry({ details: { status: { old: "ACTIVE", new: "SUSPENDED" } } }, EN)).toEqual([pair("Status", "Active", "Suspended")])
        expect(describeEntry({ details: null }, EN)).toEqual([])
    })
})

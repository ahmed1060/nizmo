import { describe, it, expect } from "vitest"
import { ar } from "./translations/ar"
import { en } from "./translations/en"
import { historySentences, namedIn, sayHistory, HISTORY_KEYS, type HistorySentence } from "./obligation-history"

/**
 * An obligation's history in words (LATER_CHANGES_PLAN.md §7.33, 33d-2;
 * DESIGN.md, An obligation's comments and history): each audit line said as
 * what happened to it, from what 33c-4 keeps; older lines read "Changed.";
 * the route's own copy of a revert, and a line with nothing, are left out.
 */

const kinds = (s: HistorySentence[] | null) => s?.map(x => x.kind) ?? null

describe("an obligation's audit line in sentences", () => {
    it("says its review was rolled back, and leaves a rating's rollback out, as it leaves the rating", () => {
        expect(kinds(historySentences("ROLL_BACK", { rolledBack: "UPDATE_OBLIGATION", reason: "Approved by mistake" }))).toEqual(["reviewRolledBack"])
        expect(historySentences("ROLL_BACK", { rolledBack: "RATE_OBLIGATION", reason: "Wrong points" })).toBeNull()
    })
    it("says opening it", () => {
        expect(kinds(historySentences("UPDATE_OBLIGATION", { status: { from: "PENDING", to: "IN_PROGRESS" }, onOpening: true }))).toEqual(["opened"])
    })

    it("says handing in, approving and rejecting", () => {
        expect(kinds(historySentences("UPDATE_OBLIGATION", { status: { from: "IN_PROGRESS", to: "PENDING_CONFIRMATION" } }))).toEqual(["handedIn"])
        for (const to of ["APPROVED", "COMPLETED", "AWAITING_RATING"])
            expect(kinds(historySentences("UPDATE_OBLIGATION", { status: { from: "PENDING_CONFIRMATION", to } }))).toEqual(["approved"])
        expect(historySentences("UPDATE_OBLIGATION", { status: { from: "PENDING_CONFIRMATION", to: "REJECTED" }, rejectionReason: "Wrong year" }))
            .toEqual([{ kind: "rejected" }, { kind: "reason", reason: "Wrong year" }])
    })

    it("says sending back with a reason, and moving otherwise", () => {
        expect(kinds(historySentences("UPDATE_OBLIGATION", { status: { from: "PENDING_CONFIRMATION", to: "IN_PROGRESS" }, rejectionReason: "Redo" }))).toEqual(["sentBack", "reason"])
        expect(historySentences("UPDATE_OBLIGATION", { status: { from: "PENDING_CONFIRMATION", to: "IN_PROGRESS" } })).toEqual([{ kind: "moved", from: "PENDING_CONFIRMATION", to: "IN_PROGRESS" }])
        expect(historySentences("UPDATE_OBLIGATION", { status: { from: "IN_PROGRESS", to: "COMPLETED" } })).toEqual([{ kind: "moved", from: "IN_PROGRESS", to: "COMPLETED" }])
    })

    it("says people and files added and taken off", () => {
        expect(historySentences("UPDATE_OBLIGATION", { assigneesAdded: ["u1"], assigneesRemoved: ["u2"], attachmentsAdded: ["a.pdf"], attachmentsRemoved: ["b.pdf"] })).toEqual([
            { kind: "peopleAdded", ids: ["u1"] }, { kind: "peopleRemoved", ids: ["u2"] },
            { kind: "filesAdded", names: ["a.pdf"] }, { kind: "filesRemoved", names: ["b.pdf"] },
        ])
    })

    it("says a Super Admin's revert, and leaves out the route's own copy", () => {
        expect(kinds(historySentences("REVERT_OBLIGATION", { oldStatus: "APPROVED", newStatus: "IN_PROGRESS", pointsDeducted: 0 }))).toEqual(["returned"])
        expect(historySentences("REVERT_OBLIGATION", {})).toBeNull()
        expect(historySentences("REVERT_OBLIGATION", null)).toBeNull()
    })

    it("reads an older line as Changed, and leaves out one with nothing", () => {
        expect(kinds(historySentences("UPDATE_OBLIGATION", { status: "APPROVED" }))).toEqual(["changed"])
        expect(kinds(historySentences("UPDATE_OBLIGATION", { newAttachments: [{ name: "x" }] }))).toEqual(["changed"])
        expect(historySentences("UPDATE_OBLIGATION", {})).toBeNull()
        expect(historySentences("UPDATE_OBLIGATION", null)).toBeNull()
        expect(historySentences("RATE_OBLIGATION", { status: { from: "A", to: "B" } })).toBeNull()
    })

    it("says a deadline extended, with the new date and why", () => {
        expect(historySentences("EXTEND_OBLIGATION", { days: 3, to: "2026-12-07T19:00:00.000Z", reason: "Bank" }))
            .toEqual([{ kind: "extended", to: "2026-12-07T19:00:00.000Z" }, { kind: "reason", reason: "Bank" }])
        expect(historySentences("EXTEND_OBLIGATION", { days: 3, to: "2026-12-07T19:00:00.000Z" })).toEqual([{ kind: "extended", to: "2026-12-07T19:00:00.000Z" }])
        expect(historySentences("EXTEND_OBLIGATION", {})).toBeNull()
    })

    it("lists the people a line names", () => {
        expect(namedIn({ assigneesAdded: ["u1", "u2"], assigneesRemoved: ["u3"] })).toEqual(["u1", "u2", "u3"])
        expect(namedIn({ status: "X" })).toEqual([])
        expect(namedIn(null)).toEqual([])
    })
})

describe("an obligation's history said in the page's language", () => {
    const words = (dict: Record<string, string>) => (key: string) => dict[key] ?? key
    const people = { u1: { en: "Ehab One", ar: "إيهاب واحد" }, u2: { en: "Eman One", ar: null } }

    it("names people in the page's language, and someone deleted as such", () => {
        expect(sayHistory({ kind: "peopleAdded", ids: ["u1", "u2"] }, words(en as any), "en", people)).toBe("Given to Ehab One, Eman One.")
        expect(sayHistory({ kind: "peopleAdded", ids: ["u1", "u2"] }, words(ar as any), "ar", people)).toBe("أُسند إلى إيهاب واحد، Eman One.")
        expect(sayHistory({ kind: "peopleRemoved", ids: ["gone"] }, words(en as any), "en", people)).toBe("Taken off: someone deleted.")
    })

    it("says statuses, reasons and files in words", () => {
        expect(sayHistory({ kind: "moved", from: "IN_PROGRESS", to: "COMPLETED" }, words(en as any), "en", {})).toBe(`Moved from ${en.status_in_progress} to ${en.status_completed}.`)
        expect(sayHistory({ kind: "moved", from: "IN_PROGRESS", to: "COMPLETED" }, words(ar as any), "ar", {})).toBe(`نُقل من ${ar.status_in_progress} إلى ${ar.status_completed}.`)
        expect(sayHistory({ kind: "reason", reason: "Wrong year" }, words(en as any), "en", {})).toBe("Reason: Wrong year")
        expect(sayHistory({ kind: "filesAdded", names: ["a.pdf", "b.pdf"] }, words(en as any), "en", {})).toBe("Files added: a.pdf, b.pdf.")
        expect(sayHistory({ kind: "changed" }, words(ar as any), "ar", {})).toBe("عُدّل.")
    })

    it("has every sentence in both languages, gender-neutral in Arabic", () => {
        for (const key of HISTORY_KEYS) {
            expect((en as any)[key], key).toBeTruthy()
            expect((ar as any)[key], key).toBeTruthy()
        }
        expect(ar.obligation_history_opened).toBe("فُتح، فصار قيد التنفيذ.")
        expect(ar.obligation_history_changed).toBe("عُدّل.")
        expect(en.obligation_history_created).toBe("Created.")
    })
})

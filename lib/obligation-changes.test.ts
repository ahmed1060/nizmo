import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { obligationChanges } from "./obligation-changes"
import { describeDetails } from "./audit-details"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * What an obligation's update changed, for its audit log
 * (LATER_CHANGES_PLAN.md §7.33, 33c-4): the status as saved, the people added
 * and taken off, the files added and taken off by name, and the rejection's
 * reason; nothing that didn't change.
 */

const file = (name: string) => ({ name, url: `https://files.example/${name}` })
const was = { status: "IN_PROGRESS", assigneeIds: ["e1", "e2"], attachments: [file("totals.pdf")] }

describe("an obligation's update, in its audit log", () => {
    it("keeps the status as saved, from and to", () => {
        expect(obligationChanges(was, { ...was, status: "PENDING_CONFIRMATION" })).toEqual({ status: { from: "IN_PROGRESS", to: "PENDING_CONFIRMATION" } })
    })

    it("keeps nothing that didn't change", () => {
        expect(obligationChanges(was, { ...was, attachments: [file("totals.pdf")] })).toEqual({})
    })

    it("keeps the people added and taken off", () => {
        expect(obligationChanges(was, { ...was, assigneeIds: ["e2", "e3"] })).toEqual({ assigneesAdded: ["e3"], assigneesRemoved: ["e1"] })
        expect(obligationChanges(was, { ...was, assigneeIds: ["e2", "e1"] })).toEqual({})
    })

    it("keeps the files added and taken off, by name", () => {
        expect(obligationChanges(was, { ...was, attachments: [file("receipt.jpg")] })).toEqual({ attachmentsAdded: ["receipt.jpg"], attachmentsRemoved: ["totals.pdf"] })
    })

    it("names a file with no name by its address, and reads one kept as an address", () => {
        const before = { ...was, attachments: ["https://files.example/old.pdf"] }
        expect(obligationChanges(before, { ...was, attachments: [{ url: "https://files.example/new.pdf" }] }))
            .toEqual({ attachmentsAdded: ["https://files.example/new.pdf"], attachmentsRemoved: ["https://files.example/old.pdf"] })
    })

    it("keeps the rejection's reason, with the status it was saved as", () => {
        expect(obligationChanges({ ...was, status: "PENDING_CONFIRMATION" }, was, "Redo the totals"))
            .toEqual({ status: { from: "PENDING_CONFIRMATION", to: "IN_PROGRESS" }, rejectionReason: "Redo the totals" })
    })
})

describe("opening one as its person (§7.33, 33c-4)", () => {
    it("goes through the service, which writes the audit log, not straight to the table", () => {
        const page = readFileSync("app/(dashboard)/dashboard/obligations/[id]/page.tsx", "utf8")
        expect(page).toContain("ObligationService.opened(obligation.id, session)")
        expect(page).not.toContain("prisma.obligation.update(")
    })
})

describe("the audit log's words for what changed", () => {
    it("are there in both languages", () => {
        for (const key of ["audit_field_assigneesAdded", "audit_field_assigneesRemoved", "audit_field_attachmentsAdded", "audit_field_attachmentsRemoved", "audit_field_onOpening", "audit_field_status", "audit_field_rejectionReason"] as const) {
            expect(en[key], key).toBeTruthy()
            expect(ar[key], key).toBeTruthy()
        }
    })
})

describe("Audit logs reads these lines in words (lib/audit-details.ts)", () => {
    const read = (locale: "en" | "ar", details: unknown) => {
        const words = (locale === "en" ? en : ar) as Record<string, string>
        return describeDetails(details, { t: (key: string) => words[key] ?? "", locale } as never)
            .map(l => `${l.label}: ${l.value}`)
    }

    it("opened, and rejected with a reason, in English", () => {
        expect(read("en", { status: { from: "PENDING", to: "IN_PROGRESS" }, onOpening: true })).toEqual(["Status: Pending → In progress", "On opening it: Yes"])
        expect(read("en", { status: { from: "PENDING_CONFIRMATION", to: "IN_PROGRESS" }, rejectionReason: "Redo the totals" })[1]).toBe("Reason for refusal: Redo the totals")
        expect(read("en", { attachmentsAdded: ["receipt.jpg"], attachmentsRemoved: ["totals.pdf"] })).toEqual(["Files added: receipt.jpg", "Files taken off: totals.pdf"])
    })

    it("and in Arabic", () => {
        expect(read("ar", { onOpening: true, assigneesAdded: ["e3"], assigneesRemoved: ["e1"] }).map(l => l.split(":")[0])).toEqual([ar.audit_field_onOpening, ar.audit_field_assigneesAdded, ar.audit_field_assigneesRemoved])
    })
})

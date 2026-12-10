import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { canEditObligationDetails, obligationDetailsEditable } from "./obligation-edit"
import { editObligationDetailsSchema } from "./validations/obligation.schema"
import { encodeGrants } from "./permissions/grants"

const obligation = { companyId: "c1", assignees: [{ id: "employee", teamLeaderId: "leader" }] }
const actor = (permission: string, scope: "TEAM" | "COMPANY" = "TEAM", companyId = "c1") => ({
    id: "leader", role: "TEAM_LEADER", companyId,
    grants: encodeGrants({ [permission]: scope }),
})

describe("editing an obligation's details", () => {
    it("requires its own grant and respects team and company scope", () => {
        expect(canEditObligationDetails(actor("obligations.edit"), obligation)).toBe(false)
        expect(canEditObligationDetails(actor("obligations.edit_details"), obligation)).toBe(true)
        const otherTeam = { ...obligation, assignees: [{ id: "other", teamLeaderId: null }] }
        expect(canEditObligationDetails(actor("obligations.edit_details"), otherTeam)).toBe(false)
        expect(canEditObligationDetails(actor("obligations.edit_details", "COMPANY"), otherTeam)).toBe(true)
        expect(canEditObligationDetails(actor("obligations.edit_details", "COMPANY", "c2"), obligation)).toBe(false)
    })

    it("allows open, handed in or sent back work, and refuses settled work", () => {
        for (const status of ["PENDING", "IN_PROGRESS", "PENDING_CONFIRMATION", "REJECTED"]) expect(obligationDetailsEditable(status)).toBe(true)
        for (const status of ["APPROVED", "AWAITING_RATING", "COMPLETED", "ARCHIVED"]) expect(obligationDetailsEditable(status)).toBe(false)
    })

    it("accepts only details and a version, keeping assignment and decisions separate", () => {
        const input = { title: "Monday stock", description: "Check the warehouse", recurrence: "YEARLY",
            difficulty: 4, deadline: "2027-01-10T09:00:00.000Z", updatedAt: "2026-12-06T16:00:00.000Z" }
        expect(editObligationDetailsSchema.safeParse(input).success).toBe(true)
        expect(editObligationDetailsSchema.safeParse({ ...input, status: "APPROVED" }).success).toBe(false)
        expect(editObligationDetailsSchema.safeParse({ ...input, assigneeIds: ["e1"] }).success).toBe(false)
        expect(editObligationDetailsSchema.safeParse({ ...input, updatedAt: undefined }).success).toBe(false)
    })

    it("says a decided one can't be edited, not that an edit wasn't saved, when nothing was sent (review on PR 490)", () => {
        const editPage = readFileSync("app/(dashboard)/dashboard/obligations/[id]/edit/page.tsx", "utf8")
        const page = readFileSync("app/(dashboard)/dashboard/obligations/[id]/page.tsx", "utf8")
        const view = readFileSync("app/(dashboard)/dashboard/obligations/[id]/client.tsx", "utf8")
        const form = readFileSync("components/obligations/ObligationForm.tsx", "utf8")
        // Opened by its link once decided: nothing was edited.
        expect(editPage).toContain("redirect(`/dashboard/obligations/${id}?edit=closed`)")
        expect(editPage).not.toContain("?edit=changed")
        // Decided while the form was open: the save was refused because it's closed.
        expect(form).toContain("data.code === 'OBLIGATION_DETAILS_LOCKED' ? 'closed' : 'changed'")
        // Each note says what happened.
        expect(page).toMatch(/editParam === "changed" \|\| editParam === "closed"/)
        expect(view).toContain("t(editNote === 'closed' ? 'obligation_edit_closed' : 'obligation_edit_changed')")
    })
})

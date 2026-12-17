import { describe, it, expect } from "vitest"
import { adminRefusal, assignmentRefusal } from "./role-errors"
import { teamRefusalResponse } from "./team-handoff-response"

/**
 * Refusing to hand a role out says what it is in a code too, as the
 * attendance APIs do, so the profile can say it in the person's language.
 * The words stay, for whatever reads them. A role request's own refusals
 * went with role requests (LATER_CHANGES_PLAN.md §7.59).
 */

describe("a role's refusals", () => {
    it("carry their code beside their words and status", async () => {
        for (const [code, status] of [
            ["OWN_ROLE", 403], ["FORBIDDEN_ROLE_ASSIGNMENT", 403], ["ROLE_NOT_IN_COMPANY", 400], ["ROLE_EXCEEDS_YOURS", 403],
            ["ACTING_END_IN_PAST", 400], ["ACTING_NEEDS_ROLE", 400],
        ] as const) {
            const res = assignmentRefusal(new Error(code))!
            expect(res.status, code).toBe(status)
            const body = await res.json()
            expect(body, code).toMatchObject({ success: false, code })
            expect(typeof body.error, code).toBe("string")
        }
        expect(assignmentRefusal(new Error("SOMETHING_ELSE"))).toBeNull()
        for (const [code, status] of [["LAST_ADMIN", 400], ["ADMIN_IS_SUPER_ADMINS", 403]] as const) {
            expect(adminRefusal(new Error(code))!.status, code).toBe(status)
        }
    })

    it("and so does a leader who still leads a team, with whom", async () => {
        const err: any = new Error("LEADER_HAS_REPORTS")
        err.reports = [{ id: "e-1", firstName: "Laila", lastName: "Fouad" }]
        const body = await teamRefusalResponse(err)!.json()
        expect(body).toMatchObject({ code: "LEADER_HAS_REPORTS", details: { reports: err.reports } })
    })
})

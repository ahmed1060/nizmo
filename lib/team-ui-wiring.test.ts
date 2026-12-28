import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { stripComments } from "./strip-comments"

/**
 * The two ways the assignment screen goes quietly wrong.
 *
 * Neither is visible on the page. One ships colleagues' rows to the browser
 * and draws nothing with them; the other makes the edit form look right and
 * save the wrong thing. Both survive a click-through, so they are asserted
 * here instead.
 */

const ROUTE = stripComments(readFileSync("app/api/users/route.ts", "utf8"))
const FORM = stripComments(readFileSync("components/EmployeeProfileForm.tsx", "utf8"))
// The building blocks' dialogs since a person's profile, part 5 (PR 195).
const HANDOFF = stripComments(readFileSync("components/profile/TeamHandOffDialog.tsx", "utf8"))
const END_CONTRACT = stripComments(readFileSync("components/profile/EndContractDialog.tsx", "utf8"))

/** The balanced block starting at `from`, so an assertion about one query
 *  cannot accidentally be satisfied by a different query in the same file —
 *  the mistake that once left a gate guard in this repo unable to fail. */
function blockAt(source: string, marker: string): string {
    const start = source.indexOf(marker)
    expect(start, `missing: ${marker}`).toBeGreaterThan(-1)
    let depth = 0
    for (let i = start; i < source.length; i++) {
        if (source[i] === "{") depth++
        else if (source[i] === "}") {
            depth--
            if (depth === 0) return source.slice(start, i + 1)
        }
    }
    throw new Error(`unbalanced block at ${marker}`)
}

describe("the list sends a name, not a colleague's record", () => {
    const list = blockAt(ROUTE, "const listSelect =")
    const page = blockAt(ROUTE, "const pageUsers =")

    it("uses the same select for every page query", () => {
        expect(page).toContain("prisma.user.findMany(")
        expect(page.match(/select: listSelect/g)?.length).toBe(page.match(/prisma\.user\.findMany\(/g)?.length)
    })

    it("selects the leader's fields rather than the relation", () => {
        // `teamLeader: true` would put a leader's entire User row — salary
        // included — into every line of a list that prints a name. That is the
        // same shape as the memberCosts leak: drawn by nothing, present in the
        // payload for anyone who opens the page source.
        expect(list).toMatch(/teamLeader:\s*\{\s*select:/)
        expect(list).not.toMatch(/teamLeader:\s*true/)
    })

    it("keeps the select narrow", () => {
        const leader = blockAt(list, "teamLeader:")
        for (const leaked of ["salary", "password", "email", "mfaSecret"]) {
            expect(leader, `the leader select must not carry ${leaked}`).not.toContain(leaked)
        }
    })
})

describe("the edit form loads what it is about to save", () => {
    it("the single-user fetch returns the current leader", () => {
        // Without this the select renders "no team leader" for everybody, and
        // saving an unrelated field silently unassigns them — a data loss with
        // no error and no visible cause.
        expect(blockAt(ROUTE, "const user = await prisma.user.findUnique(")).toContain("teamLeaderId: true")
    })

    it("the form reads it into state", () => {
        expect(FORM).toMatch(/setTeamLeaderId\(\s*employee\.teamLeaderId/)
    })

    it("sends null to unassign, never an empty string", () => {
        // absent means "leave it alone" and null means "unassign". An empty
        // string is neither: Zod would reject it, so the Admin resolving a
        // hand-off would get a validation error instead of an unassignment.
        expect(FORM).toMatch(/teamLeaderId\s*\|\|\s*null/)
    })
})

describe("only the people allowed to assign can", () => {
    it("the form offers the field only with employees.assign_team, and never for self", () => {
        const payload = FORM.slice(FORM.indexOf("method: 'PUT'"))
        const line = payload.slice(payload.indexOf("teamLeaderId:"), payload.indexOf("teamLeaderId:") + 260)
        // Asked in one place, for the form's field and its save alike (PR 193).
        expect(line).toContain("access.teamLeader ?")
        expect(FORM).toContain("const canAssignTeam = can('employees.assign_team')")
        // Never one's own, and leaders are not led, so it's not sent for any other role.
        expect(readFileSync("lib/profile-access.ts", "utf8")).toContain("teamLeader: can('employees.assign_team') && !own && person.role === 'EMPLOYEE',")
    })
})

describe("the hand-off modal asks a question rather than reporting an error", () => {
    it("reads the refused response before treating it as a failure", () => {
        // The server's refusal carries the people it is about. Falling through
        // to the generic error path would show an Admin a sentence instead of
        // the choice that resolves it.
        const block = FORM.slice(FORM.indexOf("if (!res.ok)"), FORM.indexOf("if (!res.ok)") + 700)
        expect(block).toMatch(/details\?\.reports|details\.reports/)
        expect(block).toContain("setHandoff(")
    })

    it("names the people instead of counting them", () => {
        // "7 people" is a number to accept; a list is a decision somebody can
        // actually make.
        expect(HANDOFF).toMatch(/peopleInOrder\(reports, locale\)\.map\(/)
    })

    it("sends null to unassign, never an empty string", () => {
        // Same three states as everywhere else: absent means nobody answered
        // and the change stays refused, null means unassign, an id means move.
        // An empty string is none of them and would fail validation.
        expect(HANDOFF).toMatch(/onConfirm\(handoffTo \|\| null\)/)
        expect(FORM).toMatch(/executeSubmit\(reassignTo\)/)
    })

    it("does not offer to hand the team to the person losing it", () => {
        expect(HANDOFF).toContain("handoffLeaders(leaders, leaderId)")
        expect(readFileSync("lib/end-contract.ts", "utf8")).toMatch(/leaders\.filter\(l => l\.id !== leaderId/)
        // And both callers say who that is.
        expect(FORM).toMatch(/<TeamHandOffDialog[\s\S]{0,80}leaderId=\{userId\}/)
        expect(END_CONTRACT).toMatch(/<TeamHandOffDialog[\s\S]{0,80}leaderId=\{userId\}/)
    })

    it("passes the answer through to the request", () => {
        expect(FORM).toMatch(/reassignReportsTo:\s*reassignTo/)
    })
})

describe("ending a leader's contract asks the same question", () => {
    // Ending a contract takes a leader away from their team as surely as a
    // demotion does, and used to skip the question: the team stayed pointing
    // at an archived account.
    it("reads the refusal as a question, not an error", () => {
        const send = END_CONTRACT.slice(END_CONTRACT.indexOf("const send = async"))
        const block = send.slice(send.indexOf("const reports = answer?.details?.reports"))
        expect(block).toMatch(/details\?\.reports/)
        expect(block).toContain("setHandoff(reports as Person[])")
        // Asked before anything is said to be wrong, or the Admin reads a
        // sentence instead of getting the choice.
        expect(block.indexOf("setHandoff(reports")).toBeLessThan(block.indexOf("setError("))
    })

    it("uses the one hand-off popup, and resubmits the answer", () => {
        expect(END_CONTRACT).toContain("<TeamHandOffDialog")
        expect(END_CONTRACT).toContain("onConfirm={reassignTo => send(reassignTo)}")
    })

    it("sends no answer on the first attempt, so the server can ask", () => {
        // Absent is a state of its own. Sending null up front would silently
        // unassign the team without anybody having been asked.
        expect(END_CONTRACT).toContain("...(reassignTo !== undefined && { reassignReportsTo: reassignTo })")
    })

    it("has one copy of the popup in the codebase", () => {
        expect(FORM).not.toContain("handoff_move_to")
        expect(END_CONTRACT).not.toContain("handoff_move_to")
        expect(HANDOFF).toContain("handoff_move_to")
    })
})

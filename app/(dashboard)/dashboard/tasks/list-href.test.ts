import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { tasksListHref } from "./list-href"

/**
 * The dashboard's task numbers link to the tasks they count. A Team Leader's
 * count their team's tasks, their own among them, and the Tasks page opened
 * a Team Leader on their own tasks alone.
 */

const dashboard = readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8")
const tasks = readFileSync("app/(dashboard)/dashboard/tasks/page.tsx", "utf8")

describe("a link to the tasks a dashboard number counts", () => {
    it("asks for the team's view for someone who sees a team's tasks", () => {
        expect(tasksListHref({ teamOnly: true, status: "IN_PROGRESS" })).toBe("/dashboard/tasks?view=team&status=IN_PROGRESS")
        expect(tasksListHref({ teamOnly: true })).toBe("/dashboard/tasks?view=team")
    })

    it("is the plain list for everyone else, whose list is what they're counted", () => {
        expect(tasksListHref({ teamOnly: false, status: "PENDING" })).toBe("/dashboard/tasks?status=PENDING")
        expect(tasksListHref({ teamOnly: false })).toBe("/dashboard/tasks")
    })

    it("asks for one's own tasks where the number counts only theirs, whatever else they may see (review on PR 458)", () => {
        expect(tasksListHref({ teamOnly: true, mine: true, status: "PENDING" })).toBe("/dashboard/tasks?view=my&status=PENDING")
        expect(tasksListHref({ teamOnly: false, mine: true })).toBe("/dashboard/tasks?view=my")
    })

    it("is every task link on the dashboard", () => {
        expect(dashboard).toContain("href: tasksListHref({ status, teamOnly, mine })")
        expect(dashboard).toContain("href: tasksListHref({ teamOnly: false, mine: true })")
        // What waits for a decision and what's overdue, counted for more than the dashboard.
        const decisions = readFileSync("lib/services/decisions.service.ts", "utf8")
        expect(decisions).toContain('href: tasksListHref({ status: "PENDING_CONFIRMATION", teamOnly })')
        expect(readFileSync("lib/services/overdue.service.ts", "utf8")).toContain('tasksListHref({ status: OVERDUE, teamOnly: scope === "TEAM", mine })')
        expect(decisions).not.toMatch(/href: ['"`]\/dashboard\/tasks[?'"`]/)
        expect(dashboard).not.toMatch(/href: ['`]\/dashboard\/tasks[?'`]/)
        expect(dashboard).toContain("{ teamOnly: teamStatus, mine: ownStatus }")
    })
})

describe("the Tasks page's team view", () => {
    it("is the tasks the dashboard counts for a team: the team's, the leader's own among them", () => {
        // The same rule as the dashboard's count.
        expect(dashboard).toContain("and(counted, assignedToTeamWhere(userId))")
        expect(tasks).toMatch(/\} else if \(view === 'team'\) \{[\s\S]*?and\(whereClause, assignedToTeamWhere\(userId\)\)/)
    })

    it("is only within a team scope: an employee's list stays their own", () => {
        const team = tasks.indexOf("} else if (scope === 'TEAM') {")
        const company = tasks.indexOf("} else if (scope === 'COMPANY') {")
        const at = tasks.indexOf("} else if (view === 'team') {")
        expect(at).toBeGreaterThan(team)
        expect(at).toBeLessThan(company)
    })

    it("narrows whoever sees the company's to the team's or their own, where a number on Home counted those (§7.74)", () => {
        const company = tasks.slice(tasks.indexOf("} else if (scope === 'COMPANY') {"), tasks.indexOf("// Super Admin can filter"))
        expect(company).toContain("if (searchParams.view === 'my') and(whereClause, { assignees: { some: { id: userId } } })")
        expect(company).toContain("else if (searchParams.view === 'team') and(whereClause, assignedToTeamWhere(userId))")
    })
})

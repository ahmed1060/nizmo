import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { PERMISSIONS, changesOnLockedRole, isHomeSection, isPersonal, type Permission } from "./catalogue"
import { grantFor } from "./can"
import { decodeGrants, encodeGrants, type Grants } from "./grants"
import { HOME_SECTIONS, NEW_ROLE_HOME, homeLimit, homeScope, seenAt, showsHome, widestOpen, withHomeOf, withLockedChanges } from "./home"
import { withReach } from "./matrix"

/**
 * What a role's Home shows (LATER_CHANGES_PLAN.md §7.74): each section a
 * permission with the scope it counts at, showing no more than the role's
 * other permissions let the person see.
 */

const holding = (grants: Grants) => ({ id: "u1", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants(grants) })
const SUPER = { id: "sa", role: "SUPER_ADMIN", companyId: null }

describe("the sections of Home", () => {
    it("are what the page asks for, each one", () => {
        const page = readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8")
        expect([...page.matchAll(/homeScope\(viewer, '([a-z_.]+)'\)/g)].map(m => m[1]).sort()).toEqual([...HOME_SECTIONS].sort())
    })

    it("open nothing: no route or service asks for one", () => {
        for (const file of ["lib/services/decisions.service.ts", "lib/services/overdue.service.ts", "lib/services/attendance-today.service.ts", "lib/services/my-week.service.ts"])
            expect(readFileSync(file, "utf8"), file).not.toMatch(/["']dashboard\./)
    })

    it("are for oneself alone where nobody else's could be shown, so the Super Admin has none of those", () => {
        for (const section of HOME_SECTIONS) {
            const own = PERMISSIONS[section].scopes.length === 1 && (PERMISSIONS[section].scopes as readonly string[])[0] === "OWN"
            expect(isPersonal(section), section).toBe(own)
            expect(homeScope(SUPER, section), section).toBe(own ? null : "COMPANY")
        }
    })
})

describe("someone as a section picked at a scope counts for", () => {
    const viewer = holding({ "tasks.view": "COMPANY", "obligations.view": "TEAM", "records.view": "COMPANY", "dayoff.request": "OWN" })

    it("is as they are at the company's, and as the Super Admin is always", () => {
        expect(seenAt(viewer, "COMPANY")).toBe(viewer)
        expect(seenAt(SUPER, "TEAM")).toBe(SUPER)
    })

    it("reaches their team alone at the team's, without what's only ever the company's", () => {
        const team = seenAt(viewer, "TEAM")
        expect(decodeGrants(team.grants)).toEqual({ "tasks.view": "TEAM", "obligations.view": "TEAM", "dayoff.request": "OWN" })
        expect(team.id).toBe("u1")
    })

    it("sees no one else's at their own, and never gains anything", () => {
        expect(decodeGrants(seenAt(viewer, "OWN").grants)).toEqual({ "dayoff.request": "OWN" })
        expect(grantFor(seenAt(holding({ "tasks.view": "TEAM" }), "COMPANY"), "tasks.view")).toBe("TEAM")
        expect(grantFor(seenAt(holding({}), "TEAM"), "tasks.view")).toBeNull()
    })
})

describe("the scopes a role's Home can be picked at", () => {
    it("are those its other permissions reach, and the rest name what they need", () => {
        expect(homeLimit({}, "dashboard.overdue")).toEqual({ closed: ["TEAM", "COMPANY"], needs: "tasks.view", held: false })
        expect(homeLimit({ "tasks.view": "TEAM" }, "dashboard.overdue")).toEqual({ closed: ["COMPANY"], needs: "tasks.view", held: true })
        // Overdue work is obligations too, so either reach opens it.
        expect(homeLimit({ "obligations.view": "COMPANY" }, "dashboard.overdue")).toBeNull()
        expect(homeLimit({}, "dashboard.records")).toEqual({ closed: ["COMPANY"], needs: "records.view", held: false })
        expect(homeLimit({ "salary.view": "COMPANY" }, "dashboard.pay")).toBeNull()
        // One's own, and what someone decides by each kind's own permission, are always open.
        for (const section of ["dashboard.punch", "dashboard.decisions"] as const) expect(homeLimit({}, section)).toBeNull()
    })

    it("have the company's top performers open to all, as a company may show them to everyone", () => {
        expect(homeLimit({}, "dashboard.top_performers")).toEqual({ closed: ["TEAM"], needs: "employees.view_appraisal", held: false })
        expect(widestOpen({}, "dashboard.top_performers")).toBe("COMPANY")
    })

    it("give the widest open one when a section is ticked, or none", () => {
        expect(widestOpen({}, "dashboard.pay")).toBe("OWN")
        expect(widestOpen({ "tasks.view": "TEAM" }, "dashboard.task_status")).toBe("TEAM")
        expect(widestOpen({}, "dashboard.attendance")).toBeNull()
    })

    it("open with one tick of what they need, at the scope picked or the narrowest that opens one", () => {
        expect(withReach({ "dashboard.task_status": "OWN" }, "dashboard.task_status")).toEqual({ "dashboard.task_status": "OWN", "tasks.view": "TEAM" })
        expect(withReach({ "dashboard.task_status": "COMPANY" }, "dashboard.task_status")).toEqual({ "dashboard.task_status": "COMPANY", "tasks.view": "COMPANY" })
        expect(withReach({}, "dashboard.records")["records.view"]).toBe("COMPANY")
        const open: Grants = { "tasks.view": "COMPANY" }
        expect(withReach(open, "dashboard.task_status")).toBe(open)
    })
})

describe("a role's Home, apart from the rest it holds", () => {
    it("starts a new role with what's about oneself", () => {
        expect(Object.values(NEW_ROLE_HOME).every(scope => scope === "OWN")).toBe(true)
        expect(Object.keys(NEW_ROLE_HOME).every(isHomeSection)).toBe(true)
        expect(showsHome(NEW_ROLE_HOME)).toBe(true)
        expect(showsHome({ "tasks.view": "COMPANY" })).toBe(false)
    })

    it("changes on its own, leaving every other permission", () => {
        expect(withHomeOf({ "tasks.view": "COMPANY", "dashboard.pay": "COMPANY" }, { "dashboard.punch": "OWN", "tasks.delete": "COMPANY" }))
            .toEqual({ "tasks.view": "COMPANY", "dashboard.punch": "OWN" })
    })

    it("changes on the locked Admin role with the audit log beside it, and nothing else does", () => {
        const held: Grants = { "tasks.view": "COMPANY", "dashboard.pay": "COMPANY" }
        expect(withLockedChanges(held, { "dashboard.punch": "OWN", "audit.view": "COMPANY", "tasks.delete": "COMPANY" }))
            .toEqual({ "tasks.view": "COMPANY", "dashboard.punch": "OWN", "audit.view": "COMPANY" })
        // Taken off again, as it was given.
        expect(withLockedChanges({ ...held, "audit.view": "COMPANY" }, held)).toEqual(held)
        expect((Object.keys(PERMISSIONS) as Permission[]).filter(p => changesOnLockedRole(p) && !isHomeSection(p))).toEqual(["audit.view"])
    })
})

import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { decidedByName, decidedBySaved } from "./decided-by"
import { sessionNames } from "./names"

/**
 * Who decided a task or an obligation is saved as their role's code and
 * their name, "ADMIN Hana Saad". It's said as their name: "By Hana Saad".
 */
describe("who decided it", () => {
    it("is their name, without the role's code saved before it", () => {
        expect(decidedByName("ADMIN Hana Saad", "en")).toBe("Hana Saad")
        expect(decidedByName("SUPER_ADMIN Omar Ali", "en")).toBe("Omar Ali")
        expect(decidedByName("TEAM_LEADER Rania Fahmy", "en")).toBe("Rania Fahmy")
        expect(decidedByName("EMPLOYEE Sami Nabil", "en")).toBe("Sami Nabil")
    })

    it("is left as it is when there's no code before it", () => {
        expect(decidedByName("Hana Said", "en")).toBe("Hana Said")
        expect(decidedByName("Adminah Farouk", "en")).toBe("Adminah Farouk")
    })

    it("is saved in both languages and said in the page's (step 8r)", () => {
        const user = { role: "ADMIN", ...sessionNames({ firstName: "Hana", lastName: "Saad", firstNameAr: "هنا", lastNameAr: "سعد" }) }
        const saved = decidedBySaved(user)
        expect(saved).toBe("ADMIN Hana Saad\nهنا سعد")
        expect(decidedByName(saved, "en")).toBe("Hana Saad")
        expect(decidedByName(saved, "ar")).toBe("هنا سعد")
    })

    it("is one name where there's one, as it was saved before", () => {
        expect(decidedBySaved({ role: "ADMIN", ...sessionNames({ firstName: "Hana", lastName: "Saad" }) })).toBe("ADMIN Hana Saad")
        expect(decidedBySaved({ role: "SUPER_ADMIN", name: "Omar Ali", firstName: "Omar", lastName: "Ali" })).toBe("SUPER_ADMIN Omar Ali")
        expect(decidedBySaved({ role: "TEAM_LEADER", name: "TEAM_LEADER t1" })).toBe("TEAM_LEADER TEAM_LEADER t1")
        expect(decidedBySaved({ role: "ADMIN", name: null })).toBe("ADMIN")
        expect(decidedBySaved({ role: "ADMIN", ...sessionNames({ firstName: "هنا", lastName: "سعد", firstNameAr: "هنا", lastNameAr: "سعد" }) })).toBe("ADMIN هنا سعد")
        expect(decidedByName("ADMIN Hana Saad", "ar")).toBe("Hana Saad")
    })

    it("keeps each name on its one line", () => {
        const saved = decidedBySaved({ role: "ADMIN", ...sessionNames({ firstName: "Hana\n", lastName: "Saad", firstNameAr: "هنا\n", lastNameAr: "سعد" }) })
        expect(saved.split("\n")).toHaveLength(2)
        expect(decidedByName(saved, "ar")).toBe("هنا سعد")
    })

    it("is saved that way wherever a status is decided, and nowhere by hand but for the Super Admin's undo, who has one name", () => {
        for (const f of ["task", "obligation", "rating", "task-part"]) {
            const written = readFileSync(`lib/services/${f}.service.ts`, "utf8").match(/lastStatusUpdateBy: .*/g) ?? []
            expect(written.length, f).toBeGreaterThan(0)
            for (const line of written) expect(line, f).toContain("lastStatusUpdateBy: decidedBySaved(")
        }
    })

    it("is said that way on the Tasks list, a task's page, the Obligations list and an obligation's page", () => {
        for (const f of ["app/(dashboard)/dashboard/tasks/TasksClient.tsx", "app/(dashboard)/dashboard/tasks/[id]/client.tsx", "app/(dashboard)/dashboard/obligations/ObligationsClient.tsx", "app/(dashboard)/dashboard/obligations/[id]/client.tsx"]) {
            expect(readFileSync(f, "utf8"), f).toMatch(/t\('list_status_by'\)\.replace\('\{name\}', decidedByName\([\w.]+, locale\)/)
        }
    })
})

import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { matches, sheetRows, type Person } from "@/lib/usernames-list"

/** The staff screens that still named people and clients in English on an Arabic page (LATER_CHANGES_PLAN.md §3.1, step 8t). */

const read = (path: string) => readFileSync(path, "utf8")
const HANA: Person = { id: "u1", firstName: "Hana", lastName: "Saad", firstNameAr: "هناء", lastNameAr: "سعد", role: "EMPLOYEE", username: "hana.s" }
const OMAR: Person = { id: "u2", firstName: "Omar", lastName: "Adel", role: "ADMIN", username: null }

describe("Usernames", () => {
    it("finds someone by their name in either language, whole or in part", () => {
        for (const query of ["hana", "Hana Saad", "هناء", "هناء سعد", "HANA.S"]) expect(matches(HANA, query), query).toBe(true)
        expect(matches(HANA, "عمر")).toBe(false)
        expect(matches(OMAR, "omar adel")).toBe(true)
    })

    it("names each in the page's language in the file, as its headings are", () => {
        const word = (role: string) => role
        expect(sheetRows([HANA, OMAR], word, "ar").map(r => r.name)).toEqual(["هناء سعد", "Omar Adel"])
        expect(sheetRows([HANA, OMAR], word, "en").map(r => r.name)).toEqual(["Hana Saad", "Omar Adel"])
    })
})

describe("the screens that name people", () => {
    const PAGES = "app/(dashboard)/dashboard"
    it("name them by personName, never by their English columns put together", () => {
        for (const file of [
            `${PAGES}/employees/new/page.tsx`, `${PAGES}/employees/[id]/AddAdjustment.tsx`, `${PAGES}/employees/[id]/history/page.tsx`, `${PAGES}/usernames/page.tsx`,
            `${PAGES}/who-can/page.tsx`, `${PAGES}/audit-logs/page.tsx`, `${PAGES}/all-users/page.tsx`, "components/EmployeeProfileForm.tsx", "components/profile/TeamHandOffDialog.tsx",
        ]) {
            expect(read(file), file).toContain("personName(")
            expect(read(file), file).not.toMatch(/\.firstName\} \$\{[^}]*lastName/)
        }
    })

    it("are given both languages by what answers them", () => {
        const both = /firstNameAr: true, lastNameAr: true/
        for (const file of ["access-report", "team-handoff", "attendance-flag"]) expect(read(`lib/services/${file}.service.ts`), file).toMatch(both)
        expect(read("app/api/users/route.ts").match(/teamLeader: \{ select: \{ id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true \} \}/g)).toHaveLength(2)
        expect(read("lib/services/location.service.ts")).toContain("client: { select: { id: true, name: true, nameAr: true } },")
    })

    it("a location's client is found and shown in either language", () => {
        expect(read("lib/services/location.service.ts")).toContain('{ nameAr: { contains: search, mode: "insensitive" } }')
        expect(read("components/locations/LocationsList.tsx")).not.toContain("{l.client.name}")
    })
})

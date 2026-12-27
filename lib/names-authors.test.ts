import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { arabicOfNames } from "@/lib/names/arabic"
import { logAuthor } from "@/lib/task-authors"

/** Who wrote, paid or passed something on, in the page's language (LATER_CHANGES_PLAN.md §3.1, step 8s). */

const read = (path: string) => readFileSync(path, "utf8")

describe("who wrote a line of a task's log", () => {
    const arabic = { u1: "هناء سعد" }

    it("is named in Arabic by their id on an Arabic page, and as they were then on an English one", () => {
        expect(logAuthor({ author: "Hana Saad", authorId: "u1" }, arabic, "ar")).toBe("هناء سعد")
        expect(logAuthor({ author: "Hana Saad", authorId: "u1" }, arabic, "en")).toBe("Hana Saad")
    })

    it("is as they were then where there's no Arabic name or no id beside it", () => {
        expect(logAuthor({ author: "Omar Adel", authorId: "u2" }, arabic, "ar")).toBe("Omar Adel")
        expect(logAuthor({ author: "Omar Adel" }, arabic, "ar")).toBe("Omar Adel")
        expect(logAuthor({}, arabic, "ar")).toBe("")
    })

    it("is said without the role's code an edit keeps before their name", () => {
        expect(logAuthor({ author: "ADMIN Hana Saad" }, arabic, "ar")).toBe("Hana Saad")
        expect(logAuthor({ author: "ADMIN Hana Saad", authorId: "u1" }, arabic, "ar")).toBe("هناء سعد")
    })

    it("is kept with an edit's id from now on", () => {
        expect(read("lib/services/task.service.ts")).toMatch(/type: "TASK_EDITED",\n\s+author: [^\n]+\n\s+authorId: session\.user\.id,/)
    })
})

describe("the Arabic name of someone kept by name alone", () => {
    type Person = { firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null }
    const HANA: Person = { firstName: "Hana", lastName: "Saad", firstNameAr: "هناء", lastNameAr: "سعد" }
    const asked: unknown[] = []
    const db = (people: Person[]) => ({ user: { findMany: async (query: { where: { firstName: { in: string[] } } }) => {
        asked.push(query.where)
        return people.filter(p => query.where.firstName.in.includes(p.firstName))
    } } }) as never

    it("is found by their whole name, wherever it's split, in their own company", async () => {
        const mai: Person = { firstName: "Mai Ali", lastName: "Omar", firstNameAr: "مي علي", lastNameAr: "عمر" }
        const found = await arabicOfNames(db([HANA, mai]), "c1", ["Hana Saad", "Mai Ali Omar", null])
        expect(Object.fromEntries(found)).toEqual({ "Hana Saad": "هناء سعد", "Mai Ali Omar": "مي علي عمر" })
        expect(asked.at(-1)).toMatchObject({ companyId: "c1" })
    })

    it("is none where two people of that name are named differently in Arabic", async () => {
        expect((await arabicOfNames(db([HANA, { ...HANA, firstNameAr: "هنا" }]), "c1", ["Hana Saad"])).size).toBe(0)
        expect((await arabicOfNames(db([HANA, { ...HANA, firstNameAr: null, lastNameAr: null }]), "c1", ["Hana Saad"])).size).toBe(0)
        expect((await arabicOfNames(db([HANA, HANA]), "c1", ["Hana Saad"])).get("Hana Saad")).toBe("هناء سعد")
    })

    it("asks nothing with no name or no company to look in", async () => {
        const before = asked.length
        expect((await arabicOfNames(db([HANA]), "c1", [null, "", undefined])).size).toBe(0)
        expect((await arabicOfNames(db([HANA]), null, ["Hana Saad"])).size).toBe(0)
        expect(asked).toHaveLength(before)
    })
})

describe("who changed a client message, and whom custody passed to", () => {
    it("are read in the page's language", () => {
        for (const file of ["CompanyMessagePage", "CompanyMessagesCard"]) {
            expect(read(`components/client-messages/${file}.tsx`), file).toContain("nameIn(locale, { en: message.changedBy ?? '', ar: message.changedByAr })")
        }
        const history = read("components/cash-advances/CashAdvanceHistory.tsx")
        expect(history).toContain("nameIn(locale, { en: e.counterpartName ?? '', ar: e.counterpartNameAr })")
        expect(history).toContain("nameIn(locale, { en: e.fundingSource, ar: e.fundingSourceAr })")
    })
})

import { describe, it, expect } from "vitest"
import { clientParam, companyParam, firstNameParam, nameParam, personParam, sessionParam } from "@/lib/notice-names"
import { renderNotice, type NoticeText } from "@/lib/notice"
import { noticeRow } from "@/lib/notice-row"
import { planTeamNotifications } from "@/lib/team-notifications"
import { sessionNames } from "@/lib/names"
import { LIFECYCLE_NOTICES, lifecycleOperatorNotice } from "@/lib/billing/lifecycle"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"

/** Names inside notifications, in the reader's language (LATER_CHANGES_PLAN.md §3.1, step 8p). */

const PERSON = { firstName: "Test", lastName: "Person", firstNameAr: "شخص", lastNameAr: "تجريبي" }
const read = (text: NoticeText, words: Record<string, string>) => renderNotice(text, key => words[key], iso => iso)

describe("a name inside a notification", () => {
    it("reads in the language of whoever opens the bell, as the sentence does", () => {
        const text: NoticeText = { key: "notice_expense_sent", params: { name: personParam(PERSON) } }
        expect(read(text, en)).toBe(en.notice_expense_sent.replace("{name}", "Test Person"))
        expect(read(text, ar)).toBe(ar.notice_expense_sent.replace("{name}", "شخص تجريبي"))
    })

    it("is stored with its English beside it, for whatever reads the text itself", () => {
        const row = noticeRow({ key: "notice_expense_sent", params: { name: firstNameParam(PERSON) } })
        expect(row.message).toBe(en.notice_expense_sent.replace("{name}", "Test"))
        expect(row.messageParams).toEqual({ name: { key: "notice_name", params: { en: "Test", ar: "شخص" } } })
    })

    it("is the one name there is where it has only one, kept as text as before", () => {
        expect(personParam({ firstName: "Test", lastName: "Person" })).toBe("Test Person")
        expect(nameParam({ en: "", ar: "شخص" })).toBe("شخص")
        expect(firstNameParam({ firstName: "Test", firstNameAr: " " })).toBe("Test")
        expect(personParam(null)).toBe("")
        expect(firstNameParam(undefined)).toBe("")
    })

    it("shows each part in the language it has", () => {
        expect(personParam({ firstName: "Test", lastName: "Person", firstNameAr: "شخص" })).toEqual({ key: "notice_name", params: { en: "Test Person", ar: "شخص Person" } })
    })

    it("holding braces is shown as written, not filled in", () => {
        const text: NoticeText = { key: "notice_expense_sent", params: { name: nameParam({ en: "{ar}", ar: "شخص" }) } }
        expect(read(text, en)).toBe(en.notice_expense_sent.replace("{name}", "{ar}"))
    })

    it("comes from the session for whoever did it, or its whole name where that's all it has", () => {
        expect(sessionParam(sessionNames(PERSON))).toEqual(personParam(PERSON))
        expect(sessionParam({ name: "Test Person" })).toBe("Test Person")
        expect(sessionParam({ name: null })).toBe("")
    })

    it("names a leader and one person who joined in both languages, and still counts more", () => {
        const names = new Map([["lead", personParam(PERSON)], ["one", personParam({ ...PERSON, firstName: "Other", firstNameAr: "آخر" })], ["two", "Third"]])
        const [mine, leaders] = planTeamNotifications([{ userId: "one", from: null, to: "lead" }], names)
        expect(read(mine.text, ar)).toContain("شخص تجريبي")
        expect(mine.message).toContain("Test Person")
        expect(read(leaders.text, ar)).toContain("آخر تجريبي")
        const many = planTeamNotifications([{ userId: "one", from: null, to: "lead" }, { userId: "two", from: null, to: "lead" }], names)
        expect(many.at(-1)!.text.params!.who).toEqual({ key: "notice_people", params: { count: 2 } })
    })
})

describe("a client or a company in a notification (step 8q)", () => {
    const CLIENT = { name: "Test Client", nameAr: "عميل تجريبي" }

    it("reads in the reader's language too", () => {
        const text: NoticeText = { key: "notice_client_fee_stopped", params: { purpose: "Audit", client: clientParam(CLIENT) } }
        expect(read(text, en)).toBe('The recurring fee "Audit" stopped because Test Client was archived.')
        expect(read(text, ar)).toContain("عميل تجريبي")
        expect(read(text, ar)).not.toContain("Test Client")
        expect(clientParam({ name: "Test Client", nameAr: null })).toBe("Test Client")
    })

    it("around another notice, says which company it's of", () => {
        const inside: NoticeText = { key: "notice_expense_sent", params: { name: personParam(PERSON) } }
        const text: NoticeText = { key: "notice_att_in_company", params: { company: companyParam(CLIENT), notice: inside } }
        expect(read(text, ar)).toBe(`«عميل تجريبي»: ${ar.notice_expense_sent.replace("{name}", "شخص تجريبي")}`)
    })

    it("in each notice of a company's subscription to the Super Admin", () => {
        for (const notice of LIFECYCLE_NOTICES) {
            const text = lifecycleOperatorNotice(notice, CLIENT)
            expect(read(text, ar), notice).toContain("عميل تجريبي")
            expect(read(text, en), notice).toContain("Test Client")
        }
    })
})

import { describe, expect, it } from "vitest"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"
import type { TranslationKey } from "@/lib/translations"
import { DEVICE_KINDS, DEVICE_NOTICE_KEYS, DEVICE_RULES, deviceRule, deviceText } from "@/lib/device-notice"

const EN = en as Record<string, string>
const AR = ar as Record<string, string>
const tEn = (key: TranslationKey) => EN[key]
const tAr = (key: TranslationKey) => AR[key]

describe("which notices reach a device", () => {
    it("is decided for every notice there is, and for nothing that isn't one", () => {
        const keys = Object.keys(EN).filter(key => key.startsWith("notice_")).sort()
        expect(Object.keys(DEVICE_RULES).sort()).toEqual(keys)
    })

    it("sends what asks something of them, or answers what they asked for", () => {
        expect(deviceRule("notice_obligation_given")).toEqual({ kind: "ASSIGNED_WORK", text: "push_obligation_new" })
        expect(deviceRule("notice_expense_sent")?.kind).toBe("DECISIONS")
        expect(deviceRule("notice_dayoff_approved")?.kind).toBe("RESULTS")
        expect(deviceRule("notice_att_day_incomplete")?.kind).toBe("ATTENDANCE")
        expect(deviceRule("notice_att_terminal_silent")?.kind).toBe("SYSTEM")
        expect(deviceRule("notice_tax_password_refused")?.kind).toBe("ASSIGNED_WORK")
        expect(deviceRule("notice_client_statement_approved")?.kind).toBe("CLIENT")
    })

    it("leaves news, ratings and pay in the bell, with parts of a sentence and older notices", () => {
        for (const key of ["notice_task_updated", "notice_obligation_approved", "notice_task_rated_titled", "notice_bonus_added", "notice_task_penalty", "notice_reason_suffix", "toString"]) {
            expect(deviceRule(key), key).toBeNull()
        }
        expect(deviceRule(null)).toBeNull()
        expect(DEVICE_NOTICE_KEYS).not.toContain("notice_task_updated")
        expect(DEVICE_NOTICE_KEYS).toContain("notice_task_assigned")
    })

    it("holds back only what is of use later: a check-in reminder and an account's security aren't held", () => {
        expect(DEVICE_NOTICE_KEYS.filter(key => deviceRule(key)?.atOnce).sort()).toEqual([
            "notice_att_checkin_reminder", "notice_portal_security_disabled", "notice_portal_security_enabled",
            "notice_portal_security_new_browser", "notice_portal_security_password", "notice_portal_security_reset",
        ])
    })
})

describe("what a lock screen says", () => {
    const pushKeys = Object.keys(EN).filter(key => key.startsWith("push_"))

    it("names nobody, no work and no amount: nothing in it is filled in but how many there are", () => {
        for (const key of pushKeys) {
            for (const text of [EN[key], AR[key]]) {
                expect(text, key).toBeTruthy()
                expect(text.match(/\{\w+\}/g) ?? [], key).toEqual(text.includes("{n}") ? ["{n}"] : [])
                if (text.includes("{n}")) expect(key).toMatch(/^push_(many_|report_(waiting|late)$)/)
            }
        }
    })

    // A payslip is named, as the owner approved it (§7.85): that there is one, never what's in it.
    it("doesn't speak of an absence, an advance or pay, but for there being a payslip", () => {
        for (const key of pushKeys.filter(key => !/^push_(payslip|many_payroll)_/.test(key))) {
            expect(EN[key], key).not.toMatch(/absen|advance|salary|bonus|deduction/i)
            expect(AR[key], key).not.toMatch(/غياب|سلفة|راتب|مكافأة|خصم/)
        }
        expect(deviceText(["notice_att_day_absent"], tAr, "ar")).toBe("يوجد تحديث في سجل حضورك.")
        expect(deviceText(["notice_salary_advance_approved"], tAr, "ar")).toBe("صدر قرار بشأن أحد طلباتك.")
    })

    it("has a text for each it can be asked for", () => {
        for (const key of DEVICE_NOTICE_KEYS) {
            for (const n of [1, 2, 3, 11, 100]) {
                const keys = Array<string>(n).fill(key)
                expect(deviceText(keys, tEn, "en"), `${key} ${n}`).toMatch(/\.$/)
                expect(deviceText(keys, tAr, "ar"), `${key} ${n}`).toMatch(/\.$/)
            }
        }
    })

    it("says how many went together, in the language's own digits and forms", () => {
        const three = ["notice_obligation_given", "notice_obligation_recurred", "notice_obligation_given"]
        expect(deviceText(three, tEn, "en")).toBe("You have 3 new obligations.")
        expect(deviceText(three, tAr, "ar")).toBe("أُسندت إليك ٣ التزامات جديدة.")
        expect(deviceText(three.slice(0, 2), tAr, "ar")).toBe("أُسند إليك التزامان جديدان.")
        expect(deviceText(["notice_obligation_given", "notice_task_assigned"], tEn, "en")).toBe("There are 2 updates on your work.")
        expect(deviceText(["notice_expense_sent", "notice_dayoff_requested", "notice_task_submitted"], tAr, "ar")).toBe("٣ بنود جديدة بانتظار قرارك.")
        expect(deviceText(Array<string>(11).fill("notice_expense_sent"), tAr, "ar")).toBe("١١ بندًا جديدًا بانتظار قرارك.")
    })

    it("says a company report's two numbers, and nothing else its notice might hold", () => {
        const params = { waiting: { key: "notice_report_waiting", params: { n: 22 } }, late: { key: "notice_report_late", params: { n: 9 } }, name: "Hope Co" }
        expect(deviceText(["notice_report_week"], tEn, "en", params)).toBe("The week's report is ready. Waiting for your decision: 22. Overdue: 9.")
        expect(deviceText(["notice_report_both"], tAr, "ar", { ...params, late: "" })).toBe("تقريرا الأسبوع والشهر جاهزان. بحاجة لقرارك: ٢٢.")
        for (const odd of [undefined, null, {}, { waiting: "Hope Co", late: { params: { n: "9" } } }]) {
            expect(deviceText(["notice_report_month"], tEn, "en", odd)).toBe("The month's report is ready.")
        }
        // Another notice's numbers stay in the bell.
        expect(deviceText(["notice_expense_sent"], tEn, "en", params)).not.toMatch(/22|Hope/)
    })

    it("says a run brought something, or a claim it couldn't read, and names neither the client nor the claim", () => {
        for (const key of ["notice_tax_from_run", "notice_tax_from_run_claim"]) {
            expect(deviceText([key], tEn, "en", { client: "Delta", what: "2 new letters" }), key).toBe("There's something new from the Tax Authority for a client.")
        }
        expect(deviceText(["notice_tax_claim_unread"], tEn, "en", { client: "Delta" })).toBe("One of a client's tax claims couldn't be read.")
    })

    it("tells a client there's something from the Tax Authority, and nothing of what it is", () => {
        for (const key of ["notice_portal_tax_LETTERS", "notice_portal_tax_ALERTS", "notice_portal_tax_BELL", "notice_portal_tax_more"]) {
            expect(deviceText([key], tEn, "en", { title: "Audit of 2025", what: "2 new letters" }), key).toBe("There's something new from the Tax Authority in the portal.")
        }
    })

    it("tells a client their tax position was updated, and no figure of it", () => {
        expect(deviceText(["notice_portal_tax_position"], tEn, "en", { sharedEventId: "tax-position:k1:2026-12-31" })).toBe("The tax position was updated.")
        expect(deviceText(["notice_portal_tax_position"], tAr, "ar")).toBe("تم تحديث الموقف الضريبي.")
        expect(deviceRule("notice_portal_tax_position")?.kind).toBe("CLIENT")
    })

    it("tells a tax server gone silent from a fingerprint terminal, to the company's own and to a Super Admin", () => {
        for (const key of ["notice_tax_server_silent", "notice_tax_server_in_company"]) {
            expect(deviceText([key], tEn, "en"), key).toBe("Nothing is arriving from the office's tax server.")
        }
        expect(deviceText(["notice_tax_password_in_company"], tEn, "en")).toBe("The tax portal refused a client's password.")
        expect(deviceText(["notice_att_in_company"], tEn, "en")).toBe("Attendance scans from a terminal aren't arriving.")
    })

    it("tells a Super Admin refused check-ins have risen, and names neither the company nor how many", () => {
        expect(deviceText(["notice_att_refusals_rose"], tEn, "en", { company: "Delta", count: 24, usual: 2 })).toBe("Refused check-ins have suddenly risen at a company.")
    })

    it("says nothing for what a device doesn't get", () => {
        expect(deviceText(["notice_task_updated"], tEn, "en")).toBe("")
    })

    it("has kinds a person can turn off, and none of a client's among them", () => {
        const kinds = new Set(DEVICE_NOTICE_KEYS.map(key => deviceRule(key)!.kind))
        expect([...kinds].sort()).toEqual([...DEVICE_KINDS, "CLIENT"].sort())
    })
})

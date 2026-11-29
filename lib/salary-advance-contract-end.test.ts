import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { stripComments } from "./strip-comments"
import {
    END_WAYS, endCheck, leftOf, advanceTakes, isOwed, shownSettleBy, dueInstallment, monthlyTake, balanceOf,
} from "./salary-advance-repay"
import { endContractRefusal } from "./end-contract"
import { toMinor } from "./payroll"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * A salary advance at a contract's end (LATER_CHANGES_PLAN.md §7.5, step 5b;
 * DESIGN.md §5.5, A salary advance at a contract's end): what's left, what a
 * final settlement takes of each, when one is owed, the card's figures, the
 * wiring and the words. Against Postgres: lib/salary-advance-contract-end.db.test.ts.
 * Made-up figures.
 */

const read = (file: string) => readFileSync(file, "utf8")
const code = (file: string) => stripComments(read(file))
const tEn = (k: string) => (en as Record<string, string>)[k]
const tAr = (k: string) => (ar as Record<string, string>)[k]

/** 3,000.00 over 3 months from April 2026, one taken. */
const advance = { id: "sa1", amountMinor: toMinor(3000), months: 3, taken: 1, first: { year: 2026, month: 4 } }
const month = (year: number, m: number) => ({ year, month: m })

describe("what's left, and what a final settlement takes", () => {
    it("is asked once, take it or keep the installments going, and nothing else", () => {
        expect(END_WAYS).toEqual(["TAKE", "KEEP"])
        expect(endCheck("TAKE")).toBeNull()
        expect(endCheck("KEEP")).toBeNull()
        for (const wrong of ["", null, undefined, "take", "SOMETIMES"]) expect(endCheck(wrong), String(wrong)).toBe("end_contract_advances_missing")
    })

    it("is what the installments haven't paid back, less what final settlements took", () => {
        expect(leftOf(advance)).toBe(200_000)
        expect(leftOf({ ...advance, endTakenMinor: 50_000 })).toBe(150_000)
        expect(leftOf({ ...advance, endTakenMinor: 300_000 })).toBe(0)
        expect(leftOf({ ...advance, taken: 3 })).toBe(0)
    })

    it("takes each in the order given, at most what's left of it, never more than there is", () => {
        const two = [{ id: "first", leftMinor: 200_000 }, { id: "later", leftMinor: 200_000 }]
        expect(advanceTakes(300_000, two)).toEqual([{ id: "first", takenMinor: 200_000 }, { id: "later", takenMinor: 100_000 }])
        expect(advanceTakes(1_000_000, two)).toEqual([{ id: "first", takenMinor: 200_000 }, { id: "later", takenMinor: 200_000 }])
        expect(advanceTakes(0, two)).toEqual([{ id: "first", takenMinor: 0 }, { id: "later", takenMinor: 0 }])
        expect(advanceTakes(-5, two)).toEqual([{ id: "first", takenMinor: 0 }, { id: "later", takenMinor: 0 }])
    })
})

describe("one taken by a final settlement, or kept", () => {
    it("taken, in full or in part, no payroll takes any more of it, nor counts it among the other debts", () => {
        expect(dueInstallment({ ...advance, stopped: true }, month(2026, 11))).toBeNull()
        expect(dueInstallment(advance, month(2026, 11))).toMatchObject({ number: 2 })
        expect(monthlyTake({ ...advance, rest: false, stopped: true })).toBe(0)
        expect(monthlyTake({ ...advance, rest: false })).toBe(100_000)
    })

    it("is owed taken in part, or kept once their contract has ended; never repaid, nor without an answer", () => {
        expect(isOwed({ repaid: false, atEnd: { way: "TAKEN" }, ended: false })).toBe(true)
        expect(isOwed({ repaid: false, atEnd: { way: "TAKEN" }, ended: true })).toBe(true)
        expect(isOwed({ repaid: false, atEnd: { way: "KEPT" }, ended: true })).toBe(true)
        expect(isOwed({ repaid: false, atEnd: { way: "KEPT" }, ended: false })).toBe(false)
        expect(isOwed({ repaid: true, atEnd: { way: "TAKEN" }, ended: true })).toBe(false)
        expect(isOwed({ repaid: false, atEnd: null, ended: true })).toBe(false)
    })

    it("settled by the next payroll, taken, or kept once they've left, isn't the payroll's any more", () => {
        expect(shownSettleBy("PAYROLL", "TAKEN", false)).toBeNull()
        expect(shownSettleBy("PAYROLL", "TAKEN", true)).toBeNull()
        expect(shownSettleBy("PAYROLL", "KEPT", true)).toBeNull()
        expect(shownSettleBy("PAYROLL", null, true)).toBe("PAYROLL")
        expect(shownSettleBy("CASH", "TAKEN", true)).toBe("CASH")
        expect(shownSettleBy(null, "TAKEN", true)).toBeNull()
    })

    it("settled by the next payroll and kept, it's still so while payroll may take it, before they've left or reinstated (Codex review on PR 455)", () => {
        expect(shownSettleBy("PAYROLL", "KEPT", false)).toBe("PAYROLL")
    })
})

describe("the profile's card", () => {
    const taken = { way: "TAKEN" as const, takenMinor: 50_000, on: "2026-10-20" }

    it("taken in part: what's left after it, owed, with no next installment nor months to move it to", () => {
        const b = balanceOf({ ...advance, approvedOn: "2026-03-02", atEnd: taken, stopped: true, ended: true }, month(2026, 10))
        expect(b).toMatchObject({ repaid: false, owed: true, leftMinor: 150_000, paidMinor: 100_000, taken: 1, next: null, moveTo: [], atEnd: taken })
    })

    it("taken in full: repaid, with what the settlement took", () => {
        const b = balanceOf({ ...advance, taken: 3, approvedOn: "2026-03-02", atEnd: { ...taken, takenMinor: 200_000 }, ended: true }, month(2026, 10))
        expect(b).toMatchObject({ repaid: true, owed: false, leftMinor: 0, next: null, atEnd: { way: "TAKEN", takenMinor: 200_000 } })
    })

    it("taken in full: Paid back counts what payslips took before the settlement did, not what it took too (Codex review on PR 455)", () => {
        const b = balanceOf({ ...advance, taken: 3, approvedOn: "2026-03-02", atEnd: { ...taken, takenMinor: 200_000, from: 2 }, ended: true }, month(2026, 10))
        expect(b).toMatchObject({ repaid: true, taken: 1, paidMinor: 100_000, atEnd: { way: "TAKEN", takenMinor: 200_000, from: 2 } })
        // Received after it took part, Settled early's installment says.
        const received = balanceOf({ ...advance, taken: 3, approvedOn: "2026-03-02", settled: { by: "CASH", on: "2026-11-01", from: 2 }, atEnd: { ...taken, from: 2 }, ended: true }, month(2026, 10))
        expect(received).toMatchObject({ taken: 1, paidMinor: 100_000, settled: { by: "CASH", amountMinor: 150_000 } })
    })

    it("kept: owed once their contract has ended, and paid back as ever before it, or reinstated", () => {
        const kept = { way: "KEPT" as const, takenMinor: 0, on: "2026-10-20" }
        expect(balanceOf({ ...advance, approvedOn: "2026-03-02", atEnd: kept, ended: true }, month(2026, 10))).toMatchObject({ owed: true, next: null, moveTo: [], leftMinor: 200_000 })
        const working = balanceOf({ ...advance, approvedOn: "2026-03-02", atEnd: kept, ended: false }, month(2026, 10))
        expect(working).toMatchObject({ owed: false, next: { year: 2026, month: 11, number: 2 } })
        expect(working.moveTo.length).toBe(11)
    })

    it("kept and settled by the next payroll: still settled so, all that's left next, until they've left (Codex review on PR 455)", () => {
        const kept = { way: "KEPT" as const, takenMinor: 0, on: "2026-10-20" }
        const one = { ...advance, approvedOn: "2026-03-02", settled: { by: "PAYROLL" as const, on: "2026-10-01", from: 2 }, atEnd: kept }
        const working = balanceOf({ ...one, ended: false }, month(2026, 10))
        expect(working).toMatchObject({ owed: false, settled: { by: "PAYROLL", amountMinor: 200_000 }, next: { year: 2026, month: 11, number: 2, to: 3, amountMinor: 200_000 } })
        expect(balanceOf({ ...one, ended: true }, month(2026, 10))).toMatchObject({ owed: true, settled: null, next: null })
    })

    it("settled by the next payroll before the contract ended: not shown as settled, and what was left counts the settlement's", () => {
        const b = balanceOf({ ...advance, approvedOn: "2026-03-02", settled: { by: "PAYROLL", on: "2026-10-01", from: 2 }, atEnd: taken, stopped: true, ended: true }, month(2026, 10))
        expect(b.settled).toBeNull()
        const received = balanceOf({ ...advance, taken: 3, approvedOn: "2026-03-02", settled: { by: "CASH", on: "2026-11-01", from: 2 }, atEnd: taken, ended: true }, month(2026, 10))
        expect(received.settled).toEqual({ by: "CASH", on: "2026-11-01", amountMinor: 150_000 })
    })
})

describe("the refusals", () => {
    it("say under the choice that it's to be picked, and work the settlement out again when they changed", () => {
        // Worked out again too, for one approved while End contract was open (Codex review on PR 455).
        expect(endContractRefusal({ code: "SALARY_ADVANCES_UNANSWERED" })).toEqual({ field: "salaryAdvances", key: "end_contract_advances_missing", reload: true })
        expect(endContractRefusal({ code: "SALARY_ADVANCES_CHANGED" })).toEqual({ key: "end_contract_advances_changed", reload: true })
    })
})

describe("the words", () => {
    const keys = [
        "end_contract_advances_left", "end_contract_advances_legend", "end_contract_advances_TAKE", "end_contract_advances_TAKE_hint",
        "end_contract_advances_KEEP", "end_contract_advances_KEEP_hint", "end_contract_advances_missing", "end_contract_advances_changed",
        "settlement_salary_advances", "settlement_advances_owed", "doc_salary_advances", "doc_salary_advances_owed",
        "salary_advance_owed", "salary_advance_owed_since", "salary_advance_taken_at_end", "salary_advance_taken_at_end_value",
        "salary_advance_settle_left_after_end", "audit_action_SALARY_ADVANCE_AT_CONTRACT_END",
        "audit_field_takenBySettlement", "audit_field_owed", "audit_field_atContractEnd", "audit_field_settlementId",
        "audit_value_TAKE", "audit_value_KEEP", "audit_value_TAKEN", "audit_value_KEPT",
    ]

    it("are in both languages, the Arabic asking no one in the masculine, and the app never says we", () => {
        for (const k of keys) {
            expect(tEn(k), k).toBeTruthy()
            expect(tAr(k), k).toBeTruthy()
            expect(tAr(k), k).not.toMatch(/اختر|ابحث|حاول/)
            expect(tEn(k), k).not.toMatch(/\bwe\b|\bour\b/i)
            expect(tEn(k), k).not.toMatch(/ · |→/)
        }
    })

    it("ask what happens to what's left, and say what each answer does", () => {
        expect(tEn("end_contract_advances_left")).toBe("{amount} is left of their salary advances.")
        expect(tEn("end_contract_advances_legend")).toBe("What happens to it")
        expect([tEn("end_contract_advances_TAKE"), tEn("end_contract_advances_KEEP")]).toEqual(["Take it from the settlement", "Keep the installments going"])
        expect(tEn("end_contract_advances_TAKE_hint")).toBe("The settlement takes what it can, after their debts. What it can't stays owed on the salary advance.")
        expect(tEn("end_contract_advances_KEEP_hint")).toBe("No payslip takes them once they've left, so it stays owed on their profile until it's marked received.")
        expect(tEn("end_contract_advances_missing")).toBe("Pick what happens to what's left.")
        expect(tAr("end_contract_advances_missing")).toBe("يُرجى اختيار ما يحدث للمتبقي.")
        expect(tEn("end_contract_advances_changed")).toBe("Their salary advances changed while this was worked out.")
    })

    it("say on the settlement and the statement what it took, and what stays owed", () => {
        expect(tEn("settlement_salary_advances")).toBe("Less: salary advances")
        expect(tEn("doc_salary_advances")).toBe("Less: your salary advances")
        expect(tEn("settlement_advances_owed")).toBe("{amount} of their salary advances stays owed, on their profile, until it's marked received.")
        expect(tEn("doc_salary_advances_owed")).toBe("{amount} of your salary advances stays owed.")
    })

    it("say on the card that one's owed, since when, and what the final settlement took", () => {
        expect(tEn("salary_advance_owed")).toBe("Owed")
        expect(tEn("salary_advance_owed_since")).toBe("Since their contract ended on {day}")
        expect(tEn("salary_advance_taken_at_end")).toBe("Taken by the final settlement")
        expect(tEn("salary_advance_taken_at_end_value")).toBe("{amount} EGP, on {day}")
        expect(tEn("salary_advance_settle_left_after_end")).toBe("{amount} EGP is left, after the final settlement.")
    })
})

describe("the wiring", () => {
    const dialog = () => code("components/profile/EndContractDialog.tsx")
    const route = () => code("app/api/users/[id]/employment/route.ts")
    const service = () => code("lib/services/settlement.service.ts")
    const cardFile = () => code("components/profile/SalaryAdvancesCard.tsx")

    it("asks in End contract where there's anything left, one choice for all, none picked until one is", () => {
        expect(dialog()).toContain("const [advances, setAdvances] = useState<EndWay | ''>('')")
        expect(dialog()).toContain("const advancesLeft = preview?.settles ? (preview.salaryAdvances?.left ?? 0) : 0")
        expect(dialog()).toContain("{advancesLeft > 0 && !refusedDate && (")
        expect(dialog()).toContain('name="salary-advances"')
        expect(dialog()).toContain("const missing = advancesLeft > 0 ? endCheck(advances) : null")
    })

    it("works the settlement out again for what's picked, and End contract waits for its own", () => {
        expect(dialog()).toContain("${advances ? `&salaryAdvances=${advances}` : ''}")
        expect(dialog()).toContain("}, [userId, lastWorkingDay, advances, ending, attempt])")
        expect(dialog()).toContain("...(advances && { salaryAdvances: advances }),")
    })

    it("sends what's left as it showed it, and ending compares it holding them (Codex review on PR 455)", () => {
        expect(dialog()).toContain("salaryAdvancesLeft: advancesLeft,")
        expect(route()).toContain("salaryAdvancesLeft: typeof json?.salaryAdvancesLeft === 'number' && Number.isFinite(json.salaryAdvancesLeft) && json.salaryAdvancesLeft >= 0 ? toMinor(json.salaryAdvancesLeft) : null,")
        const held = service().slice(service().indexOf('SELECT 1 FROM "User" WHERE id = ${input.userId} FOR NO KEY UPDATE'))
        expect(held.indexOf("if ((input.salaryAdvancesLeft ?? 0) !== now.reduce((sum, a) => sum + a.leftMinor, 0)) throw new Error(\"SALARY_ADVANCES_CHANGED\")")).toBeGreaterThan(0)
    })

    it("holds the person as an update of their row does, so nothing that only points at them is waited for (Codex review on PR 455)", () => {
        expect(service()).toContain('await tx.$executeRaw`SELECT 1 FROM "User" WHERE id = ${input.userId} FOR NO KEY UPDATE`')
        expect(service()).not.toContain('FROM "User" WHERE id = ${input.userId} FOR UPDATE')
    })

    it("leaves the settlement busy only until it's worked out for the date and the answer picked (Codex review on PR 455)", () => {
        expect(dialog().split("stale={!!settled && settled.for !== keyOf(lastWorkingDay, advances)}").length).toBe(3)
        expect(dialog()).not.toContain("settled.for !== lastWorkingDay")
    })

    it("refused as unanswered, works the settlement out again, and focuses the question once it shows (Codex review on PR 455)", () => {
        const send = dialog().slice(dialog().indexOf("const refused = endContractRefusal(answer)"))
        expect(send.indexOf("if (refused?.reload) retry()")).toBeGreaterThan(-1)
        expect(send.indexOf("if (refused?.reload) retry()")).toBeLessThan(send.indexOf("if (refused?.field) {"))
        expect(dialog()).toContain("if (refused.field === 'salaryAdvances') focusAdvances.current = true")
        expect(dialog()).toContain("if (!focusAdvances.current || advancesLeft === 0) return")
    })

    it("shows what it takes after the debts, and what stays owed", () => {
        expect(dialog()).toContain("{advancesTaken > 0 && <DocLine label={t('settlement_salary_advances')} amount={money(advancesTaken)} minus />}")
        expect(dialog()).toContain("{advancesOwed > 0 && <DocNote tone=\"waiting\">{t('settlement_advances_owed').replace('{amount}', money(advancesOwed))}</DocNote>}")
    })

    it("passes the answer through, previewed and recorded, and says the refusals by their codes", () => {
        expect(route()).toContain("const salaryAdvances = advances === 'TAKE' || advances === 'KEEP' ? advances : null")
        expect(route()).toContain("await SettlementService.preview(userId, lastWorkingDay, salaryAdvances)")
        expect(route()).toContain("salaryAdvances: typeof json?.salaryAdvances === 'string' && json.salaryAdvances.length <= 10 ? json.salaryAdvances : null,")
        expect(route()).toContain('return ApiResponse.refused(400, "Say what happens to what\'s left of their salary advances.", "SALARY_ADVANCES_UNANSWERED")')
        expect(route()).toContain('return ApiResponse.refused(409, "Their salary advances changed while this was worked out. Try again.", "SALARY_ADVANCES_CHANGED")')
    })

    it("takes after the debts, and never ends one without an answer", () => {
        expect(service()).toContain('const takes = advances === "TAKE" ? advanceTakes(Math.max(0, preview.netMinor) - recovery.totalMinor, being)')
        expect(service()).toContain('if (preview.settles && preview.salaryAdvances.leftMinor > 0 && !way) throw new Error("SALARY_ADVANCES_UNANSWERED")')
        expect(service()).toContain("payableMinor: Math.max(0, preview.netMinor) - recovery.totalMinor - advanceTakenMinor,")
    })

    it("puts it on the statement, its route and its email, the payable less what it took", () => {
        expect(code("app/api/settlements/[id]/route.ts")).toContain("payable: net - Number(settlement.debtRecoveredAmount) - Number(settlement.salaryAdvanceTakenAmount),")
        expect(code("app/(dashboard)/dashboard/documents/settlement/[id]/page.tsx")).toContain("{!!doc.salaryAdvancesTaken && <DocLine label={t('doc_salary_advances')} amount={money(doc.salaryAdvancesTaken)} minus />}")
        expect(code("lib/services/payroll-delivery.service.ts")).toContain("const payable = net - recovered - advances")
        expect(code("lib/services/payroll-delivery.service.ts")).toContain("...(advances > 0 ? [`Less your salary advances: ${advances.toFixed(2)}`] : []),")
        expect(code("lib/services/payroll-delivery.service.ts")).toContain("...(owed > 0 ? [`${owed.toFixed(2)} of your salary advances stays owed.`] : []),")
        expect(code("app/api/settlements/[id]/route.ts")).toContain("salaryAdvancesTaken: Number(settlement.salaryAdvanceTakenAmount),")
        expect(code("app/api/settlements/[id]/route.ts")).toContain("salaryAdvancesOwed: Number(settlement.salaryAdvanceOwedAmount),")
        expect(code("app/(dashboard)/dashboard/documents/settlement/[id]/page.tsx")).toContain("{!!doc.salaryAdvancesOwed && <DocNote tone=\"waiting\">{t('doc_salary_advances_owed').replace('{amount}', money(doc.salaryAdvancesOwed))}</DocNote>}")
    })

    it("on the card: owed in place of the next installment, Settle early received only, and no Move", () => {
        expect(cardFile()).toContain("...(a.owed && a.atEnd ? [{ label: t('salary_advance_owed'), value: t('salary_advance_owed_since').replace('{day}', dayLabel(a.atEnd.on, locale)) }] : []),")
        expect(cardFile()).toContain("? <StatusBadge tone=\"waiting\">{t('salary_advance_owed')}</StatusBadge>")
        expect(cardFile()).toContain("...(a.atEnd && a.atEnd.takenMinor > 0 ? [{")
        expect(cardFile()).toContain("...(!a.repaid ? [{ label: t('salary_advance_left'), value: `${money(a.leftMinor)} ${t('egp')}` }] : []),")
        expect(cardFile()).toContain("const left = (a.atEnd && a.atEnd.takenMinor > 0 ? t('salary_advance_settle_left_after_end')")
        expect(cardFile()).toContain("const ways = SETTLE_WAYS.filter(w => w !== 'PAYROLL' || next)")
        expect(cardFile()).toContain("const next = a.owed ? null : a.next")
    })
})

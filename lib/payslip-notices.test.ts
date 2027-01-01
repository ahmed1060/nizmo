import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { Prisma } from "@prisma/client"
import { deviceRule, deviceText } from "./device-notice"
import { noticeDate, renderNotice } from "./notice"
import { noticeIcon } from "./notice-icon"
import { noticeTarget } from "./notice-target"
import { ITEM_ICONS } from "./side-bar-icons"
import { keepPayslips, keptIds, payslipMark, payslipNews, tellPayslips } from "./services/payslip-notices"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/** Employees told of their payslip as its month is approved (LATER_CHANGES_PLAN.md §7.85). */

type Row = Record<string, any>
const sent: Row[] = []
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: {
    notifyMany: async (to: string[], type: string, said: Row, related: string) => { sent.push({ to, type, said, related }) },
} }))

const amount = (n: number) => new Prisma.Decimal(n)
const line = (label: string, n: number, more: Row = {}) => ({ kind: "EARNING", label, amount: amount(n), adjustmentDays: null, source: "SALARY", sourceId: null, ...more })
const payslip = (userId: string, net: number, more: Row = {}): any => ({
    id: `p-${userId}`, userId, excluded: false, earningsAmount: amount(net), deductionsAmount: amount(0), netAmount: amount(net), carriedAmount: amount(0), daysPaid: 31,
    lines: [line("Salary", net)], ...more,
})
const tx = (gone: string[] = []): any => ({ user: { findMany: async ({ where }: Row) => where.id.in.filter((id: string) => !gone.includes(id)).map((id: string) => ({ id })) } })
const period = (from: string, to: string, more: Row = {}): any => ({ attendanceIncluded: true, periodStart: new Date(from), periodEnd: new Date(to), approvedAt: null, year: 2026, month: 12, ...more })
const run = period("2026-12-01", "2026-12-31")
const december = (...payslips: Row[]): any => ({ ...run, payslips })
beforeEach(() => { sent.length = 0 })

const noLeave = () => ({ days: 0, leave: null })
const keep = (payslips: Row[], of: any = run) => keepPayslips(tx(), payslips as any, of)
const news = (payslips: Row[], before: unknown, of: any = run) => {
    const { ready, amended } = payslipNews(payslips as any[], before, p => payslipMark(p, of, noLeave))
    return [ready.map(p => p.userId), amended.map(p => p.userId)]
}

describe("whose payslip changed", () => {
    it("is everyone's that's ready, on a month never rolled back", () => {
        expect(news([payslip("e1", 9000), payslip("e2", 500, { excluded: true })], null)).toEqual([["e1"], []])
    })

    it("is, after a rollback, only theirs that says something else, and is ready for whoever had none", async () => {
        const before = await keep([payslip("e1", 9000), payslip("e2", 500), payslip("e3", 700)])
        expect(news([payslip("e1", 9000), payslip("e2", 650), payslip("e3", 700, { excluded: true }), payslip("e4", 100)], before)).toEqual([["e4"], ["e2"]])
    })

    it("goes by what it says: a line or the days too, not the order, an id, or how a figure is written", () => {
        const one = payslip("e1", 9000, { lines: [line("Salary", 8000), line("Bonus", 1000)] })
        const same = (more: Row) => payslipMark({ ...one, ...more }, run, noLeave) === payslipMark(one, run, noLeave)
        expect(same({ lines: [line("Bonus", 1000), line("Salary", 8000)], id: "another" })).toBe(true)
        expect(same({ netAmount: new Prisma.Decimal("9000.00") })).toBe(true)
        expect(same({ lines: [line("Salary", 8000), line("Eid bonus", 1000)] })).toBe(false)
        expect(same({ lines: [line("Salary", 8500), line("Bonus", 500)] })).toBe(false)
        expect(same({ daysPaid: 30 })).toBe(false)
    })

    it("goes by the days of leave it shows, not which request they're from (Codex on PR 685)", () => {
        const days: Row = { a1: { from: "2026-12-06", to: "2026-12-07" }, b2: { from: "2026-12-06", to: "2026-12-07" }, c3: { from: "2026-12-13", to: "2026-12-14" } }
        const leave = (id: string) => payslipMark(payslip("e1", 9000, { lines: [line(`Day off deduction for request #${id}`, 50, { source: "DAY_OFF", sourceId: id })] }), run, row => ({ days: 2, leave: days[row.sourceId!] }))
        expect(leave("b2")).toBe(leave("a1"))
        expect(leave("c3")).not.toBe(leave("a1"))
    })

    it("goes by the attendance days it shows too, where its month counted any (Codex on PR 685)", async () => {
        const one = payslip("e1", 9000), on = (of: any) => payslipMark(one, of, noLeave), none = { attendanceIncluded: false }
        expect(on(period("2026-11-26", "2026-12-25", none))).toBe(on(period("2026-12-01", "2026-12-31", none)))
        expect(news([one], await keep([one]), period("2026-11-26", "2026-12-25"))).toEqual([[], ["e1"]])
    })

    it("is kept with its id, for a notice to still open it, and no figure", async () => {
        const kept = await keep([payslip("e1", 9123.45)])
        expect(kept).toEqual({ e1: { id: "p-e1", mark: expect.stringMatching(/^[0-9a-f]{64}$/) } })
        expect(keptIds(kept)).toEqual([["e1", "p-e1"]])
        expect(keptIds(null)).toEqual([])
    })
})

describe("what they're told", () => {
    it("is that it's ready, and opens their own", async () => {
        await tellPayslips(tx(), december(payslip("e1", 9000)), null)
        expect(sent).toEqual([{ to: ["e1"], type: "PAYSLIP_READY", said: { key: "notice_payslip_ready", params: { month: { month: "2026-12" } } }, related: "p-e1" }])
        expect(noticeTarget({ id: "n1", type: "PAYSLIP_READY", relatedId: "p-e1", userId: "e1" })).toBe("/dashboard/documents/payslip/p-e1")
        expect(noticeIcon("PAYSLIP_AMENDED")).toBe(ITEM_ICONS.myPayslips)
    })

    it("is that it was amended, and nothing where it says the same", async () => {
        const before = await keep([payslip("e1", 9000), payslip("e2", 500)])
        await tellPayslips(tx(), december(payslip("e1", 9000), payslip("e2", 650)), before)
        expect(sent.map(n => [n.to, n.type])).toEqual([[["e2"], "PAYSLIP_AMENDED"]])
    })

    it("is nothing for whoever has left", async () => {
        await tellPayslips(tx(["e1"]), december(payslip("e1", 9000), payslip("e2", 500)), null)
        expect(sent.map(n => n.to)).toEqual([["e2"]])
    })

    it("names the month in the bell, neither it nor an amount on a lock screen, and can be turned off", () => {
        const month = { month: { month: "2026-12" } }
        const say = (key: string, words: Row, lang: "ar" | "en") => renderNotice({ key, params: month } as any, ((k: string) => words[k]) as any, noticeDate(lang))
        expect(say("notice_payslip_ready", en, "en")).toBe("Your payslip for December 2026 is ready.")
        expect(say("notice_payslip_amended", ar, "ar")).toBe("تم تعديل قسيمة راتبك عن ديسمبر ٢٠٢٦.")
        expect(deviceText(["notice_payslip_ready"], k => (ar as Row)[k], "ar", month)).toBe("قسيمة راتبك جاهزة.")
        expect(deviceText(["notice_payslip_amended"], k => (en as Row)[k], "en", month)).toBe("Your payslip was amended.")
        expect(deviceRule("notice_payslip_ready")!.kind).toBe("PAYROLL")
    })
})

describe("approving a month", () => {
    const source = readFileSync("lib/services/payroll-run.service.ts", "utf8")
    it("tells them only where the company shows payslips, by what its last rollback kept, which it then lets go of", () => {
        expect(source).toContain("if (payslipsVisible) await tellPayslips(tx, run, current?.payslipsBefore ?? null)")
        expect(source).toContain("payslipsBefore: Prisma.DbNull")
    })

    it("keeps each payslip's id as the draft is written again, one left out of it for a while too, so a notice still opens it", () => {
        expect(source).toContain("...keptIds(run.payslipsBefore)])")
        expect(source).toContain("id: ids.get(entry.userId)")
    })
})

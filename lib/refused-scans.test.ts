import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"
import { DAMAGED_REASONS, asSent, faultOf, shownAsSent, whyRefused, type RefusedList, type RefusedScan } from "@/lib/attendance/refused-scans"

/**
 * The scans refused from an office's agent, kept to be seen (ATTENDANCE_PLAN.md
 * §17.15): each once, however often it comes. Against Postgres, in
 * lib/attendance-terminals.db.test.ts; who reads them, in
 * lib/attendance-terminals-access.test.ts.
 */

const state = vi.hoisted(() => ({ locale: "en" as "en" | "ar", swr: {} as Record<string, unknown> }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: state.locale, isRtl: state.locale === "ar", t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }),
}))
vi.mock("@/lib/useHydrated", () => ({ useHydrated: () => true }))
vi.mock("react-dom", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-dom")>()), createPortal: (node: unknown) => node }))
vi.mock("swr", () => ({
    default: (key: string | null) => ({ data: undefined, error: undefined, isValidating: false, mutate: async () => {}, ...(key ? state.swr[key] ?? {} : {}) }),
}))
// A dialog is drawn into the page's body: here, where it's asked for.
vi.stubGlobal("document", { body: {} })

type Kept = { id: string; companyId: string; scanKey: string; agentId: string; deviceId: string | null; reason: string; lockedMonth: string | null; lastAt: Date; firstAt: Date; serialNumber: string | null; userNumber: string | null; punchAtLocal: Date | null; sent: string | null }
let rows: Kept[] = []
let writes = 0
const tx = {
    attendanceRefusedScan: {
        findMany: async ({ where }: any) => rows.filter(r => r.companyId === where.companyId && where.scanKey.in.includes(r.scanKey)),
        createMany: async ({ data }: any) => { writes++; for (const d of data) rows.push({ id: `r${rows.length}`, ...d }) },
        updateMany: async ({ where, data }: any) => { writes++; for (const r of rows) if (where.id.in.includes(r.id)) Object.assign(r, data) },
        deleteMany: async ({ where }: any) => { rows = rows.filter(r => !(r.companyId === where.companyId && where.scanKey.in.includes(r.scanKey))) },
    },
} as any
const AGENT = { id: "ag1", companyId: "c1" }
const NOW = new Date("2027-01-02T08:00:00Z")
const punch = { serialNumber: "SN1", userNumber: "7", at: "2026-12-29T17:04:00" }
const locked = { sent: punch, punch, seen: punch, reason: "MONTH_LOCKED" as const, deviceId: "d1", month: "2026-12" }
const numberless = (at: string) => { const sent = { serialNumber: "SN1", userNumber: "", at }; return { sent, seen: { serialNumber: "SN1", at }, reason: "NO_NUMBER" as const, deviceId: "d1", month: null } }
const service = async () => (await import("@/lib/services/refused-scan.service")).RefusedScanService

beforeEach(() => { rows = []; writes = 0 })

describe("what's kept of a refused scan", () => {
    it("is one row for one scan, twice in a batch or sent again", async () => {
        const Refused = await service()
        const batch = [locked, locked, numberless("2026-12-31T16:00:00"), numberless("2026-12-31T16:01:00")]
        await Refused.record(tx, AGENT, batch, NOW)
        expect(rows.map(r => [r.reason, r.lockedMonth, r.userNumber, r.punchAtLocal?.toISOString()])).toEqual([
            ["MONTH_LOCKED", "2026-12", "7", "2026-12-29T17:04:00.000Z"],
            ["NO_NUMBER", null, null, "2026-12-31T16:00:00.000Z"],
            ["NO_NUMBER", null, null, "2026-12-31T16:01:00.000Z"],
        ])
        // A damaged one is kept as it came, for their file.
        expect(rows.map(r => r.sent)).toEqual([null, '{"serialNumber":"SN1","userNumber":"","at":"2026-12-31T16:00:00"}', '{"serialNumber":"SN1","userNumber":"","at":"2026-12-31T16:01:00"}'])
        // Again minutes later: nothing to write. An hour later, when it last came.
        await Refused.record(tx, AGENT, batch, new Date(NOW.getTime() + 5 * 60_000))
        expect(writes).toBe(1)
        const later = new Date(NOW.getTime() + 61 * 60_000)
        await Refused.record(tx, AGENT, batch, later)
        expect(rows).toHaveLength(3)
        expect(rows.every(r => r.lastAt === later && r.firstAt === NOW)).toBe(true)
    })

    it("says why it's refused now, and goes once it's taken", async () => {
        const Refused = await service()
        await Refused.record(tx, AGENT, [{ ...locked, reason: "UNKNOWN_DEVICE", deviceId: null, month: null }], NOW)
        await Refused.record(tx, AGENT, [locked], new Date(NOW.getTime() + 60_000))
        expect(rows.map(r => [r.reason, r.lockedMonth, r.deviceId])).toEqual([["MONTH_LOCKED", "2026-12", "d1"]])
        await Refused.taken(tx, "c2", [punch])
        expect(rows).toHaveLength(1)
        await Refused.taken(tx, "c1", [punch])
        expect(rows).toEqual([])
    })
})

describe("its words", () => {
    it("are there in both languages for every reason the agent's scans are refused for", () => {
        const source = readFileSync("lib/services/attendance-ingest.service.ts", "utf8")
        const reasons = [...source.slice(source.indexOf("const RETRYABLE"), source.indexOf("}", source.indexOf("const RETRYABLE"))).matchAll(/([A-Z_]+): (?:true|false)/g)].map(m => m[1])
        expect(reasons).toHaveLength(8)
        const damaged: readonly string[] = DAMAGED_REASONS
        expect(damaged.every(reason => reasons.includes(reason))).toBe(true)
        for (const reason of reasons) {
            const keys = [
                // A scan of somebody's has a number, so it's never refused for having none.
                ...(["NO_NUMBER", "INVALID_NUMBER"].includes(reason) ? [] : [whyRefused({ reason, month: "2026-12" })]),
                ...(damaged.includes(reason) ? [faultOf(reason)] : []),
            ]
            expect(keys.length).toBeGreaterThan(0)
            for (const key of keys) {
                expect(key.endsWith(reason)).toBe(true)
                expect(en[key]).toBeTruthy()
                expect(ar[key]).toBeTruthy()
            }
        }
        // A day a final settlement counted has no month to name.
        expect(whyRefused({ reason: "MONTH_LOCKED", month: null })).toBe("att_refused_why_SETTLED")
        for (const words of [en, ar]) expect(words.att_refused_why_MONTH_LOCKED).toContain("{month}")
    })
})

describe("a damaged record, kept as it came", () => {
    it("is its three fields, whatever was in them, and nothing else", () => {
        expect(asSent({ serialNumber: "SN1", userNumber: "7\u0000", at: "2026-02-30T09:00:00", other: "x" })).toBe('{"serialNumber":"SN1","userNumber":"7\\u0000","at":"2026-02-30T09:00:00"}')
        expect(asSent({ userNumber: 7, at: null })).toBe('{"userNumber":"7"}')
        expect(asSent({ userNumber: "9".repeat(5000) }).length).toBeLessThan(150)
        for (const nothing of [null, "7", undefined, []]) expect(asSent(nothing)).toBe("{}")
    })

    it("is shown with a code for each character that shows nothing", () => {
        expect(shownAsSent("7\u0000\u0001")).toBe("7\\x00\\x01")
        expect(shownAsSent("\u200f7\uD800")).toBe("\\u200f7\\ud800")
        expect(shownAsSent("=1+1 é ٧")).toBe("=1+1 é ٧")
    })

    it("is a row of text in the file, in the page's language, on the company's clock", async () => {
        const { damagedFile } = await import("@/lib/refused-scans-file")
        const { Workbook } = await import("exceljs")
        const record = { reason: "INVALID_NUMBER", sent: asSent({ serialNumber: "SN1", userNumber: "=7\u0001", at: "2026-12-31T16:00:00" }), terminal: "Lobby", arrived: new Date("2027-01-02T08:14:03Z") }
        const read = async (locale: "en" | "ar", total = 2) => {
            const book = new Workbook()
            await book.xlsx.load(await damagedFile({ locale, timeZone: "Africa/Cairo", total, records: [record, { reason: "UNREADABLE", sent: null, terminal: null, arrived: record.arrived }] }) as never)
            const sheet = book.worksheets[0]
            return Array.from({ length: sheet.rowCount }, (_, i) => Array.from({ length: 6 }, (_, c) => sheet.getRow(i + 1).getCell(c + 1).value ?? ""))
        }
        const rows = await read("en")
        expect(rows).toEqual([
            [en.att_refused_file_number, en.att_refused_file_time, en.att_refused_file_terminal, en.att_refused_file_serial, en.att_refused_file_fault, en.att_refused_file_arrived],
            ["=7\\x01", "2026-12-31 16:00:00", "Lobby", "SN1", en.att_refused_fault_INVALID_NUMBER, "2027-01-02 10:14"],
            ["", "", "", "", en.att_refused_fault_UNREADABLE, "2027-01-02 10:14"],
        ])
        expect((await read("ar"))[1][4]).toBe(ar.att_refused_fault_INVALID_NUMBER)
        // More than one file holds: its last row says so.
        expect((await read("en", 9)).at(-1)![0]).toBe(en.att_refused_file_latest.replace("{n}", "2").replace("{total}", "9"))
    })
})

describe("the window of them", () => {
    const KEY = "/api/attendance/agents/ag1/refused"
    const scan = (s: Partial<RefusedScan>): RefusedScan => ({ id: "s1", reason: "MONTH_LOCKED", month: "2026-12", at: "2026-12-29T17:04:00", number: "27", person: { firstName: "Salma", lastName: "Adel", firstNameAr: "سلمى", lastNameAr: "عادل" }, terminal: "Lobby", serialNumber: "SN1", ...s })
    const DAMAGED = { number: 6010, time: 223, other: 0, from: "2026-12-31T13:42:00.000Z", to: "2027-01-02T08:14:00.000Z" }
    const render = async (data: RefusedList | undefined, locale: "en" | "ar" = "en") => {
        Object.assign(state, { locale, swr: data ? { [KEY]: { data: { data } } } : {} })
        const { RefusedScansDialog } = await import("@/components/RefusedScansDialog")
        return renderToStaticMarkup(h(RefusedScansDialog, { agentId: "ag1", name: "Office PC", onClose: () => {} }))
    }

    it("has the damaged records in one line, first, with their file to download", async () => {
        const html = await render({ total: 1, scans: [scan({})], damaged: DAMAGED })
        expect(html.match(/<li/g)).toHaveLength(2)
        expect(html.indexOf("Damaged records (6,233)")).toBeGreaterThan(0)
        expect(html.indexOf("Damaged records (6,233)")).toBeLessThan(html.indexOf("Salma Adel"))
        expect(html).toContain("Employee number missing or unreadable: 6,010, time not in the calendar: 223<")
        expect(html).toMatch(/<a class="ui-btn ui-btn-secondary ui-btn-sm" href="\/api\/attendance\/agents\/ag1\/refused\/damaged\?locale=en" download/)
        const arabic = await render({ total: 0, scans: [], damaged: DAMAGED }, "ar")
        expect(arabic).toContain(ar.att_refused_damaged.replace("{n}", (6233).toLocaleString("ar-EG")))
        expect(arabic).toContain("damaged?locale=ar")
    })

    it("has each scan of somebody's on a row of its own, with why", async () => {
        const html = await render({ total: 2, scans: [scan({}), scan({ id: "s2", reason: "UNKNOWN_DEVICE", month: null, person: null, terminal: null, serialNumber: "SN9" })], damaged: null })
        expect(html).toContain("December 2026&#x27;s payroll is approved")
        expect(html).toContain('<bdi>Employee number <bdi translate="no">27</bdi></bdi>')
        // Nobody has that number: the number stands for its person.
        expect(html).toContain('<span class="ui-item-title">Employee number <bdi translate="no">27</bdi></span>')
        expect(html).toContain('<bdi>Terminal <bdi translate="no">SN9</bdi></bdi>')
        expect(html).not.toContain("refused/damaged")
        expect((await render({ total: 1, scans: [scan({})], damaged: null }, "ar"))).toContain("رواتب شهر ديسمبر ٢٠٢٦ معتمدة")
    })

    it("says when there are none, and when there are more than it shows", async () => {
        expect(await render({ total: 0, scans: [], damaged: null })).toContain(en.att_refused_none)
        expect(await render({ total: 900, scans: [scan({})], damaged: null })).toContain("The latest 1 of 900 are shown.")
        expect(await render(undefined)).toContain(en.loading)
    })
})

describe("its table", () => {
    it("is added empty, closed to the public API, and changes nothing there is", () => {
        const sql = readFileSync("prisma/migrations/20270430000000_refused_scans/migration.sql", "utf8")
        expect(sql).toContain('ALTER TABLE "AttendanceRefusedScan" ENABLE ROW LEVEL SECURITY;')
        expect([...sql.matchAll(/(?:ALTER|CREATE) TABLE "(\w+)"/g)].every(m => m[1] === "AttendanceRefusedScan")).toBe(true)
        expect(sql).not.toMatch(/\b(DROP|UPDATE "|DELETE FROM|INSERT)\b/)
    })
})

import { describe, expect, it } from "vitest"
import { readClaims, readNotices } from "@/lib/tax-server/received"
import { alertsOf, batchOnlyReads, bellInBatch, bellOf, claimOf, claimsPage, lettersOf, odataList, PART_PAID, toAmount, toDay, UNPAID } from "../src/sections"

/** What the tax portal answers, turned into what Nizmo takes (TAX_SERVER_BUILD_PLAN.md, Task 8). Made-up data. */

const raw = (over: Record<string, unknown> = {}) => ({
    tax_type: "ضريبة القيمة المضافة", payment_item: "أصل الضريبة", registration_type: "-", claim_number: "0012",
    claim_amount: "1,250.50", due_amount: "250.50", claim_currency: { key: "EGP", name: "جنيه" }, payment_status: "مسدد جزئيًا",
    tax_period_from: "2026-01-01", tax_period_to: "2026-01-31T00:00:00Z", claim_expire_date: "28/02/2027", ...over,
})

describe("a claim", () => {
    it("is sent as Nizmo keeps it: what's paid worked out, the portal's end date as the last day to pay", () => {
        expect(claimOf(raw())).toEqual({ claim: {
            claimNumber: "0012", item: "أصل الضريبة", taxType: "ضريبة القيمة المضافة", registrationType: null,
            originalAmount: 1250.5, paidAmount: 1000, remainingAmount: 250.5, currency: "الجنيه المصري (EGP)", status: PART_PAID,
            periodStart: "2026-01-01", periodEnd: "2026-01-31", dueDate: "2027-02-28",
        } })
    })

    it("is one Nizmo takes, whichever way the portal says it's unpaid", () => {
        for (const said of ["غير مسدد", "غير مسددة", "في انتظار السداد", "UNPAID", "", null]) {
            const read = readClaims([claimOf(raw({ payment_status: said, due_amount: "1250.50" })).claim])
            expect(read, String(said)).toMatchObject({ claims: [{ claimNumber: "0012", remainingAmount: 1250.5 }] })
        }
        expect(claimOf(raw({ payment_status: "غير مسدد" })).claim.status).toBe(UNPAID)
    })

    it("with a status nobody knows is named, never dropped as if it were paid", () => {
        const { claim, unknown } = claimOf(raw({ payment_status: "قيد المقاصة" }))
        expect(unknown).toBe("قيد المقاصة")
        expect(readClaims([claim])).toEqual({ refused: { code: "CLAIM_UNREADABLE", claim: "0012" } })
        // Nothing left to pay: whatever it's called, it isn't owed.
        expect(claimOf(raw({ payment_status: "قيد المقاصة", due_amount: 0 })).unknown).toBeUndefined()
    })

    it("that's paid is left out by Nizmo", () => {
        expect(readClaims([claimOf(raw({ payment_status: "مسدد", due_amount: "0" })).claim])).toEqual({ claims: [] })
    })

    it("unpaid with nothing under what's left owes all of it; part paid, it can't be read", () => {
        expect(claimOf(raw({ payment_status: "غير مسدد", due_amount: "-" })).claim).toMatchObject({ paidAmount: 0, remainingAmount: 1250.5 })
        expect(readClaims([claimOf(raw({ due_amount: null })).claim])).toEqual({ refused: { code: "CLAIM_UNREADABLE", claim: "0012" } })
    })

    it("without its last day to pay is refused by its number", () => {
        expect(readClaims([claimOf(raw({ claim_expire_date: "-" })).claim])).toEqual({ refused: { code: "CLAIM_UNREADABLE", claim: "0012" } })
    })
})

describe("the claims' answer", () => {
    it("with no list in it is a failure, never no claims", () => {
        for (const body of [{}, null, [], "", { data: null }, { data: {} }, { data: { items: null } }, { data: { items: "x" } }, { status: { message: "خطأ" } }]) expect(claimsPage(body), JSON.stringify(body)).toBeNull()
    })
    it("with an empty list is no claims", () => {
        expect(claimsPage({ data: { items: [] } })).toEqual({ rows: [], pages: 1 })
        expect(claimsPage({ data: [] })).toEqual({ rows: [], pages: 1 })
    })
    it("says how many pages there are, and one that can't is a failure", () => {
        expect(claimsPage({ data: { items: [{ a: 1 }], pagination: { total_pages_count: "3" } } })).toEqual({ rows: [{ a: 1 }], pages: 3 })
        expect(claimsPage({ data: { items: [], pagination: { total_pages_count: "many" } } })).toBeNull()
    })
})

describe("dates and amounts", () => {
    it("reads every way the portal writes a day", () => {
        expect(["/Date(1766448000000)/", "2025-12-23", "2025-12-23 10:00:00", "23/12/2025", "23.12.2025"].map(toDay)).toEqual(Array(5).fill("2025-12-23"))
        // Ten at night in London is the next day in Egypt.
        expect(toDay("2025-12-22T22:30:00Z")).toBe("2025-12-23")
        expect(["-", "", null, "00.00.0000", "31/02/2026", "soon", {}].map(toDay)).toEqual(Array(7).fill(null))
    })
    it("reads an amount, and nothing else as one", () => {
        expect(["1,250.50", 1250.5, "0", "-", "", "abc", null, NaN].map(toAmount)).toEqual([1250.5, 1250.5, 0, null, null, null, null, null])
    })
})

describe("letters, alerts and the bell", () => {
    it("are taken by Nizmo as they're sent", () => {
        const letters = lettersOf([{ DocumentID: "4471023", Description: "إخطار ربط", CreatedDate: "/Date(1766448000000)/" }, { DocumentID: "4471024", Description: "" }])
        expect(letters).toEqual([{ number: "4471023", title: "إخطار ربط", date: "2025-12-23", fileReady: true }, { number: "4471024", title: "مستند", date: null, fileReady: true }])
        expect(readNotices("LETTERS", letters)).toMatchObject({ notices: [{ number: "4471023", day: "2025-12-23" }, { number: "4471024" }] })

        const alerts = alertsOf([{ AlertID: "7", AlertTypeDescription: "إقرار متأخر", AlertSeverityID: "E", AlertText: "يرجى التقديم", EndDate: "2027-01-01", CreatedDate: "2026-12-01" }])
        expect(alerts).toEqual([{ number: "7", type: "إقرار متأخر", importance: "هام", text: "يرجى التقديم", date: "2026-12-01" }])
        expect(readNotices("ALERTS", alerts)).toMatchObject({ notices: [{ title: "إقرار متأخر", importance: "هام" }] })
    })

    it("a bell notification keeps its own number, not the taxpayer's", () => {
        expect(bellOf([{ AccountID: "900", NotificationID: "55", Title: "تم القبول", MessageText: "تم قبول الإقرار", CreatedOn: "x", CreatedDate: "2026-12-01" }]))
            .toEqual([{ number: "55", title: "تم القبول", text: "تم قبول الإقرار", date: "2026-12-01" }])
    })

    it("two with one number and different texts get numbers made from what they say, the same every run", () => {
        const rows = [{ MsgID: "1", Title: "أول", Text: "نص" }, { MsgID: "1", Title: "ثان", Text: "نص" }, { MsgID: "1", Title: "ثان", Text: "نص" }]
        const sent = bellOf(rows)
        expect(sent.map(line => line.title)).toEqual(["أول", "ثان"])
        expect(new Set(sent.map(line => line.number)).size).toBe(2)
        expect(bellOf([...rows].reverse()).map(line => line.number).sort()).toEqual(sent.map(line => line.number).sort())
        expect("notices" in readNotices("BELL", sent)).toBe(true)
    })
})

describe("the SAP app's answers", () => {
    it("a list with nothing in it isn't an answer with no list", () => {
        expect(odataList({ d: { results: [] } })).toEqual({ rows: [], next: null })
        expect(odataList({ d: { results: [{ a: 1 }], __next: "https://x/next" } })).toEqual({ rows: [{ a: 1 }], next: "https://x/next" })
        for (const body of [{}, null, { d: {} }, { error: {} }]) expect(odataList(body)).toBeNull()
    })

    const answer = (...bodies: string[]) => bodies.map(body => `--b\r\nContent-Type: application/http\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${body}\r\n`).join("") + "--b--"
    it("finds the bell's among what the app asked for", () => {
        const asked = "--b\r\n\r\nGET Accounts?x=1 HTTP/1.1\r\n\r\n--b\r\n\r\nGET Notifications?$top=20 HTTP/1.1\r\n\r\n--b--"
        expect(bellInBatch(asked, answer('{"d":{"results":[{"AccountID":"1"}]}}', '{"d":{"results":[{"Title":"أ"}]}}'))).toEqual({ rows: [{ Title: "أ" }], next: [] })
        expect(bellInBatch(asked, answer('{"d":{"results":[]}}', '{"d":{"results":[{"Title":"أ"}],"__next":"https://x/N?$skiptoken=1"}}'))).toEqual({ rows: [{ Title: "أ" }], next: ["https://x/N?$skiptoken=1"] })
        expect(bellInBatch(asked, answer('{"d":{"results":[]}}', '{"d":{"results":[]}}'))).toEqual({ rows: [], next: [] })
        // Not asked for, or not answered: nobody knows.
        expect(bellInBatch("GET Accounts HTTP/1.1", answer('{"d":{"results":[]}}'))).toBeNull()
        expect(bellInBatch(asked, answer('{"d":{"results":[]}}', '{"d":{}}'))).toBeNull()
        expect(bellInBatch("GET Notifications/$count HTTP/1.1", answer("0"))).toEqual({ rows: [], next: [] })
        expect(bellInBatch("GET Notifications/$count HTTP/1.1", answer("4"))).toBeNull()
    })
    it("tells a batch that only reads from one that changes something", () => {
        expect(batchOnlyReads("--b\r\n\r\nGET Notifications HTTP/1.1\r\n")).toBe(true)
        expect(batchOnlyReads("--b\r\nContent-Type: multipart/mixed; boundary=changeset_1\r\n\r\nMERGE Notifications('1') HTTP/1.1")).toBe(false)
    })
})

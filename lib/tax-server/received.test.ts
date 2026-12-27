import { describe, expect, it } from "vitest"
import { passwordTaken, readClaims, readClientSent, readNotices, readRunSent, SENT_MAX } from "./received"

const CLAIM = {
    claimNumber: "0012", item: "Income tax", taxType: null, registrationType: null, originalAmount: 100, paidAmount: 40, remainingAmount: 60,
    currency: null, status: null, periodStart: null, periodEnd: null, dueDate: "2027-01-31",
}
const BODY = { runId: "r1", taxNumber: "٠١٢-٣٤٥", name: "Delta", readOn: "2026-12-25", sections: { claims: { ok: true, items: [] } } }

describe("a client as the tax server sends it", () => {
    it("is found by its number's digits, and ignores what isn't known", () => {
        expect(readClientSent({ ...BODY, companyId: "other", sections: { ...BODY.sections, returns: { ok: true, items: [1] } } }))
            .toEqual({ runId: "r1", taxNumber: "٠١٢-٣٤٥", key: "12345", name: "Delta", readOn: "2026-12-25", sections: { CLAIMS: { ok: true, items: [] } } })
    })
    it("leaves out a section that isn't sent, and reads a code it doesn't know as no answer", () => {
        const sent = readClientSent({ ...BODY, sections: { alerts: { ok: false, error: "SOMETHING_NEW" }, bell: { ok: false, error: "SUBSCRIPTION" }, letters: null } })
        expect(sent).toMatchObject({ sections: { ALERTS: { ok: false, error: "NO_ANSWER" }, BELL: { ok: false, error: "SUBSCRIPTION" } } })
        expect((sent as any).sections).not.toHaveProperty("CLAIMS")
        expect((sent as any).sections).not.toHaveProperty("LETTERS")
    })
    it.each([
        ["nothing", null], ["a list", []], ["no run", { ...BODY, runId: " " }], ["no number", { ...BODY, taxNumber: "" }], ["a number with letters", { ...BODY, taxNumber: "12A" }],
        ["a day that isn't", { ...BODY, readOn: "2026-02-30" }], ["no sections", { ...BODY, sections: undefined }], ["a section with neither", { ...BODY, sections: { claims: {} } }],
        ["items that aren't a list", { ...BODY, sections: { claims: { ok: true, items: "all" } } }],
    ])("is refused with %s", (_, body) => expect(readClientSent(body)).toEqual({ problem: "unreadable" }))
    it("is refused with more lines than are taken at once", () => {
        expect(readClientSent({ ...BODY, sections: { bell: { ok: true, items: Array(SENT_MAX + 1).fill(0) } } })).toEqual({ problem: "too_many" })
    })
})

describe("its claims", () => {
    it("are read as a file's are, one paid in full left out", () => {
        const read = readClaims([CLAIM, { ...CLAIM, claimNumber: "0013", paidAmount: 100, remainingAmount: 0 }])
        expect(read).toEqual({ claims: [CLAIM] })
    })
    it("are all refused for one whose amounts don't add up, which is named", () => {
        expect(readClaims([{ ...CLAIM, claimNumber: "0011" }, { ...CLAIM, remainingAmount: 50 }])).toEqual({ refused: { code: "CLAIM_AMOUNTS", claim: "0012" } })
    })
    it("are refused for a number there twice, one owing less than nothing, no day to pay by, and a line that isn't one", () => {
        expect(readClaims([CLAIM, CLAIM])).toEqual({ refused: { code: "CLAIM_TWICE", claim: "0012" } })
        expect(readClaims([{ ...CLAIM, paidAmount: 110, remainingAmount: -10 }])).toEqual({ refused: { code: "CLAIM_UNREADABLE", claim: "0012" } })
        expect(readClaims([{ ...CLAIM, dueDate: null }])).toEqual({ refused: { code: "CLAIM_UNREADABLE", claim: "0012" } })
        expect(readClaims(["0012"])).toEqual({ refused: { code: "CLAIM_UNREADABLE" } })
    })
})

describe("its letters, alerts and bell notifications", () => {
    it("keep an alert's type as its title", () => {
        expect(readNotices("ALERTS", [{ number: "7", type: "Late return", importance: "High", text: "Pay", date: "2026-12-01" }]))
            .toEqual({ notices: [{ number: "7", title: "Late return", text: "Pay", importance: "High", day: "2026-12-01", fileReady: false }] })
    })
    it("take the same line sent twice once, and refuse one number with two texts", () => {
        const bell = { number: "7", title: "Hello", text: "One" }
        expect((readNotices("BELL", [bell, { ...bell }]) as any).notices).toHaveLength(1)
        expect(readNotices("BELL", [bell, { ...bell, text: "Two" }])).toEqual({ refused: "repeated" })
    })
    it("are refused without a number, a title, or a real day", () => {
        for (const bad of [{ title: "A" }, { number: "1" }, { number: "1", title: "A", date: "yesterday" }, 5]) expect(readNotices("LETTERS", [bad])).toEqual({ refused: "unreadable" })
    })
})

describe("a run's end", () => {
    it("lists the clients that failed whole", () => {
        expect(readRunSent({ runId: "r1", companies: 3, failed: [{ taxNumber: "0123", name: "", error: "PASSWORD_REFUSED" }] }))
            .toEqual({ runId: "r1", clients: [], failed: [{ taxNumber: "0123", key: "123", name: "0123", error: "PASSWORD_REFUSED" }] })
        expect(readRunSent({ runId: "r1", more: true, failed: [] })).toEqual({ runId: "r1", clients: [], failed: [], more: true })
        expect(readRunSent({ runId: "r1" })).toBeNull()
        expect(readRunSent({ runId: "r1", clients: [] })).toBeNull()
        expect(readRunSent({ runId: "r1", failed: Array(501).fill({ taxNumber: "1" }) })).toBeNull()
        expect(readRunSent({ runId: "r1", failed: [{ taxNumber: "x" }] })).toBeNull()
    })
})

it("a run's clients are each read by themselves, under the run's own id", () => {
    const client = { taxNumber: "0123", name: "Delta", readOn: "2026-12-24", sections: { claims: { ok: true, items: [] } } }
    expect(readRunSent({ runId: "r1", clients: [{ ...client, runId: "another" }, null, {}] })).toEqual({ runId: "r1", clients: [readClientSent({ ...client, runId: "r1" }), { problem: "unreadable" }, { problem: "unreadable" }] })
})

it("knows whether the portal took the password only when it answered", () => {
    expect(passwordTaken(["NO_ANSWER"])).toBeNull()
    expect(passwordTaken([])).toBeNull()
    expect(passwordTaken(["NO_ANSWER", "OK"])).toBe(true)
    expect(passwordTaken(["SUBSCRIPTION"])).toBe(true)
    expect(passwordTaken(["OK", "PASSWORD_REFUSED"])).toBe(false)
})

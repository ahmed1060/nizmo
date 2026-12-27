import { afterAll, afterEach, describe, expect, it, vi } from "vitest"
import { Portal, PortalProblem, said } from "../src/portal"
import { BROWSER_TEST_MS, PORTAL_WAIT_MS, testBrowser } from "./browser"
import { claim, DELTA, fakePortal, type FakeClient } from "./fake-portal"

/** Reading a client in a real browser, from a stand-in for the tax portal (TAX_SERVER_BUILD_PLAN.md, Task 8). Made-up clients. */

vi.setConfig({ testTimeout: BROWSER_TEST_MS })
const browser = await testBrowser()
afterAll(async () => { await browser?.close() })

let site: Awaited<ReturnType<typeof fakePortal>> | null = null
let log: string[] = []
afterEach(async () => { await site?.close(); site = null; log = [] })

async function reads(client: FakeClient, login: Partial<{ taxNumber: string; password: string }> = {}) {
    site = await fakePortal([client])
    const portal = new Portal(browser!, site.at, { timeoutMs: PORTAL_WAIT_MS, waitMs: 20, log: line => log.push(line) })
    return portal.readClient({ taxNumber: client.taxNumber, username: client.username, password: client.password, ...login })
}
const problem = async (client: FakeClient, login?: Parameters<typeof reads>[1]) => reads(client, login).then(() => null, (e: PortalProblem) => e.code)

describe.skipIf(!browser)("reading a client", () => {
    it("brings its claims, letters, alerts and bell, and changes nothing on the portal", async () => {
        const read = await reads({ ...DELTA, perPage: 1 })
        expect(read).toMatchObject({ taxNumber: "100200301", name: "شركة الدلتا للتوريدات" })
        const { claims, letters, alerts, bell } = read.sections
        expect(claims).toMatchObject({ ok: true, items: [{ claimNumber: "0012", remainingAmount: 250.5, dueDate: "2027-02-28" }, { claimNumber: "0013", status: "في انتظار السداد" }] })
        // The third came in a second part.
        expect(letters).toMatchObject({ ok: true, items: [{ number: "1", date: "2025-12-23" }, { number: "2" }, { number: "3" }] })
        expect(alerts).toMatchObject({ ok: true, items: [{ number: "7", importance: "هام" }] })
        expect(bell).toMatchObject({ ok: true, items: [{ number: "55", title: "تم القبول" }] })
        expect(site!.requests.filter(request => request.method !== "GET").map(request => request.path)).toEqual(["auth/login", "/sap/opu/odata/SRV/$batch"])
        expect(site!.changes).toEqual([])
    })

    it("stops what the app would change as the bell is opened", async () => {
        const read = await reads({ ...DELTA, odd: { bell: "opened" } })
        expect(read.sections.bell).toMatchObject({ ok: true, items: [{ number: "55" }] })
        expect(site!.changes).toEqual([])
    })

    it("a bell that never loads isn't an empty one, and the rest is still read", async () => {
        const { sections } = await reads({ ...DELTA, odd: { bell: "never" } })
        expect(sections.bell).toEqual({ ok: false, error: "NO_ANSWER" })
        expect(sections.letters.ok && sections.claims.ok).toBe(true)
    })

    it("a bell the portal sends in parts is read to its end, however the app asks for it, or not at all", async () => {
        const bell = [1, 2, 3, 4, 5].map(n => ({ NotificationID: String(n), Title: `إشعار ${n}` }))
        for (const bellAlone of [false, true]) {
            const { sections } = await reads({ ...DELTA, bell, odd: { bellAlone, bellPerPart: 2 } })
            expect(sections.bell.ok && sections.bell.items.map(item => item.number), String(bellAlone)).toEqual(["1", "2", "3", "4", "5"])
            await site!.close()
            const half = await reads({ ...DELTA, bell, odd: { bellAlone, bellPerPart: 2, bellPart2: 400 } })
            expect(half.sections.bell, String(bellAlone)).toEqual({ ok: false, error: "NO_ANSWER" })
            expect(half.sections.letters.ok).toBe(true)
            await site!.close()
        }
    })

    it("nothing on any list is no lines, with no failure", async () => {
        const { sections } = await reads({ ...DELTA, claims: [], letters: [], alerts: undefined, bell: [] })
        expect(sections).toEqual({ claims: { ok: true, items: [] }, letters: { ok: true, items: [] }, alerts: { ok: true, items: [] }, bell: { ok: true, items: [] } })
    })
})

describe.skipIf(!browser)("claims that aren't whole", () => {
    it("an answer with no list fails, and isn't no claims", async () => {
        for (const body of [{}, { data: {} }]) {
            const { sections } = await reads({ ...DELTA, odd: { claims: { body } } })
            expect(sections.claims, JSON.stringify(body)).toEqual({ ok: false, error: "NO_ANSWER" })
            expect(sections.letters.ok).toBe(true)
            await site!.close()
        }
    })
    it("asks again where the portal failed once", async () => {
        const { sections } = await reads({ ...DELTA, odd: { claims: { body: { status: { message: "خطأ" } }, status: 500, times: 2 } } })
        expect(sections.claims).toMatchObject({ ok: true, items: [{}, {}] })
    })
    it("a page that's missing fails them all", async () => {
        const { sections } = await reads({ ...DELTA, perPage: 1, odd: { claimsPage2: {} } })
        expect(sections.claims).toEqual({ ok: false, error: "NO_ANSWER" })
    })
    it("a subscription to renew fails the claims alone", async () => {
        const { sections } = await reads({ ...DELTA, odd: { renew: true } })
        expect(sections.claims).toEqual({ ok: false, error: "SUBSCRIPTION" })
        expect(sections.letters.ok && sections.alerts.ok && sections.bell.ok).toBe(true)
    })
    it("a status nobody knows is in the log", async () => {
        await reads({ ...DELTA, claims: [claim({ payment_status: "قيد المقاصة" })] })
        expect(log.join()).toContain("قيد المقاصة")
    })
})

describe.skipIf(!browser)("the SAP app", () => {
    it("asks a list again where it was busy, and one that keeps failing fails alone", async () => {
        expect((await reads({ ...DELTA, odd: { letters: { body: {}, status: 503, times: 2 } } })).sections.letters).toMatchObject({ ok: true })
        await site!.close()
        const { sections } = await reads({ ...DELTA, odd: { letters: { body: { d: {} } } } })
        expect(sections.letters).toEqual({ ok: false, error: "NO_ANSWER" })
        expect(sections.alerts.ok && sections.bell.ok && sections.claims.ok).toBe(true)
    })
    it("down, leaves the claims to be sent", async () => {
        const { sections } = await reads({ ...DELTA, odd: { sapDown: true } })
        expect(sections.claims.ok).toBe(true)
        expect([sections.letters, sections.alerts, sections.bell]).toEqual(Array(3).fill({ ok: false, error: "NO_ANSWER" }))
    })
})

describe.skipIf(!browser)("signing in", () => {
    it("a password refused is said so, tried once, and is nowhere in what's said", async () => {
        const error = await reads(DELTA, { password: "Wrong-77" }).catch((e: PortalProblem) => e) as PortalProblem
        expect(error.code).toBe("PASSWORD_REFUSED")
        expect(site!.signIns()).toBe(1)
        expect(`${error.message}${error.stack}${log.join()}`).not.toContain("Wrong-77")
    })
    it("one that must be changed is refused too", async () => {
        expect(await problem({ ...DELTA, odd: { mustChange: true } })).toBe("PASSWORD_REFUSED")
    })
    it("the sign-in page's own failure isn't the password's", async () => {
        expect(await problem({ ...DELTA, odd: { signInFails: true } })).toBe("NO_ANSWER")
    })
    it("a login that opens another taxpayer, or several companies, is read no further", async () => {
        for (const odd of [{ opens: "555" }, { companies: 2 }]) {
            expect(await problem({ ...DELTA, odd }), JSON.stringify(odd)).toBe("OTHER_TAXPAYER")
            expect(site!.requests.some(request => /payment|sap/.test(request.path))).toBe(false)
            await site!.close()
        }
        // The same number, written with its zeros.
        expect(await problem({ ...DELTA, odd: { opens: "000100200301" } })).toBeNull()
    })
    it("a portal that doesn't say who it is, is read no further", async () => {
        expect(await problem({ ...DELTA, odd: { silent: true } })).toBe("NO_ANSWER")
    })
    it("types the password on the portal's own sign-in page alone", async () => {
        site = await fakePortal([DELTA])
        const portal = new Portal(browser!, { ...site.at, signIn: "https://auth.eta.gov.eg" }, { timeoutMs: PORTAL_WAIT_MS, waitMs: 20 })
        await expect(portal.readClient(DELTA)).rejects.toMatchObject({ code: "NO_ANSWER" })
        expect(site.signIns()).toBe(0)
    })
})

describe("what went wrong", () => {
    it("is said without the login in it", () => {
        expect(said(new Error("fill(\"Pass-1\") as delta.tax\n  - fill(\"Pass-1\")"), { username: "delta.tax", password: "Pass-1" })).toBe("fill(\"***\") as ***")
    })
})

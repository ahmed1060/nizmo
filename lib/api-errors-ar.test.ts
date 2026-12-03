import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { withGrants } from "./permissions/test-actors"
import { KNOWN_REFUSALS, knownRefusal, refusalIn } from "./api-errors"
import { REFUSALS_AR } from "./api-errors-ar"
import { requestLocale } from "./locale"

/**
 * The server's refusals in the page's language (LATER_CHANGES_PLAN.md §7.29):
 * an Arabic page used to read an English sentence whenever the server said
 * no. Each refusal has its Arabic beside the English, and the handler answers
 * in the language the page is in, with the same code.
 */

// Office addresses keep their Latin digits, as the fields they're typed into do.
const ADDRESS = /\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?/g
const DIGITS: Record<string, string> = { "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9" }
/** The numbers a sentence says, whichever digits it writes them in: "1,000" and "١٬٠٠٠" are both 1000. */
// Two minutes, «دقيقتين», says its number in the word itself.
const numbers = (s: string) => (s.replace(/دقيقتين/g, "2").replace(/[٠-٩]/g, d => DIGITS[d]).replace(/(\d)[,٬](?=\d{3})/g, "$1").replace(/(\d)[.٫](?=\d)/g, "$1.").match(/\d+(?:\.\d+)*/g) ?? []).sort()
const english = (code: string) => KNOWN_REFUSALS[code].message

describe("each refusal in Arabic", () => {
    const codes = Object.keys(KNOWN_REFUSALS)

    it("has its Arabic, and the Arabic has no code the English hasn't", () => {
        expect(codes.length).toBeGreaterThan(300)
        expect(codes.filter(c => !REFUSALS_AR[c]?.trim())).toEqual([])
        expect(Object.keys(REFUSALS_AR).filter(c => !Object.hasOwn(KNOWN_REFUSALS, c))).toEqual([])
    })

    it("writes its numbers in Arabic digits, the office addresses aside", () => {
        expect(codes.filter(c => /[0-9]/.test(REFUSALS_AR[c].replace(ADDRESS, "")))).toEqual([])
    })

    it("says the same numbers as the English", () => {
        expect(codes.filter(c => numbers(REFUSALS_AR[c]).join() !== numbers(english(c)).join())).toEqual([])
        expect(REFUSALS_AR.COST_LIMIT_EXCEEDED).toContain("١٠٬٠٠٠٬٠٠٠")
    })

    it("keeps in Latin letters only what the English names so: Nizmo, a brand, a setting", () => {
        const latin = (c: string) => REFUSALS_AR[c].replace(ADDRESS, "").match(/[A-Za-z_]+/g) ?? []
        expect(codes.filter(c => latin(c).some(w => !english(c).includes(w)))).toEqual([])
        expect(REFUSALS_AR.BRAND_PROTOCOL_UNKNOWN).toContain("Nizmo")
    })

    it("asks no one in the masculine: «يُرجى» and a verbal noun", () => {
        // The app's rule (DESIGN.md §3.4, lib/arabic-neutral.test.ts).
        const masculine = /(^|[\s،.:—(«])(?:و|ف)?(اختر|ابحث|حاول|أدخل|ادخل|اكتب|حدد|حدّد|أضف|اذكر|اترك|الصق|ألصق|استخدم|انتقل|تحقق|اطلب|راجع|أعد|افتح|أغلق|أرفق|اقرأ|وافق|التقط|ضع|اجعل|سمّ|أكّد|أكد|امسح|احذف|انقل|استعد|أوقف|شغّل)(?:ه|ها|هم)?(?=[\s،.:—)»؟!…]|$)/
        expect(codes.filter(c => masculine.test(REFUSALS_AR[c]))).toEqual([])
        expect(codes.filter(c => REFUSALS_AR[c].includes("يرجى"))).toEqual([])
        expect(REFUSALS_AR.TASK_LOCATION_REQUIRED).toBe("يُرجى اختيار مكان تنفيذ المهمة.")
    })
})

describe("a refusal a screen already says", () => {
    it("is said in the same Arabic as the screen's", async () => {
        // A screen that turns the code into its own words (expenses, custody)
        // keeps its sentence; the server's says the same, so a page reads one
        // wording, wherever it came from. A screen's own with Latin digits is
        // left for its screen, and the server's keeps to Arabic ones.
        const { en } = await import("./translations/en")
        const { ar } = await import("./translations/ar")
        const E = en as Record<string, string>, A = ar as Record<string, string>
        const screen = new Map<string, string>()
        for (const key of Object.keys(E)) if (!screen.has(E[key])) screen.set(E[key], key)
        const shared = Object.keys(KNOWN_REFUSALS).flatMap(c => {
            const key = screen.get(KNOWN_REFUSALS[c].message)
            return key && A[key] && !/[0-9]/.test(A[key]) ? [[c, A[key]] as const] : []
        })
        expect(shared.length).toBeGreaterThan(40)
        expect(shared.filter(([c, said]) => REFUSALS_AR[c] !== said).map(([c]) => c)).toEqual([])
    })
})

describe("the language a request comes from", () => {
    const req = (headers: Record<string, string>) => new Request("https://nizmo.test/api/x", { headers })

    it("is its NEXT_LOCALE cookie, as the page's is", () => {
        expect(requestLocale(req({ cookie: "a=1; NEXT_LOCALE=ar; b=2" }))).toBe("ar")
        expect(requestLocale(req({ cookie: "NEXT_LOCALE=en", "accept-language": "ar-EG,ar;q=0.9" }))).toBe("en")
        // Its own cookie, not one whose name ends the same.
        expect(requestLocale(req({ cookie: "OLD_NEXT_LOCALE=en; NEXT_LOCALE=ar" }))).toBe("ar")
    })

    it("else the browser's language, else English", () => {
        expect(requestLocale(req({ "accept-language": "ar-EG,ar;q=0.9" }))).toBe("ar")
        expect(requestLocale(req({ cookie: "MY_NEXT_LOCALE=ar" }))).toBe("en")
        expect(requestLocale(req({}))).toBe("en")
    })

    it("chooses the sentence, never the status or the code", () => {
        expect(refusalIn("OVERLAPPING_REQUEST", "ar")).toEqual({ status: 409, message: "لديك طلب إجازة لهذا اليوم بالفعل." })
        expect(refusalIn("OVERLAPPING_REQUEST", "en")).toEqual({ status: 409, message: "You already have a leave request for that day." })
        expect(knownRefusal(new Error("OVERLAPPING_REQUEST"))?.message).toBe("You already have a leave request for that day.")
        expect(knownRefusal(new Error("toString"), "ar")).toBeUndefined()
    })
})

const state = { session: null as any }
vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))

describe("the handler", () => {
    const call = async (headers: Record<string, string>, thrown: Error) => {
        const { withStandardHandler } = await import("@/lib/api-utils")
        state.session = { user: withGrants({ id: "u", role: "EMPLOYEE", companyId: "c1" }) }
        const route = withStandardHandler(async () => { throw thrown })
        return route(new Request("https://nizmo.test/api/day-off-requests", { method: "POST", headers }))
    }

    it("answers an Arabic page's refusal in Arabic, with the same status and code", async () => {
        const res = await call({ cookie: "NEXT_LOCALE=ar" }, new Error("OVERLAPPING_REQUEST"))
        expect(res.status).toBe(409)
        expect(await res.json()).toMatchObject({ error: "لديك طلب إجازة لهذا اليوم بالفعل.", code: "OVERLAPPING_REQUEST" })
    })

    it("and an English page's in English", async () => {
        const res = await call({ cookie: "NEXT_LOCALE=en", "accept-language": "ar" }, new Error("OVERLAPPING_REQUEST"))
        expect(await res.json()).toMatchObject({ error: "You already have a leave request for that day.", code: "OVERLAPPING_REQUEST" })
    })

    it("asks an Arabic page to confirm it's them in Arabic", async () => {
        const { StepUpError } = await import("@/lib/step-up")
        const { STEP_UP_AR } = await import("@/lib/api-utils")
        const step = await (await call({ cookie: "NEXT_LOCALE=ar" }, new StepUpError("STEP_UP_REQUIRED", 60))).json()
        expect(step).toMatchObject({ error: STEP_UP_AR.STEP_UP_REQUIRED, code: "STEP_UP_REQUIRED", minutes: 60 })
        const enrol = await (await call({ "accept-language": "ar-EG" }, new StepUpError("MFA_ENROL_REQUIRED", 60))).json()
        expect(enrol).toMatchObject({ error: STEP_UP_AR.MFA_ENROL_REQUIRED, code: "MFA_ENROL_REQUIRED" })
        const english = await (await call({}, new StepUpError("STEP_UP_REQUIRED", 60))).json()
        expect(english.error).toBe("Confirm it's you with your authenticator code.")
        expect(Object.values(STEP_UP_AR).every(s => s.startsWith("يُرجى") || s.includes("يُرجى"))).toBe(true)
    })
})

describe("the routes that say a refusal themselves", () => {
    // Each reads the page's language from its request, as the handler does.
    it.each([
        ["app/api/invitation/route.ts", /knownRefusal\(error, requestLocale\(req\)\)/],
        ["app/api/invitation/password/route.ts", /knownRefusal\(error, requestLocale\(req\)\)/],
        ["app/api/tasks/[id]/delete/route.ts", /refusalIn\('TASK_HAS_PAID_COSTS', requestLocale\(req\)\)[\s\S]*refusalIn\('TASK_HAS_CHARGES', requestLocale\(req\)\)/],
        ["app/api/tasks/payment/bulk/route.ts", /refusalIn\(code, requestLocale\(req\)\)/],
        ["app/api/tasks/bulk/route.ts", /refusalIn\(refused\[1\], requestLocale\(req\)\)/],
    ])("%s", (path, said) => {
        const src = readFileSync(path, "utf8")
        expect(src).toMatch(said)
        expect(src).not.toMatch(/KNOWN_REFUSALS(?:\.[A-Z_]+|\[[^\]]+\])\.message/)
    })
})

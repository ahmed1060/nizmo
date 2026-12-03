import { describe, it, expect, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import ts from "typescript"
import { withGrants } from "./permissions/test-actors"
import { SENTENCES_AR, SENTENCE_SHAPES_AR } from "./api-sentences-ar"
import { sentenceIn } from "./api-errors"
import { sentenceOf } from "./server-sentence"

/**
 * The routes' own sentences in the page's language (LATER_CHANGES_PLAN.md
 * §7.29, step 2). A route that refuses in its own words, "Company not found"
 * or "Deadline must be at least 3 hours from now", is answered in Arabic on an
 * Arabic page, by the standard handler, from the sentence it wrote.
 */

/** What the server writes itself, read from the code as it is: ApiResponse's refusals, `{ error }` in a JSON answer, and a refusal object's `message`. */
function sentencesWritten() {
    const files: string[] = []
    const walk = (dir: string) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
            const p = join(dir, e.name)
            // The agents' routes stay in English: a sync program reads them, not a person.
            if (e.isDirectory()) { if (!["node_modules", "agent"].includes(e.name)) walk(p) }
            else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) files.push(p)
        }
    }
    walk("app/api"); walk("lib")
    const literal = new Map<string, string>(), shaped: string[] = []
    const METHODS = new Set(["badRequest", "forbidden", "notFound", "error", "unauthorized", "refused"])
    for (const file of files) {
        const src = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)
        const at = (n: ts.Node) => `${relative(".", file)}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`
        const take = (n: ts.Node | undefined) => {
            if (!n) return
            if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) { if (!literal.has(n.text)) literal.set(n.text, at(n)) }
            else if (ts.isTemplateExpression(n)) shaped.push(`${at(n)} ${n.getText()}`)
        }
        const visit = (n: ts.Node): void => {
            if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)
                && n.expression.expression.getText() === "ApiResponse" && METHODS.has(n.expression.name.text))
                take(n.expression.name.text === "refused" ? n.arguments[1] : n.arguments[0])
            if (ts.isCallExpression(n) && n.expression.getText() === "NextResponse.json" && n.arguments[0] && ts.isObjectLiteralExpression(n.arguments[0]))
                for (const p of n.arguments[0].properties) if (ts.isPropertyAssignment(p) && p.name.getText() === "error") take(p.initializer)
            if (ts.isObjectLiteralExpression(n)) {
                const names = n.properties.filter(ts.isPropertyAssignment).map(p => p.name.getText())
                if (names.includes("message") && (names.includes("code") || names.includes("reason")))
                    for (const p of n.properties) if (ts.isPropertyAssignment(p) && p.name.getText() === "message") take(p.initializer)
            }
            ts.forEachChild(n, visit)
        }
        visit(src)
    }
    return { literal, shaped }
}

const written = sentencesWritten()
const sentences = Object.keys(SENTENCES_AR)
// Office addresses and colour codes keep their Latin digits, as the fields they're typed into do.
const KEPT = /\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?|#[0-9a-f]{6}\b/gi
const DIGITS: Record<string, string> = { "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9" }
const numbers = (s: string) => (s.replace(KEPT, "").replace(/[٠-٩]/g, d => DIGITS[d]).replace(/(\d)[,٬](?=\d{3})/g, "$1").match(/\d+/g) ?? []).sort()

describe("each sentence a route writes", () => {
    it("has its Arabic", () => {
        expect(written.literal.size).toBeGreaterThan(300)
        expect([...written.literal].filter(([s]) => !Object.hasOwn(SENTENCES_AR, s)).map(([s, at]) => `${at} ${s}`)).toEqual([])
    })

    it("and its Arabic is for a sentence a route still writes, or a default ApiResponse gives", () => {
        const defaults = ["Unauthorized", "Forbidden", "Not Found"]
        expect(sentences.filter(s => !written.literal.has(s) && !defaults.includes(s))).toEqual([])
    })

    it("each sentence built from a value has a shape that says it in Arabic", () => {
        // The sites, as the code writes them; each shape names the site it's for.
        const sites = written.shaped.map(s => s.split(" ")[0])
        const covered = new Set(SENTENCE_SHAPES_AR.flatMap(shape => shape.sites))
        expect(sites.filter(site => !covered.has(site.replace(/:\d+$/, "")))).toEqual([])
    })
})

describe("the Arabic", () => {
    it("writes its numbers in Arabic digits, an office address or a colour code aside", () => {
        expect(sentences.filter(s => /[0-9]/.test(SENTENCES_AR[s].replace(KEPT, "")))).toEqual([])
    })

    it("says the same numbers as the English", () => {
        expect(sentences.filter(s => numbers(SENTENCES_AR[s]).join() !== numbers(s).join())).toEqual([])
    })

    it("keeps in Latin letters only what the English names so", () => {
        const latin = (s: string) => SENTENCES_AR[s].replace(KEPT, "").match(/[A-Za-z_]+/g) ?? []
        expect(sentences.filter(s => latin(s).some(w => !s.includes(w)))).toEqual([])
    })

    it("asks no one in the masculine: «يُرجى» and a verbal noun", () => {
        // The app's rule (DESIGN.md §3.4, lib/arabic-neutral.test.ts), as the shared refusals' (step 1).
        const masculine = /(^|[\s،.:—(«])(?:و|ف)?(اختر|ابحث|حاول|أدخل|ادخل|اكتب|حدد|حدّد|أضف|اذكر|اترك|الصق|ألصق|استخدم|انتقل|تحقق|اطلب|راجع|أعد|افتح|أغلق|أرفق|اقرأ|وافق|التقط|ضع|اجعل|سمّ|أكّد|أكد|امسح|احذف|انقل|استعد|أوقف|شغّل|أرسل|ارفع|احفظ|قسّم|اعتمد|انقر|اضغط)(?:ه|ها|هم)?(?=[\s،.:—)»؟!…]|$)/
        expect(sentences.filter(s => masculine.test(SENTENCES_AR[s]))).toEqual([])
        expect(sentences.filter(s => SENTENCES_AR[s].includes("يرجى"))).toEqual([])
        expect(SENTENCES_AR["Send the file as a form upload."]).toBe("يُرجى إرسال الملف كرفع من نموذج.")
    })

    it("never says «نحن»: the app doesn't speak as a we", () => {
        const all = [...Object.values(SENTENCES_AR), ...SENTENCE_SHAPES_AR.flatMap(s => s.arabic ? [s.arabic(["X", "Y"])] : [])]
        expect(all.filter(a => /(^|\s)(نحن|لدينا|تمكّنا|نستطيع)(\s|$)/.test(a))).toEqual([])
    })
})

describe("a sentence built from a value", () => {
    it("is said in Arabic with the value in it, its digits in Arabic", () => {
        expect(sentenceIn("Leave can be asked for from 2026-12-01 to 2027-01-31.", "ar")).toBe("يمكن طلب الإجازة من ٢٠٢٦-١٢-٠١ إلى ٢٠٢٧-٠١-٣١.")
        expect(sentenceIn("This month can be approved from 2026-12-26, once its payroll closes.", "ar")).toBe("يمكن اعتماد هذا الشهر من ٢٠٢٦-١٢-٢٦، بعد إغلاق كشف رواتبه.")
    })

    it("keeps a reference as it is, so an Admin reads out what the log has", () => {
        const said = sentenceIn("We couldn't complete that action. Please try again — if it keeps happening, share this reference with your admin: ERR-7Q2K9", "ar")
        expect(said).toContain("ERR-7Q2K9")
        expect(said).toContain("يُرجى")
    })

    it("and only its own shape: a sentence that merely starts the same stays as it is", () => {
        expect(sentenceIn("Leave can be asked for from 2026-12-01 to 2027-01-31. And more.", "ar")).toBe("Leave can be asked for from 2026-12-01 to 2027-01-31. And more.")
    })
})

describe("the sentence chosen", () => {
    it("is the Arabic on an Arabic page, the English otherwise, and an unknown one as it came", () => {
        expect(sentenceIn("Company not found", "ar")).toBe("الشركة غير موجودة.")
        expect(sentenceIn("Company not found", "en")).toBe("Company not found")
        expect(sentenceIn("Something no route says", "ar")).toBe("Something no route says")
        expect(sentenceIn("toString", "ar")).toBe("toString")
    })
})

const state = { session: null as any }
vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))

describe("the handler", () => {
    const call = async (headers: Record<string, string>, answer: () => Response, session: any = { user: withGrants({ id: "u", role: "EMPLOYEE", companyId: "c1" }) }) => {
        const { withStandardHandler } = await import("@/lib/api-utils")
        state.session = session
        const route = withStandardHandler(async () => answer() as any)
        return route(new Request("https://nizmo.test/api/clients", { method: "GET", headers }))
    }

    it("answers a route's own refusal in Arabic on an Arabic page, with all else it carries", async () => {
        const { ApiResponse } = await import("@/lib/api-response")
        const res = await call({ cookie: "NEXT_LOCALE=ar" }, () => ApiResponse.refused(400, "Invalid or expired code", "CODE_WRONG", { left: 2 }))
        expect(res.status).toBe(400)
        expect(await res.json()).toEqual({ success: false, error: "الرمز غير صالح أو انتهت صلاحيته.", english: "Invalid or expired code", code: "CODE_WRONG", left: 2 })
    })

    it("keeps the details a form reads under its fields", async () => {
        const { ApiResponse } = await import("@/lib/api-response")
        const res = await call({ "accept-language": "ar-EG" }, () => ApiResponse.badRequest("Validation Error", { name: { _errors: ["Required"] } }))
        expect(await res.json()).toEqual({ success: false, error: "بعض الحقول غير صحيحة.", english: "Validation Error", details: { name: { _errors: ["Required"] } } })
    })

    it("and in English on an English page", async () => {
        const { ApiResponse } = await import("@/lib/api-response")
        const res = await call({ cookie: "NEXT_LOCALE=en", "accept-language": "ar" }, () => ApiResponse.notFound("Company not found"))
        expect(res.status).toBe(404)
        expect((await res.json()).error).toBe("Company not found")
    })

    it("leaves an answer that isn't a refusal as it is", async () => {
        const { ApiResponse } = await import("@/lib/api-response")
        const ok = await call({ cookie: "NEXT_LOCALE=ar" }, () => ApiResponse.success({ error: "Company not found" }))
        expect(await ok.json()).toEqual({ success: true, data: { error: "Company not found" } })
        // A 200 that names an error at its top: what an import says of each row, say. Not a refusal, so as it is.
        const { NextResponse } = await import("next/server")
        const done = await call({ cookie: "NEXT_LOCALE=ar" }, () => NextResponse.json({ created: 2, error: "Company not found" }))
        expect((await done.json()).error).toBe("Company not found")
        // Text that reads as JSON, sent as text: a file's contents, say, not a refusal.
        const text = JSON.stringify({ error: "Company not found" })
        const file = await call({ cookie: "NEXT_LOCALE=ar" }, () => new Response(text, { status: 404, headers: { "content-type": "text/plain" } }))
        expect(await file.text()).toBe(text)
    })

    it("keeps the headers a refusal is sent with, but not its old length", async () => {
        const { NextResponse } = await import("next/server")
        const res = await call({ cookie: "NEXT_LOCALE=ar" }, () => NextResponse.json({ error: "Company not found" }, { status: 404, headers: { "Retry-After": "60", "Content-Length": "31" } }))
        expect(res.headers.get("retry-after")).toBe("60")
        expect(res.headers.get("content-type")).toContain("application/json")
        expect(res.headers.get("content-length")).toBeNull()
    })

    it("says the handler's own refusals in Arabic too: signed out", async () => {
        const res = await call({ cookie: "NEXT_LOCALE=ar" }, () => new Response(), null)
        expect(res.status).toBe(401)
        expect((await res.json()).error).toBe(SENTENCES_AR.Unauthorized)
    })
})

describe("a screen that says a refusal in its own words", () => {
    it("reads the sentence as the route wrote it, on an Arabic page too", () => {
        expect(sentenceOf({ error: "مستخدم بالفعل.", english: "Username in use" })).toBe("Username in use")
        expect(sentenceOf({ error: "Username in use" })).toBe("Username in use")
        expect(sentenceOf("Username in use")).toBe("Username in use")
        expect(sentenceOf({ error: 7 })).toBeUndefined()
        expect(sentenceOf(null)).toBeUndefined()
    })

    it("compares no sentence but through sentenceOf: the server's may now be Arabic", () => {
        // Every comparison with a sentence the server says, outside the routes, in a file that reads it as written.
        const said = new Set(sentences)
        const compared = /(===|!==|==)\s*(['"`])(.+?)\2|\.(endsWith|startsWith|includes)\((['"`])(.+?)\5\)/g
        const files: string[] = []
        const walk = (dir: string) => {
            for (const e of readdirSync(dir, { withFileTypes: true })) {
                const p = join(dir, e.name)
                if (e.isDirectory()) { if (e.name !== "node_modules" && p !== join("app", "api")) walk(p) }
                else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !e.name.startsWith("api-sentences-ar")) files.push(p)
            }
        }
        for (const dir of ["components", "app", "lib", "hooks"]) { try { walk(dir) } catch { /* not every one is there */ } }
        const unread = files.filter(file => {
            const src = readFileSync(file, "utf8")
            const comparing = [...src.matchAll(compared)].some(m => m[3] ? said.has(m[3]) : (/\s/.test(m[6]) && sentences.some(s => s.includes(m[6]))))
            return comparing && !src.includes("sentenceOf(")
        })
        expect(unread).toEqual([])
    })
})

describe("the routes the handler doesn't wrap, that people reach", () => {
    it.each([
        "app/api/auth/forgot-password/request/route.ts",
        "app/api/auth/forgot-password/confirm/route.ts",
        "app/api/invitation/route.ts",
        "app/api/invitation/password/route.ts",
    ])("%s answers in the page's language", path => {
        expect(readFileSync(path, "utf8")).toMatch(/export const POST = withPageLanguage\(/)
    })
})

import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { en } from "@/lib/translations/en"

/**
 * A code's six boxes (components/ui/CodeBoxes.tsx; LATER_CHANGES_PLAN.md
 * §7.58): what each edit does to the boxes, when the code sends itself, and
 * what the boxes promise screen readers, phones and "reduce motion".
 */

vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: "en", t: (key: string) => en[key as keyof typeof en] ?? key }),
}))

const ui = await import("@/components/ui")
const { codeCells, codeComplete, digitsOf, typedInto, pastedInto, sendsItself, retypedDigit } = ui
const empty = codeCells("")
const field = { id: "code-id", "aria-describedby": "code-id-hint" }
const boxes = (props: Record<string, unknown> = {}) => renderToStaticMarkup(h(ui.CodeBoxes, { value: "", onChange: () => {}, field, ...props } as never))

describe("a code's digits", () => {
    it("are digits only, Arabic ones as a phone's Arabic keyboard types them", () => {
        expect(digitsOf("123 456")).toBe("123456")
        expect(digitsOf("١٢٣٤٥٦")).toBe("123456")
        expect(digitsOf("۱۲۳-۴۵۶")).toBe("123456")
        expect(digitsOf("a")).toBe("")
    })

    it("are six boxes, a gap where there's no digit", () => {
        expect(codeCells("12")).toEqual(["1", "2", "", "", "", ""])
        expect(codeCells("1234567")).toEqual(["1", "2", "3", "4", "5", "6"])
        expect(codeComplete(codeCells("123456"))).toBe(true)
        expect(codeComplete(["1", "2", "", "4", "5", "6"])).toBe(false)
    })
})

describe("typing in a box", () => {
    it("puts one digit in the box and moves on, to the last box at most", () => {
        expect(typedInto(empty, 0, "7")).toEqual({ cells: ["7", "", "", "", "", ""], next: 1 })
        expect(typedInto(codeCells("12345"), 5, "6")).toEqual({ cells: codeCells("123456"), next: 5 })
    })

    it("takes the digit typed over the one there, either side of it", () => {
        expect(typedInto(codeCells("123456"), 2, "39").cells[2]).toBe("9")
        expect(typedInto(codeCells("123456"), 2, "93").cells[2]).toBe("9")
    })

    it("empties the box on Delete and stays, and ignores what isn't a digit", () => {
        expect(typedInto(codeCells("123456"), 3, "")).toEqual({ cells: ["1", "2", "3", "", "5", "6"], next: null })
        expect(typedInto(empty, 0, "x")).toEqual({ cells: empty, next: null })
    })

    it("fills every box from a code the phone fills in, after what was there", () => {
        expect(typedInto(codeCells("9"), 0, "9654321")).toEqual({ cells: codeCells("654321"), next: 5 })
        expect(typedInto(empty, 0, "654321")).toEqual({ cells: codeCells("654321"), next: 5 })
    })

    it("spreads a few digits typed at once from that box on", () => {
        expect(typedInto(empty, 2, "345")).toEqual({ cells: ["", "", "3", "4", "5", ""], next: 5 })
    })
})

describe("pasting into a box", () => {
    it("fills every box with a whole code, whichever box, spaced or in Arabic digits", () => {
        expect(pastedInto(empty, 3, "123 456")).toEqual({ cells: codeCells("123456"), next: 5 })
        expect(pastedInto(codeCells("999999"), 0, "١٢٣٤٥٦").cells).toEqual(codeCells("123456"))
    })

    it("fills from that box on with part of one, and changes nothing with no digits", () => {
        expect(pastedInto(empty, 1, "12")).toEqual({ cells: ["", "1", "2", "", "", ""], next: 3 })
        expect(pastedInto(codeCells("12"), 0, "abc")).toEqual({ cells: codeCells("12"), next: null })
    })
})

describe("sending the code by itself", () => {
    const full = codeCells("123456")
    it("sends once the last empty box is filled, wherever it is", () => {
        expect(sendsItself(codeCells("12345"), full, 5, false)).toBe(true)
        expect(sendsItself(["1", "2", "", "4", "5", "6"], full, 2, false)).toBe(true)
    })

    it("sends a whole code pasted or filled in, and the last box typed over", () => {
        expect(sendsItself(full, full, 0, true)).toBe(true)
        expect(sendsItself(full, full, 5, false)).toBe(true)
    })

    it("waits for Verify when a digit is put right in the middle of a full code, or the code isn't whole", () => {
        expect(sendsItself(full, full, 2, false)).toBe(false)
        expect(sendsItself(empty, codeCells("1"), 0, false)).toBe(false)
    })

    it("sends through the form, as Verify does, once the page has the new code", () => {
        const src = readFileSync("components/ui/CodeBoxes.tsx", "utf8")
        expect(src).toMatch(/useEffect\(\(\) => \{\s*if \(!sendNext\.current\) return[^]*form\.requestSubmit\(\)/)
        expect(src).toContain("sendNext.current = autoSend && sendsItself(cells, next.cells, at, whole)")
        // The same whole code pasted again after a wrong try is sent again,
        // and an edit that doesn't send leaves nothing waiting to send.
        expect(src).toContain("if (sendNext.current) setSendAsks(n => n + 1)")
        expect(src).toContain("}, [value, locked, sendAsks])")
        expect(src).toMatch(/e\.key === 'Backspace'[^]*?sendNext\.current = false/)
    })

    it("moves on, and sends a full code, when a key types again the digit a box already shows", () => {
        // The box's text doesn't change, so no change comes from the browser.
        expect(retypedDigit(full, 0, "1")).toBe("1")
        expect(retypedDigit(full, 5, "٦")).toBe("6")
        expect(retypedDigit(full, 0, "2")).toBeNull()
        expect(retypedDigit(empty, 0, "1")).toBeNull()
        expect(retypedDigit(full, 0, "Enter")).toBeNull()
        expect(sendsItself(full, typedInto(full, 5, "6").cells, 5, false)).toBe(true)
        const src = readFileSync("components/ui/CodeBoxes.tsx", "utf8")
        expect(src).toMatch(/retypedDigit\(cells, i, e\.key\)\s*if \(again\) \{\s*e\.preventDefault\(\)\s*apply\(typedInto\(cells, i, again\), i, false\)/)
    })
})

describe("the boxes", () => {
    it("are six, left to right, the first labelled by its field and the phone's place for the code", () => {
        const html = boxes({ name: "code", autoFocus: true, value: "12" })
        expect(html.match(/<input /g)).toHaveLength(6)
        expect(html).toContain('<div dir="ltr" class="ui-code-row">')
        const first = html.match(/<input [^>]*>/)?.[0] ?? ""
        for (const attr of ['id="code-id"', 'name="code"', 'inputMode="numeric"', 'autoComplete="one-time-code"', 'aria-describedby="code-id-hint"', 'autofocus=""', 'value="1"']) expect(first, attr).toContain(attr)
        expect(first).not.toContain("aria-label")
        expect(html).toContain('aria-label="Digit 2 of 6"')
        expect(html).toContain('aria-label="Digit 6 of 6"')
        expect(html.match(/autoComplete="off"/g)).toHaveLength(5)
        expect(html.match(/class="ui-code-box is-filled"/g)).toHaveLength(2)
    })

    it("are all marked wrong with the field's error, and rise in turn, unchangeable, while checked", () => {
        expect(renderToStaticMarkup(h(ui.CodeBoxes, { value: "", onChange: () => {}, field: { id: "x", "aria-invalid": true } } as never)).match(/aria-invalid="true"/g)).toHaveLength(6)
        const checking = boxes({ value: "123456", checking: true })
        expect(checking).toContain('class="ui-code-row is-checking" aria-busy="true"')
        expect(checking.match(/readOnly=""/g)).toHaveLength(6)
    })

    it("turn green with a check, said to screen readers, once right", () => {
        const html = boxes({ value: "123456", verified: true })
        expect(html).toContain('class="ui-code-row is-verified"')
        expect(html).toContain(`<p class="ui-code-verified" role="status">`)
        expect(html).toContain(`${en.code_verified}</p>`)
        expect(boxes()).not.toContain("ui-code-verified")
    })

    it("are said in Arabic too", async () => {
        const { ar } = await import("@/lib/translations/ar")
        expect(ar.code_digit).toContain("{n}")
        expect(ar.code_digit).toContain("{total}")
        expect(ar.code_verified).toBe("تم التحقق")
    })

    it("keep their colours and drop their movement with \"reduce motion\"", () => {
        const css = readFileSync("components/ui/ui.css", "utf8")
        // In the motion's own block at the end, with the rest of it.
        const reduce = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"), css.indexOf("/* end of the motion */"))
        for (const selector of [".ui-code-box.is-filled", ".ui-code-row.is-checking .ui-code-box", ".ui-code-row.is-verified .ui-code-box", ".ui-code-row.ui-code-shake-0"]) expect(reduce, selector).toContain(selector)
        expect(reduce).toMatch(/animation: none;\s*transition: none;/)
    })
})

describe("every code Nizmo asks for", () => {
    it("is asked in the six boxes, sent by itself but where the new password follows it", () => {
        for (const file of ["components/sign-in/CodeStep.tsx", "components/StepUpInterceptor.tsx", "components/security/MfaSection.tsx", "components/security/EmailSection.tsx", "components/sign-in/ResetPassword.tsx"]) {
            const src = readFileSync(file, "utf8")
            expect(src, file).toContain("<CodeBoxes field={p}")
            expect(src, file).not.toContain('autoComplete="one-time-code"')
        }
        expect(readFileSync("components/sign-in/ResetPassword.tsx", "utf8")).toContain("autoSend={false}")
    })
})

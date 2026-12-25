import { describe, it, expect } from "vitest"
import { taxNumberKey, taxNumberTyped } from "./tax-number"
import { createClientSchema, updateClientSchema } from "./validations/client.schema"

describe("a client's tax number", () => {
    it("is compared by its digits, without the zeros at its start", () => {
        expect(taxNumberKey("001-002-030")).toBe("1002030")
        expect(taxNumberKey(" 100 200 301 ")).toBe("100200301")
        expect(taxNumberKey("0100")).toBe(taxNumberKey("100"))
    })

    it("is read in Arabic digits too, and kept in Latin ones as it was typed", () => {
        expect(taxNumberKey("١٠٠٢٠٠٣٠١")).toBe("100200301")
        expect(taxNumberKey("۱۰۰۲۰۰۳۰۱")).toBe("100200301")
        expect(taxNumberTyped(" ١٠٠-٢٠٠-٣٠١ ")).toBe("100-200-301")
        expect(taxNumberTyped("0100")).toBe("0100")
    })

    it("can't be empty, zeros alone, letters, or longer than 20 digits", () => {
        for (const typed of ["", "  ", "000", "12a", "1".repeat(21)]) expect(taxNumberKey(typed), typed).toBeNull()
        expect(taxNumberKey("1".repeat(20))).toBe("1".repeat(20))
    })
})

describe("a client's tax number, as its form sends it", () => {
    const id = { id: "c" }
    it("may be left out, or emptied to take it away", () => {
        expect(updateClientSchema.parse(id)).toEqual(id)
        expect(updateClientSchema.parse({ ...id, taxNumber: "" }).taxNumber).toBe("")
        expect(updateClientSchema.parse({ ...id, taxNumber: "٠٠١-٢" }).taxNumber).toBe("001-2")
    })

    it("is refused under its own field where it can't be one", () => {
        for (const schema of [createClientSchema, updateClientSchema]) {
            const refused = schema.safeParse({ ...id, taxNumber: "12a" })
            expect(refused.error!.issues.filter(i => i.path[0] === "taxNumber").map(i => i.message)).toEqual(["Not a tax number"])
        }
    })
})

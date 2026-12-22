import { describe, expect, it } from "vitest"
import { daysParam } from "@/lib/portal-document"
import { noticeDate, noticeNumber, renderNotice } from "@/lib/notice"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"

// A shared document's expiry notice counts its days in each language's own forms (PR 570's review).
const said = (language: "en" | "ar", days: number) => {
    const words = language === "ar" ? ar : en
    return renderNotice(
        { key: "notice_portal_document_expiring", params: { record: "Licence", days: daysParam(days) } },
        key => words[key], noticeDate(language), undefined, noticeNumber(language),
    )
}

describe("a shared document's days left", () => {
    it("reads right in English", () => {
        expect(said("en", 1)).toBe('"Licence" expires in 1 day.')
        expect(said("en", 2)).toBe('"Licence" expires in 2 days.')
        expect(said("en", 30)).toBe('"Licence" expires in 30 days.')
    })

    it("reads right in Arabic, in Arabic digits", () => {
        expect(said("ar", 1)).toBe("المتبقي على انتهاء «Licence»: يوم واحد.")
        expect(said("ar", 2)).toBe("المتبقي على انتهاء «Licence»: يومان.")
        expect(said("ar", 5)).toBe("المتبقي على انتهاء «Licence»: ٥ أيام.")
        expect(said("ar", 30)).toBe("المتبقي على انتهاء «Licence»: ٣٠ يومًا.")
    })
})

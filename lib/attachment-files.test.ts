import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { attachmentsIn, checkAttachments } from "./attachment-files"

/** What a task or an obligation may carry (LATER_CHANGES_PLAN.md §7.77): only files uploaded here, for its company's work. */

const STORED = "https://abc.supabase.co/storage/v1/object/public/app-assets/"
const file = (path: string, name = "Totals.pdf") => ({ url: STORED + path, name })

const before = process.env.NEXT_PUBLIC_SUPABASE_URL
beforeAll(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = "https://abc.supabase.co" })
afterAll(() => { if (before === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = before })

describe("the files a task or an obligation holds", () => {
    it("whichever way they were saved", () => {
        const a = file("c1/misc/1-a.pdf")
        expect(attachmentsIn([a])).toEqual([a])
        expect(attachmentsIn(JSON.stringify([a]))).toEqual([a])
        expect(attachmentsIn(a)).toEqual([a])
        expect(attachmentsIn([a.url])).toEqual([{ url: a.url }])
        expect(attachmentsIn(a.url)).toEqual([{ url: a.url }])
        for (const none of [null, undefined, "", [], [null, {}, 4, { url: 5 }]]) expect(attachmentsIn(none)).toEqual([])
    })
})

describe("what may be attached", () => {
    const refused = (...args: Parameters<typeof checkAttachments>) => expect(() => checkAttachments(...args), JSON.stringify(args)).toThrow("ATTACHMENT_INVALID")

    it("a file uploaded here for this company's work, sent as an address, an object, or a string of either", () => {
        const a = file("c1/misc/1-a.pdf")
        for (const sent of [[a], [a.url], JSON.stringify([a]), a, [], null, undefined]) expect(() => checkAttachments(sent, "c1", false)).not.toThrow()
    })

    it("not a link to another site, another company's file, another folder's, or nothing that names a file", () => {
        for (const sent of [["https://elsewhere.example/a.pdf"], ["javascript:alert(1)"], [file("c2/misc/1-a.pdf")], [file("c1/records/1-a.pdf")], [file("c1/receipts/1-a.jpg")], [file("c1/misc/../records/1-a.pdf")], [{ name: "a.pdf" }], [null], "not a list"]) refused(sent, "c1", false)
        // One wrong among several refuses them all.
        refused([file("c1/misc/1-a.pdf"), "https://elsewhere.example/a.pdf"], "c1", false)
    })

    it("a Super Admin's own upload, by one alone", () => {
        const theirs = [file("platform/misc/1-a.pdf")]
        expect(() => checkAttachments(theirs, "c1", true)).not.toThrow()
        refused(theirs, "c1", false)
    })

    it("one it already has stays, whoever saves it and wherever it's from", () => {
        const had = [file("platform/misc/1-a.pdf"), "https://elsewhere.example/old.pdf"]
        expect(() => checkAttachments(had, "c1", false, had)).not.toThrow()
        expect(() => checkAttachments(had, "c1", false, JSON.stringify(had))).not.toThrow()
        refused([...had, "https://elsewhere.example/new.pdf"], "c1", false, had)
    })
})

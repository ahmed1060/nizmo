import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"

/**
 * Editing a record from the Records page, where the form fetches the record's
 * client's sections to move it to another (CLIENTS_PLAN.md §0.2). When that
 * request failed, the list fell back to the record's own section alone: the
 * form looked loaded and saved, with no way to move the record and nothing
 * to say why (Codex on #82). It now says the sections didn't load, with Try
 * again, as adding a record there does.
 */

const sections = { failing: true }
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => key === "records_section_with_kind" ? "{section}, {kind}" : key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
// Drawn in place: the real one waits to be mounted in a browser.
vi.mock("@/components/ui/Dialog", () => ({
    Dialog: ({ title, children, actions }: any) => h("div", null, h("h2", null, title), children, actions),
    DialogActions: ({ children }: any) => h("div", null, children),
}))
vi.mock("swr", () => ({
    default: (key: string | null) => {
        if (key?.startsWith("/api/records/sections?clientId=v1")) {
            return sections.failing
                ? { data: undefined, error: new Error("Request failed"), isValidating: false, mutate: async () => {} }
                : { data: { data: { sections: [{ id: "s1", title: "Licences", kind: "DOCUMENTS", records: 1 }, { id: "s2", title: "Contracts", kind: "DOCUMENTS", records: 0 }, { id: "s3", title: "Notes", kind: "TEXT", records: 0 }] } }, error: undefined, isValidating: false, mutate: async () => {} }
        }
        return { data: undefined, error: undefined, isLoading: false, isValidating: false, mutate: async () => {} }
    },
}))

const record = {
    id: "r1", content: "Trade licence", files: [], expiryDate: null, expiry: null, reminderDays: null,
    createdAt: "2026-10-01T09:00:00Z", lastEditedAt: null, createdBy: null, lastEditedBy: null,
    createdBySuperAdmin: false, lastEditedBySuperAdmin: false,
    earlierFiles: [], renewal: null, renewalRequestId: null, clientArchived: false,
    section: { id: "s1", title: "Licences", kind: "DOCUMENTS" as const }, client: { id: "v1", name: "Acme" },
}

async function editOnRecordsPage() {
    const { default: RecordForm } = await import("@/components/records/RecordForm")
    // As the Records page opens it: the record's client, and no sections handed in.
    return renderToStaticMarkup(h(RecordForm, { open: true, onClose: () => {}, clientId: "v1", record, onSaved: () => {} }))
}

describe("editing a record from the Records page", () => {
    it("says when its client's sections didn't load, with Try again, and waits for them", async () => {
        sections.failing = true
        const html = await editOnRecordsPage()
        expect(html).toContain("records_sections_failed")
        expect(html).toContain("try_again")
        expect(html).toMatch(/<button type="submit"[^>]*disabled=""/)
    })

    it("offers the client's other sections once they load", async () => {
        sections.failing = false
        const html = await editOnRecordsPage()
        expect(html).not.toContain("records_sections_failed")
        expect(html).toContain(">Contracts, records_kind_DOCUMENTS</option>")
        expect(html).not.toMatch(/<button type="submit"[^>]*disabled=""/)
    })

    it("offers text records only to a record with no file, and asks for files only among documents (CLIENTS_PLAN.md §9.1)", async () => {
        sections.failing = false
        const { default: RecordForm } = await import("@/components/records/RecordForm")
        const edit = (more: object) => renderToStaticMarkup(h(RecordForm, { open: true, onClose: () => {}, clientId: "v1", record: { ...record, ...more }, onSaved: () => {} }))
        const document = edit({ files: [{ url: "https://x/a.pdf", name: "a.pdf", size: 1 }] })
        expect(document).not.toContain("Notes, records_kind_TEXT")
        expect(document).toContain("records_files_hint")
        expect(document).not.toContain("records_text_no_passwords")
        expect(edit({})).toContain("Notes, records_kind_TEXT")
        const text = edit({ section: { id: "s3", title: "Notes", kind: "TEXT" } })
        expect(text).not.toContain("records_files_hint")
        expect(text).toContain("records_text_no_passwords")
    })

    it("closes, as do viewing and deleting one, when a Super Admin picks another company", () => {
        // Each holds a record of the company before, which Save or Delete would still act on.
        const LIST = readFileSync("components/records/RecordsList.tsx", "utf8")
        expect(LIST).toContain("const companyId = linkedCompanyId || selectedCompanyId")
        // On one client's alone, the page lets go of it with the company, so the scope still changes (lib/lists-keep-their-place.test.ts).
        expect(LIST).toContain("const scope = ofClient ?? companyId")
        expect(LIST).toContain("useAdjustOnChange([scope], () => { setViewing(null); setEditing(null); setDeleting(null) })")
    })

    it("is opened with no sections, for the form to load them", () => {
        const LIST = readFileSync("components/records/RecordsList.tsx", "utf8")
        expect(LIST).not.toContain("editSections")
        expect(LIST).toMatch(/clientId=\{editing\?\.client\.id \?\? clientId\}[\s\S]*?sections=\{clientId \? sections : undefined\}\s*record=\{editing\}/)
    })
})

import { beforeAll, describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { CompanyAuditEntry, CompanyAuditList } from "./company-audit"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * A company's own audit log, as its people see it (ROLES_PLAN.md §3.2,
 * audit-view; mockup 3LuhZhPvRmxj7Sd9GSPVwN): who did what and when, each
 * item by its name, with no ID, no rollback and no company but theirs.
 */

type Loaded = { data?: unknown; error?: unknown; scope?: string }
const state = {
    locale: "ar" as "en" | "ar",
    viewer: { id: "u1", role: "ADMIN", companyId: "c1" } as Record<string, unknown>,
    grants: ["audit.view"],
    search: "",
    swr: {} as Record<string, Loaded>,
    keys: [] as (string | null)[],
}
vi.mock("@/lib/useCan", () => ({ useViewer: () => state.viewer, useCan: () => ({ can: (permission: string) => state.grants.includes(permission) }) }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(state.search), usePathname: () => "/dashboard/audit-logs", useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }) }))
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: state.locale, t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }),
}))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/useHydrated", () => ({ useHydrated: () => true }))
vi.mock("react-dom", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-dom")>()), createPortal: (node: unknown) => node }))
vi.mock("swr", () => ({
    default: (key: string | [string, string] | null) => {
        const url = Array.isArray(key) ? key[0] : key
        state.keys.push(url)
        const loaded: Loaded = url ? state.swr[url] ?? {} : {}
        const data = loaded.data === undefined ? undefined : Array.isArray(key) ? { scope: loaded.scope ?? key[1], url, body: loaded.data } : loaded.data
        return { error: undefined, isValidating: false, mutate: async () => {}, ...loaded, data }
    },
}))

const LIST = "/api/audit-logs?page=1&limit=20"
const entry = (e: Partial<CompanyAuditEntry> = {}): CompanyAuditEntry => ({
    id: "a1", action: "UPDATE_TASK_DETAILS", createdAt: "2026-12-31T11:12:00.000Z",
    item: { type: "TASK", name: "إقرار القيمة المضافة", href: "/dashboard/tasks/t1" }, by: { kind: "person", id: "u2", name: "هاني سمير", role: "TEAM_LEADER" },
    hidden: false, details: { days: 3 }, before: null, after: null, ...e,
})
const listed = (data: CompanyAuditEntry[], extra: Partial<CompanyAuditList> = {}) => ({
    data: { data: { data, total: data.length, page: 1, totalPages: 1, offered: { people: [{ id: "u2", name: "هاني سمير" }], doneBy: ["NIZMO", "SYSTEM"], items: ["TASK"], actions: ["UPDATE_TASK_DETAILS"] }, ...extra } },
})
async function render(swr: Record<string, Loaded>, options: { locale?: "en" | "ar"; grants?: string[]; search?: string } = {}) {
    Object.assign(state, { swr, keys: [], locale: options.locale ?? "ar", grants: options.grants ?? ["audit.view"], search: options.search ?? "" })
    vi.stubGlobal("document", { body: {} })
    try {
        return renderToStaticMarkup(h((await import("@/app/(dashboard)/dashboard/audit-logs/page")).default))
    } finally {
        vi.unstubAllGlobals()
    }
}
beforeAll(async () => { await import("@/app/(dashboard)/dashboard/audit-logs/page") }, 120000)

describe("a company's audit log", () => {
    it("opens for whoever's role has it, and asks only for their own company's", async () => {
        const html = await render({ [LIST]: listed([entry()]) })
        expect(html).toContain(`<h1 class="ui-page-title">${ar.audit_logs}</h1>`)
        expect(html).toContain(`<p class="ui-page-subtitle">${ar.audit_company_subtitle}</p>`)
        expect(state.keys).toEqual([LIST])
        const closed = await render({ [LIST]: listed([entry()]) }, { grants: [] })
        expect(closed).toContain(ar.access_denied_title)
        expect(state.keys).toEqual([])
    })

    it("lists when, what was done, what it was on by its name, who did it and what changed", async () => {
        const html = await render({ [LIST]: listed([entry()]) })
        for (const column of [ar.audit_when, ar.audit_what, ar.audit_item, ar.audit_by, ar.details]) expect(html, column).toContain(`<th scope="col">${column}</th>`)
        expect(html).not.toContain(`<th scope="col">${ar.clients_col_company}</th>`)
        expect(html).toContain(`<span class="ui-badge ui-badge-neutral">${ar.audit_action_UPDATE_TASK_DETAILS}</span>`)
        expect(html).toMatch(/<a [^>]*href="\/dashboard\/tasks\/t1"[^>]*><bdi>إقرار القيمة المضافة<\/bdi><\/a>/)
        expect(html).toContain(ar.audit_entity_TASK)
        expect(html).toContain('<span class="ui-nowrap">هاني سمير</span>')
        expect(html).toContain(ar.audit_value_TEAM_LEADER)
        expect(html).toContain(`${ar.audit_field_days}: `)
        expect(html).not.toContain(ar.rollback_button)
    })

    it("says the Super Admin's acts are the Nizmo team's, and the system's its own", async () => {
        const html = await render({ [LIST]: listed([entry({ by: { kind: "nizmo" } }), entry({ id: "a2", by: { kind: "system" } }), entry({ id: "a3", by: { kind: "client", name: null } })]) })
        expect(html).toContain(`<span class="ui-nowrap">${ar.audit_by_nizmo}</span>`)
        expect(html).toContain(ar.audit_by_automated)
        expect(html).toContain(`<span class="ui-nowrap">${ar.audit_by_client}</span>`)
        expect(html).not.toContain(ar.role_super_admin)
    })

    it("says that details are hidden, and names no item it wasn't told", async () => {
        const html = await render({ [LIST]: listed([entry({ hidden: true, details: null, item: { type: "TASK", name: null, href: null } })]) })
        // In the table and on the phone's card.
        expect(html.split(ar.audit_details_hidden)).toHaveLength(3)
        expect(html).not.toContain("null")
        expect(html).not.toContain('href="/dashboard/tasks')
    })

    it("offers only what the log has, and keeps what's picked in the address", async () => {
        const url = "/api/audit-logs?page=2&limit=20&search=vat&doneBy=NIZMO"
        const html = await render({ [url]: listed([], { total: 0, totalPages: 0 }) }, { search: "search=vat&doneBy=NIZMO&page=2" })
        expect(state.keys).toEqual([url])
        expect(html).toContain('value="vat"')
        expect(html).toContain(`<bdi class="ui-searchselect-value">${ar.audit_by_nizmo}</bdi>`)
        expect(html).toContain(`<option value="TASK">${ar.audit_entity_TASK}</option>`)
        expect(html).not.toContain(`<option value="PAYROLL">`)
        expect(html).toContain(`<p class="ui-empty-title">${ar.audit_none_match}</p>`)
    })

    it("says when it's loading, when it failed and when there's nothing yet, in either language", async () => {
        expect(await render({}, { locale: "en" })).toContain('role="status"')
        expect(await render({ [LIST]: { error: Object.assign(new Error("x"), { info: { error: "Down" } }) } }, { locale: "en" })).toContain("Down")
        // Asked again in another language and not loaded: the names kept are in the last one (Codex on PR 669).
        const kept = await render({ [LIST]: { ...listed([entry()]), scope: "ar//////", error: Object.assign(new Error("x"), { info: { error: "Down" } }) } }, { locale: "en" })
        expect(kept).toContain(en.audit_load_failed.replace("'", "&#x27;"))
        expect(kept).toContain(en.try_again)
        expect(kept).not.toContain("إقرار القيمة المضافة")
        expect(await render({ [LIST]: listed([]) }, { locale: "en" })).toContain(`<p class="ui-empty-title">${en.audit_none}</p>`)
    })
})

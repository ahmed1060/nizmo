import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"

vi.setConfig({ testTimeout: 120_000 })

/**
 * A search box in the lists of the filters with many options (UI_PLAN.md,
 * 2026-12-18): before the Nov 8 refactor a filter such as the employees one
 * had a box in its list that narrowed it as a name was typed, and it went
 * with that refactor. It's back for the filters picked on Dec 18 (the
 * people, clients, locations, cost and task names, roles, teams, sections,
 * actions and companies), and not for the ones with a few fixed options (a
 * status, the order, a kind).
 */

vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))

const ui = () => import("@/components/ui/SearchSelect")

describe("what's typed finds", () => {
    it("a name whatever its case, and anywhere in it", async () => {
        const { optionMatches } = await ui()
        expect(optionMatches("Noor Adel", "adel")).toBe(true)
        expect(optionMatches("Noor Adel", "OOR")).toBe(true)
        expect(optionMatches("Noor Adel", "amal")).toBe(false)
    })

    it("an Arabic name however its letters are written", async () => {
        const { optionMatches } = await ui()
        expect(optionMatches("أحمد حسام", "احمد")).toBe(true)
        expect(optionMatches("إيمان", "ايمان")).toBe(true)
        expect(optionMatches("مصطفى", "مصطفي")).toBe(true)
        expect(optionMatches("شركة الندى", "شركه")).toBe(true)
        expect(optionMatches("مُحَمَّد", "محمد")).toBe(true)
    })

    it("every option when nothing, or only spaces, is typed", async () => {
        const { optionMatches } = await ui()
        expect(optionMatches("Noor Adel", "")).toBe(true)
        expect(optionMatches("Noor Adel", "   ")).toBe(true)
    })

    it("the options of a group, leaving out a group none of whose options match", async () => {
        const { matchingOptions } = await ui()
        const options = [{ value: "", label: "Anyone" }]
        const groups = [
            { label: "Super Admins", options: [{ value: "a1", label: "Amal Farid" }] },
            { label: "People", options: [{ value: "p1", label: "Noor Adel" }, { value: "p2", label: "Nada Samir" }] },
        ]
        expect(matchingOptions(options, groups, "")).toEqual({ options, groups })
        expect(matchingOptions(options, groups, "na")).toEqual({
            options: [],
            groups: [{ label: "People", options: [{ value: "p2", label: "Nada Samir" }] }],
        })
    })
})

describe("the keys in the list", () => {
    const all = [true, true, true]

    it("go down and up, wrapping round at the ends", async () => {
        const { nextActive } = await ui()
        expect(nextActive("ArrowDown", 0, all)).toBe(1)
        expect(nextActive("ArrowDown", 2, all)).toBe(0)
        expect(nextActive("ArrowUp", 0, all)).toBe(2)
        expect(nextActive("ArrowUp", 2, all)).toBe(1)
    })

    it("start at the top going down, and at the bottom going up, from no option", async () => {
        const { nextActive } = await ui()
        expect(nextActive("ArrowDown", -1, all)).toBe(0)
        expect(nextActive("ArrowUp", -1, all)).toBe(2)
    })

    it("go to the first and the last with Home and End", async () => {
        const { nextActive } = await ui()
        expect(nextActive("Home", 1, all)).toBe(0)
        expect(nextActive("End", 1, all)).toBe(2)
    })

    it("step over an option that can't be picked", async () => {
        const { nextActive } = await ui()
        expect(nextActive("ArrowDown", 0, [true, false, true])).toBe(2)
        expect(nextActive("Home", 2, [false, true, true])).toBe(1)
        expect(nextActive("End", 0, [true, true, false])).toBe(1)
    })

    it("have nowhere to go when nothing can be picked", async () => {
        const { nextActive } = await ui()
        expect(nextActive("ArrowDown", -1, [])).toBe(-1)
        expect(nextActive("ArrowDown", 0, [false, false])).toBe(-1)
    })
})

describe("the filter, closed", () => {
    const draw = async (props: Record<string, unknown>) => {
        const { SearchSelect } = await ui()
        return renderToStaticMarkup(h(SearchSelect, {
            id: "f1", value: "c2", onValueChange: () => {},
            options: [{ value: "", label: "All clients" }, { value: "c1", label: "Delta" }, { value: "c2", label: "Nile" }],
            ...props,
        } as never))
    }

    it("shows what's picked on a button the Field's label names, with its list hidden", async () => {
        const html = await draw({})
        expect(html).toMatch(/<button[^>]*type="button"[^>]*id="f1"[^>]*role="combobox"[^>]*aria-expanded="false"/)
        expect(html).toContain('<bdi class="ui-searchselect-value">Nile</bdi>')
        expect(html).toMatch(/class="ui-searchselect-pop" hidden=""/)
    })

    it("shows the first option, the one that clears it, when what's picked isn't there", async () => {
        expect(await draw({ value: "gone" })).toContain('<bdi class="ui-searchselect-value">All clients</bdi>')
    })

    it("has a search box named in the language of the page, and marks what's picked", async () => {
        const html = await draw({})
        expect(html).toMatch(/<input[^>]*type="search"[^>]*placeholder="ui_search_options"[^>]*aria-label="ui_search_options"/)
        expect(html).toMatch(/role="option" aria-selected="true"[^>]*><bdi>Nile<\/bdi>/)
    })

    it("sends its value with a form only when it's given a name", async () => {
        expect(await draw({ name: "clientId" })).toContain('<input type="hidden" name="clientId" value="c2"/>')
        expect(await draw({})).not.toContain('type="hidden"')
    })
})

describe("the filters with a search box", () => {
    const src = (path: string) => readFileSync(path, "utf8")
    // A Field's control, the one whose value is `value`: a SearchSelect or a Select.
    const controlOf = (text: string, value: string) => {
        const at = text.indexOf(`value={${value}}`)
        expect(at, value).toBeGreaterThan(-1)
        const tag = text.lastIndexOf("<", at)
        return text.slice(tag + 1, text.indexOf(" ", tag))
    }
    const has = (path: string, values: string[]) => {
        const text = src(path)
        for (const v of values) expect(controlOf(text, v), `${path}: ${v}`).toBe("SearchSelect")
    }
    const hasNot = (path: string, values: string[]) => {
        const text = src(path)
        for (const v of values) expect(controlOf(text, v), `${path}: ${v}`).toBe("Select")
    }

    it("are the clients, locations, cost names and task names wherever they're shown", () => {
        has("components/filters/ExtraFilterSelects.tsx", ["f.value"])
    })

    it("are the person on Tasks, Fixed tasks, Costs and Requests, and on Expenses", () => {
        has("app/(dashboard)/dashboard/tasks/TasksClient.tsx", ["filters.employeeId"])
        has("app/(dashboard)/dashboard/obligations/ObligationsClient.tsx", ["filters.employeeId"])
        has("app/(dashboard)/dashboard/costs/CostsClient.tsx", ["filters.employeeId"])
        has("app/(dashboard)/dashboard/requests/RequestsClient.tsx", ["filters.employeeId"])
        expect(src("components/expenses/ExpensesTab.tsx")).toMatch(/<SearchSelect[^>]*icon={UserIcon}/)
    })

    it("are the client on Client dues and Locations, and the section on Records", () => {
        expect(src("components/charges/ChargesList.tsx")).toMatch(/<SearchSelect[^>]*clientId/)
        expect(src("components/locations/LocationsList.tsx")).toMatch(/<SearchSelect[^>]*forClient/)
        expect(src("components/records/RecordsList.tsx")).toMatch(/<SearchSelect[^>]*sectionId/)
    })

    it("are the role and the team on Employees, and not the status", () => {
        has("app/(dashboard)/dashboard/employees/page.tsx", ["role", "team"])
        hasNot("app/(dashboard)/dashboard/employees/page.tsx", ["status"])
    })

    it("are who and what on the Audit log, and not the item", () => {
        has("app/(dashboard)/dashboard/audit-logs/page.tsx", ["filters.performedById", "filters.action"])
        hasNot("app/(dashboard)/dashboard/audit-logs/page.tsx", ["filters.entityType"])
    })

    it("is the company on All users", () => {
        has("app/(dashboard)/dashboard/all-users/page.tsx", ["companyId"])
    })
})

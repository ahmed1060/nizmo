import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { createElement as h, Fragment } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { MapPinIcon, PlusIcon } from "@phosphor-icons/react/ssr"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"
import { dialogKeyDown } from "@/lib/focus-trap"

/**
 * The building blocks (DESIGN.md §5), rendered to HTML: what they promise
 * screen readers and keyboards, the right-to-left and token rules their
 * stylesheet keeps, and the small helpers behind them.
 */

let locale: "en" | "ar" = "en"
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale, t: (key: string) => (locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }),
}))

const ui = await import("@/components/ui")
const render = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)

beforeEach(() => { locale = "en" })

describe("the pager", () => {
    it("moves back to the last page there is when its page goes", () => {
        // The last person on page 4 deleted: three pages left.
        expect(ui.pageInRange(4, 3)).toBe(3)
        expect(ui.pageInRange(2, 3)).toBe(2)
        // Nothing left at all, or nothing loaded yet: page one.
        expect(ui.pageInRange(3, 0)).toBe(1)
        expect(ui.pageInRange(1, 0)).toBe(1)
    })

    it("offers every page when there are seven or fewer", () => {
        expect(ui.pageWindow(1, 1)).toEqual([1])
        expect(ui.pageWindow(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7])
    })

    it("keeps the first, the last and the current page's neighbours, and never more than seven", () => {
        expect(ui.pageWindow(1, 20)).toEqual([1, 2, 3, 4, null, 20])
        expect(ui.pageWindow(10, 20)).toEqual([1, null, 9, 10, 11, null, 20])
        expect(ui.pageWindow(20, 20)).toEqual([1, null, 17, 18, 19, 20])
        for (let count = 1; count <= 40; count++) {
            for (let page = 1; page <= count; page++) {
                const w = ui.pageWindow(page, count)
                expect(w.length).toBeLessThanOrEqual(7)
                expect(w).toContain(page)
                expect(w[0]).toBe(1)
                expect(w[w.length - 1]).toBe(count)
            }
        }
    })

    it("marks the current page and can't go before the first", () => {
        const html = render(h(ui.Pager, { page: 1, pageCount: 3, onPage: () => {}, summary: "18 tasks" }))
        expect(html).toContain('aria-current="page"')
        expect(html).toMatch(/aria-label="Previous page" disabled=""/)
        expect(html).toContain('aria-label="Page 2 of 3"')
        expect(html).toContain("18 tasks")
        // The phone's "Page 1 of 3", shown in place of the numbers, opens the page-number box.
        expect(html).toContain('<button type="button" class="ui-pager-where" aria-label="Page 1 of 3, go to a page">Page 1 of 3</button>')
    })

    it("makes the dots where pages are skipped a button that opens the page-number box", () => {
        const html = render(h(ui.Pager, { page: 10, pageCount: 20, onPage: () => {} }))
        const dots = html.match(/<button[^>]*class="ui-pager-page ui-pager-gap"[^>]*>…<\/button>/g) ?? []
        expect(dots).toHaveLength(2)
        for (const d of dots) expect(d).toContain('aria-label="Go to a page"')
        // No box until the dots are pressed.
        expect(html).not.toContain("ui-pager-jump")
    })

    it("takes a typed page only from 1 to the last, in Arabic-Indic digits too", () => {
        expect(ui.typedPage("7", 20)).toBe(7)
        expect(ui.typedPage(" 20 ", 20)).toBe(20)
        expect(ui.typedPage("١٢", 20)).toBe(12)
        expect(ui.typedPage("۱۵", 20)).toBe(15)
        expect(ui.typedPage("0", 20)).toBeNull()
        expect(ui.typedPage("21", 20)).toBeNull()
        expect(ui.typedPage("", 20)).toBeNull()
        expect(ui.typedPage("3.5", 20)).toBeNull()
        expect(ui.typedPage("-2", 20)).toBeNull()
        expect(ui.typedPage("abc", 20)).toBeNull()
    })

    it("counts in Arabic-Indic digits in Arabic, and its arrows mirror", () => {
        locale = "ar"
        const html = render(h(ui.Pager, { page: 2, pageCount: 3, onPage: () => {} }))
        expect(html).toContain("صفحة ٢ من ٣")
        expect(html).toContain(">٢<")
        expect(html.match(/ui-flip/g)).toHaveLength(2)
    })
})

describe("lists", () => {
    type Row = { id: string; title: string; late: boolean }
    const rows: Row[] = [{ id: "a", title: "Renew register", late: true }, { id: "b", title: "Open account", late: false }]
    const columns = [
        { key: "task", header: "Task", cell: (r: Row) => h(ui.ItemTitle, { title: r.title, detail: "HQ", detailIcon: MapPinIcon }) },
        { key: "due", header: "Deadline", cell: (r: Row) => h(ui.DueDate, { overdue: r.late, children: "12 Oct" }) },
        { key: "act", header: "Actions", hideHeader: true, align: "end" as const, cell: () => h(ui.Button, { size: "sm", children: "View" }) },
    ]
    const list = (items: Row[]) => render(h(ui.DataList<Row>, {
        caption: "Tasks", columns, rows: items, rowKey: r => r.id,
        tone: r => r.late ? "overdue" : undefined,
        card: r => h(ui.ListCard, { title: r.title }),
        empty: h(ui.EmptyState, { icon: PlusIcon, title: "No tasks yet" }),
    }))

    it("is a table with a caption and column headers, and a card per row for phones", () => {
        const html = list(rows)
        expect(html).toContain('<caption class="ui-visually-hidden">Tasks</caption>')
        expect(html.match(/<th scope="col"/g)).toHaveLength(3)
        // The actions column's header is read out but not shown.
        expect(html).toContain('<span class="ui-visually-hidden">Actions</span>')
        expect(html).toContain('<ul class="ui-cards" aria-label="Tasks">')
        expect(html.match(/<li[ >]/g)).toHaveLength(2)
    })

    it("marks an overdue row in both views, with the word and not only the colour", () => {
        const html = list(rows)
        expect(html.match(/data-tone="overdue"/g)).toHaveLength(2)
        expect(html).toContain('data-overdue="true"')
        expect(html).toContain("Overdue")
        locale = "ar"
        expect(list(rows)).toContain("متأخرة")
    })

    it("scrolls a table wider than its panel inside it, instead of cutting off its end columns", () => {
        expect(list(rows)).toMatch(/<div class="ui-panel ui-list"><div class="ui-table-scroll"><table class="ui-table">/)
        const css = readFileSync("components/ui/ui.css", "utf8")
        expect(css).toMatch(/\.ui-table-scroll \{\s*overflow-x: auto;/)
    })

    it("keys each row and card, so a page can scroll to the one showing", () => {
        const html = list(rows)
        expect(html.match(/data-key="a"/g)).toHaveLength(2)
        expect(html).not.toMatch(/ id="a"/)
    })

    it("shows the empty state, and no table, when there's nothing", () => {
        const html = list([])
        expect(html).toContain("No tasks yet")
        expect(html).not.toContain("<table")
    })
})

describe("fields", () => {
    it("ties the label, the hint and the control together", () => {
        const html = render(h(ui.Field, { label: "Client name", hint: "As on the register", children: p => h(ui.TextInput, p) }))
        const id = html.match(/<label for="([^"]+)"/)![1]
        expect(html).toContain(`id="${id}"`)
        expect(html).toContain(`aria-describedby="${id}-hint"`)
        expect(html).toContain(`<span id="${id}-hint" class="ui-hint">`)
    })

    it("an error replaces the hint and marks the control invalid", () => {
        const html = render(h(ui.Field, { label: "Tax number", hint: "9 digits", error: "Enter the 9 digits", children: p => h(ui.TextInput, p) }))
        expect(html).toContain('aria-invalid="true"')
        expect(html).toContain("Enter the 9 digits")
        expect(html).not.toContain('class="ui-hint"')
    })

    it("a hidden label stays for screen readers", () => {
        const html = render(h(ui.Field, { label: "Status", hideLabel: true, children: p => h(ui.Select, { ...p, options: [{ value: "", label: "All statuses" }] }) }))
        expect(html).toContain('class="ui-visually-hidden">Status</label>')
    })
})

describe("text areas and choices", () => {
    it("a text area is a field, tied to its label like the others", () => {
        const html = render(h(ui.Field, { label: "Reason", hint: "100 characters left", children: p => h(ui.TextArea, { ...p, maxLength: 100 }) }))
        const id = html.match(/<label for="([^"]+)"/)![1]
        expect(html).toContain(`<textarea class="ui-input ui-textarea" id="${id}" aria-describedby="${id}-hint" maxLength="100">`)
    })

    it("a choice is radio buttons under a visible group label, and says why one can't be picked", () => {
        const html = render(h(ui.Choice<"CREDIT" | "SALARY">, {
            legend: "Deduct from", name: "from", value: "SALARY", onChange: () => {},
            options: [{ value: "CREDIT", label: "Day off credit", disabled: true }, { value: "SALARY", label: "Salary" }],
            warning: "Not enough credit",
        }))
        expect(html).toContain('<legend class="ui-label">Deduct from</legend>')
        expect(html.match(/type="radio"/g)).toHaveLength(2)
        expect(html).toContain('<label class="ui-choice" data-disabled="true"><input type="radio" class="ui-radio" disabled="" name="from" value="CREDIT"/>Day off credit</label>')
        expect(html).toContain('checked="" value="SALARY"')
        const warning = html.match(/<span id="([^"]+)" class="ui-error">Not enough credit<\/span>/)!
        expect(html).toContain(`<fieldset class="ui-choices" aria-describedby="${warning[1]}">`)
    })
})

describe("a name typed or picked from a saved list", () => {
    it("is a combobox tied to its list of suggestions, which stays hidden until something's typed", () => {
        const html = render(h(ui.NamePicker, {
            id: "title", value: { text: "", entryId: null }, onChange: () => {}, suggest: async () => [],
            addLabel: "Add “{name}” to the list", failedLabel: "Couldn't add it", maxLength: 100,
        }))
        const list = html.match(/aria-controls="([^"]+)"/)?.[1]
        expect(html).toContain('role="combobox"')
        expect(html).toContain('aria-autocomplete="list"')
        expect(html).toContain('aria-expanded="false"')
        expect(html).toContain('autoComplete="off"')
        expect(html).toMatch(new RegExp(`<ul id="${list}" role="listbox" class="ui-suggestions" hidden=""`))
    })

    it("closes its suggestions on Escape, and only them: the dialog around it stays open", () => {
        const close = vi.fn()
        const panel = { contains: () => true, querySelectorAll: () => [] }
        const escape = (shown: boolean) => {
            let stopped = false
            const e = { key: "Escape", shiftKey: false, target: {}, preventDefault: () => {}, stopPropagation: () => { stopped = true } }
            const did = ui.pickerKey(e, { shown, active: -1, count: 2 })
            // React hands the key on to the dialog's panel unless the field stopped it.
            if (!stopped) dialogKeyDown(e, panel, null, close)
            return did
        }
        // In Edit task details, with title suggestions open.
        expect(escape(true)).toEqual({ close: true })
        expect(close).not.toHaveBeenCalled()
        // With nothing suggested, Escape is the dialog's.
        expect(escape(false)).toBeNull()
        expect(close).toHaveBeenCalledTimes(1)
        expect(readFileSync("components/ui/NamePicker.tsx", "utf8")).toContain("const next = pickerKey(e, { shown, active, count })")
    })

    it("drops the suggestion under the keys once typed over, so Enter doesn't pick a name for what was typed before", () => {
        const list = async () => []
        const answer = { for: "mon", by: list, names: [{ id: "1", name: "Monthly inspection" }, { id: "2", name: "Monthly stock count" }, { id: "3", name: "Lemon" }] }
        // The keys moved to "Monthly inspection" for "mon".
        const under = { for: "mon", index: 0 }
        expect(ui.shownSuggestions(answer, under, "mon", list)).toEqual({ names: answer.names, active: 0 })
        // "month" typed before the list answers it: only the names still
        // containing it, and none under the keys, so Enter is the form's.
        const typedOn = ui.shownSuggestions(answer, under, "month", list)
        expect(typedOn).toEqual({ names: answer.names.slice(0, 2), active: -1 })
        expect(ui.pickerKey({ key: "Enter", preventDefault: () => {}, stopPropagation: () => {} }, { shown: true, active: typedOn.active, count: 3 })).toBeNull()
        expect(ui.shownSuggestions(answer, under, "monk", list).names).toEqual([])
        // Another list's answer, such as another company's: none of it.
        expect(ui.shownSuggestions(answer, under, "mon", async () => [])).toEqual({ names: [], active: -1 })
        expect(readFileSync("components/ui/NamePicker.tsx", "utf8")).toContain("const { names, active } = shownSuggestions(answer, under, typed, suggest)")
    })

    it("puts a name it added in the field only while the field still holds what was added", () => {
        const add = async () => ({ id: "9", name: "Bolts and nuts" })
        const asked = { text: "Bolts and nuts", by: add }
        const now = (text: string, by: unknown = add) => ui.addLands(asked, { value: { text, entryId: null }, by })
        expect(now("bolts and nuts ")).toBe(true)
        // Typed over while it was added.
        expect(now("Bolts")).toBe(false)
        // On the task's page, the cost added meanwhile, and the next one begun.
        expect([now(""), now("Nails")]).toEqual([false, false])
        // Another company's list by then.
        expect(now("Bolts and nuts", async () => ({ id: "1", name: "x" }))).toBe(false)
        expect(readFileSync("components/ui/NamePicker.tsx", "utf8")).toContain("await addAndFill(typed, () => latest.current)")
    })

    it("fills the field through the form as it is once the name is added, keeping what else was edited meanwhile", async () => {
        let added!: (name: { id: string; name: string }) => void
        const onAdd = () => new Promise<{ id: string; name: string }>(resolve => { added = resolve })
        // Edit task details' onChange spreads the form it was drawn with.
        const forms: Record<string, unknown>[] = []
        const editing = (form: Record<string, unknown>) => ({
            value: { text: "Monthly audit", entryId: null }, onAdd,
            onChange: (next: { text: string; entryId: string | null }) => forms.push({ ...form, title: next.text, titleEntryId: next.entryId }),
        })
        let now = editing({ description: "Before" })
        const done = ui.addAndFill("Monthly audit", () => now)
        // The description edited while the name was added.
        now = editing({ description: "Edited meanwhile" })
        added({ id: "9", name: "Monthly audit" })
        expect(await done).toBe(true)
        expect(forms).toEqual([{ description: "Edited meanwhile", title: "Monthly audit", titleEntryId: "9" }])
    })

    it("says an add failed only while the field still holds what it was for", async () => {
        const onAdd = async () => { throw new Error("That name is archived") }
        const field = (text: string) => ({ value: { text, entryId: null }, onAdd, onChange: () => {} })
        await expect(ui.addAndFill("Parking", () => field("Parking"))).rejects.toThrow("That name is archived")
        let now = field("Parking")
        const done = ui.addAndFill("Parking", () => now)
        now = field("Parking fees")
        expect(await done).toBe(false)
    })

    it("moves through its suggestions with the arrow keys, and Enter picks the one under them", () => {
        const press = (key: string, active: number, shown = true) =>
            ui.pickerKey({ key, preventDefault: () => {}, stopPropagation: () => {} }, { shown, active, count: 3 })
        expect([press("ArrowDown", -1), press("ArrowDown", 2), press("ArrowUp", 0), press("ArrowUp", 2)])
            .toEqual([{ move: 0 }, { move: 0 }, { move: 2 }, { move: 1 }])
        expect(press("Enter", 1)).toEqual({ choose: 1 })
        // With nothing under the keys, or nothing shown, Enter is the form's.
        expect([press("Enter", -1), press("Enter", 1, false)]).toEqual([null, null])
    })
})

describe("dialogs", () => {
    it("are nothing until opened", () => {
        expect(render(h(ui.Dialog, { open: false, onClose: () => {}, title: "Reject request", children: "x" }))).toBe("")
    })

    it("are labelled by their title, keep focus, and put the main button last", () => {
        const src = readFileSync("components/ui/Dialog.tsx", "utf8")
        expect(src).toContain("const dialog = useDialog(open, onClose)")
        expect(src).toContain('<h2 id={dialog.titleId} className="ui-dialog-title">{title}</h2>')
        const css = readFileSync("components/ui/ui.css", "utf8")
        expect(css).toMatch(/\.ui-dialog \{[^}]*background: var\(--panel-raised\);[^}]*border-radius: var\(--radius-panel\);[^}]*box-shadow: var\(--elev-2\);/)
        // On a phone the buttons stack, the main (last) one on top.
        expect(css).toMatch(/\.ui-dialog-actions \{\s*flex-direction: column-reverse;/)
    })
})

describe("buttons and icons", () => {
    it("a busy button says so and can't be pressed twice", () => {
        const html = render(h(ui.Button, { variant: "primary", busy: true, children: "Saving" }))
        expect(html).toContain('type="button"')
        expect(html).toContain('class="ui-btn ui-btn-primary"')
        expect(html).toContain('disabled=""')
        expect(html).toContain('aria-busy="true"')
    })

    it("an icon beside a word is hidden from screen readers; a labelled one is named", () => {
        expect(render(h(ui.Icon, { icon: PlusIcon }))).toContain('aria-hidden="true"')
        const named = render(h(ui.Icon, { icon: PlusIcon, label: "Add" }))
        expect(named).toContain('role="img"')
        expect(named).toContain('aria-label="Add"')
    })

    it("only directional icons mirror in Arabic", () => {
        expect(render(h(ui.Icon, { icon: PlusIcon }))).not.toContain("ui-flip")
        expect(render(h(ui.Icon, { icon: PlusIcon, directional: true }))).toContain("ui-flip")
    })
})

describe("statuses and people", () => {
    it("every task status has a meaning, so a new one can't arrive without a colour", () => {
        const schema = readFileSync("prisma/schema.prisma", "utf8")
        const statuses = schema.match(/enum TaskStatus \{([^}]*)\}/)![1].split(/\s+/).filter(Boolean)
        expect(statuses.length).toBeGreaterThan(0)
        for (const s of statuses) expect([s, ui.TASK_STATUS_TONE[s]]).toEqual([s, expect.any(String)])
    })

    it("a badge carries its word and its meaning's colour", () => {
        expect(render(h(ui.StatusBadge, { tone: "problem", children: "Rejected" }))).toBe('<span class="ui-badge ui-badge-problem">Rejected</span>')
    })

    it("initials come from the first two words, in any script", () => {
        expect(ui.initials("Mohamed Adel")).toBe("MA")
        expect(ui.initials("  sara   hassan ali ")).toBe("SH")
        // Kept apart, or م and ع join into the word «مع».
        expect(ui.initials("محمد عادل")).toBe("م\u200Cع")
        expect(ui.initials("Omar")).toBe("O")
    })

    it("a person with others shows how many more", () => {
        const html = render(h(Fragment, null, h(ui.Person, { names: ["Sara Hassan", "Omar Khaled", "Mona Ali"] })))
        expect(html).toContain("Sara Hassan")
        expect(html).toContain("+2")
        expect(html).not.toContain("Omar Khaled")
    })
})

describe("page layout, sections, rows and tiles", () => {
    it("the page header holds its buttons together on the end side", () => {
        const html = render(h(ui.PageHeader, { title: "Employees", action: h(ui.ButtonLink, { href: "/new", variant: "primary", children: "Add employee" }) }))
        expect(html).toContain('<h1 class="ui-page-title">Employees</h1>')
        expect(html).toMatch(/<div class="ui-page-actions"><a class="ui-btn ui-btn-primary" href="\/new">Add employee<\/a><\/div>/)
        expect(render(h(ui.PageHeader, { title: "Employees" }))).not.toContain("ui-page-actions")
    })

    it("a section is a heading over its panels", () => {
        const html = render(h(ui.Section, { title: "Needs your review", action: h(ui.SectionLink, { href: "/all", children: "View all" }), children: "x" }))
        expect(html).toContain('<section class="ui-section">')
        expect(html).toContain('<h2 class="ui-section-title">Needs your review</h2>')
        expect(html).toContain('<a class="ui-btn ui-btn-quiet ui-btn-sm" href="/all">View all</a>')
    })

    it("a section's link can be a file to download, which the browser fetches itself", () => {
        // A plain link: the app's own would fetch the file as a page first.
        const html = render(h(ui.SectionLink, { href: "/api/payroll/2026/10/export", download: true, children: "Download Excel" }))
        expect(html).toBe('<a class="ui-btn ui-btn-quiet ui-btn-sm" href="/api/payroll/2026/10/export" download="">Download Excel</a>')
    })

    // The Roles card's Export was a link with the classes typed out (PR 234).
    it("a button can be a file to download, a plain link the browser fetches itself", () => {
        expect(render(h(ui.ButtonDownload, { href: "/api/roles/export?companyId=c1", children: "Export" })))
            .toBe('<a class="ui-btn ui-btn-secondary" href="/api/roles/export?companyId=c1" download="">Export</a>')
        expect(render(h(ui.ButtonDownload, { href: "/x.csv", variant: "quiet", size: "sm", icon: PlusIcon, children: "CSV" })))
            .toMatch(/^<a class="ui-btn ui-btn-quiet ui-btn-sm" href="\/x.csv" download=""><svg[^]*<\/svg>CSV<\/a>$/)
    })

    // The Brand colour card's preview had a primary button's classes typed out
    // on a span: a look to judge the colour by, which no one can press (PR 234).
    it("a button's look, for a preview, is no button at all", () => {
        expect(render(h(ui.ButtonLook, { variant: "primary", size: "sm", children: "Button" }))).toBe('<span class="ui-btn ui-btn-primary ui-btn-sm">Button</span>')
    })

    // The tax portal's export button (DESIGN.md §5.5, PR 319): its address is a
    // javascript: one, which React doesn't draw, so the link is drawn without it.
    it("a bookmark to drag is a link that looks like a button, said by what says where it's dragged, with no address as it's drawn", () => {
        expect(render(h(ui.ButtonBookmark, { address: "javascript:void 0", describedBy: "drag", onPress: () => {}, children: "Export claims" })))
            .toBe('<a class="ui-btn ui-btn-secondary ui-btn-bookmark" aria-describedby="drag">Export claims</a>')
        expect(render(h(ui.ButtonBookmark, { address: "javascript:void 0", icon: PlusIcon, onPress: () => {}, children: "Export claims" })))
            .toMatch(/^<a class="ui-btn ui-btn-secondary ui-btn-bookmark"><svg[^]*<\/svg>Export claims<\/a>$/)
        // Its address is put on it once it's on the page, and pressing it goes nowhere.
        const block = readFileSync("components/ui/Button.tsx", "utf8")
        expect(block).toContain("ref={link => { link?.setAttribute('href', address) }}")
        expect(block).toContain("onClick={event => { event.preventDefault(); onPress() }}")
    })

    it("a card that needs someone, or says something's wrong, says so with its tone, and a plain one has none", () => {
        expect(render(h(ui.Card, { title: "Waiting on a decision", tone: "waiting", children: "x" }))).toBe('<section class="ui-panel ui-card" data-tone="waiting"><div class="ui-card-head"><h2 class="ui-card-title">Waiting on a decision</h2></div>x</section>')
        expect(render(h(ui.Card, { title: "Cannot be calculated", tone: "problem", children: "x" }))).toContain('data-tone="problem"')
        expect(render(h(ui.Card, { children: "x" }))).toBe('<section class="ui-panel ui-card">x</section>')
    })

    it("which period a page is about is picked in a panel of its own", () => {
        expect(render(h(ui.PeriodBar, { children: "x" }))).toBe('<div class="ui-panel ui-period">x</div>')
    })

    it("a row links to its item, with its detail and its end, and an overdue row says so", () => {
        const html = render(h(ui.Rows, { label: "Overdue tasks", children: [
            h(ui.Row, { key: "a", href: "/tasks/a", title: "Renew register", detail: "HQ", detailIcon: MapPinIcon, end: h(ui.DueDate, { overdue: true, children: "12 Oct" }), tone: "overdue" }),
            h(ui.Row, { key: "b", title: "Completed", end: "4" }),
        ] }))
        expect(html).toContain('<ul class="ui-panel ui-rows" aria-label="Overdue tasks">')
        expect(html).toMatch(/<li data-tone="overdue"><a class="ui-row" href="\/tasks\/a">/)
        expect(html).toContain('<span class="ui-item-title">Renew register</span>')
        expect(html).toContain("Overdue")
        // Without a link it's a plain row, not a link to nowhere.
        expect(html).toContain('<li><div class="ui-row">')
    })

    it("a row that opens has its title and detail as the button, says whether it's open, and keeps its own links beside it", () => {
        const row = (open: boolean) => render(h("ul", { className: "ui-rows" }, h(ui.DisclosureRow, {
            title: "Hana Ali", detail: "Days paid: 30", open, onToggle: () => {},
            end: h("a", { href: "/payslip/1" }, "Payslip"),
            label: "Hana Ali's pay",
            lines: [{ label: "Basic salary", value: "18,000.00" }, { label: "Late arrival", value: "−300.00" }],
        })))
        const closed = row(false)
        const id = closed.match(/aria-controls="([^"]+)"/)![1]
        expect(closed).toMatch(/<li><div class="ui-row"><button type="button" class="ui-row-main ui-row-toggle" aria-expanded="false" aria-controls="[^"]+"><span class="ui-item-title">Hana Ali<svg[^>]*class="ui-icon ui-row-caret"[^>]*>.*?<\/svg><\/span><span class="ui-item-detail">Days paid: 30<\/span><\/button>/)
        // Its link is at its end, outside the button: never one inside another.
        expect(closed).toContain('</button><span class="ui-row-end"><a href="/payslip/1">Payslip</a></span></div>')
        // What it opens is there, hidden, so the button names what it controls.
        expect(closed).toContain(`<ul id="${id}" class="ui-row-lines" aria-label="Hana Ali&#x27;s pay" hidden="">`)
        expect(closed).toContain('<li><span>Basic salary</span><span class="ui-num">18,000.00</span></li>')
        const opened = row(true)
        expect(opened).toContain('aria-expanded="true"')
        expect(opened).toMatch(/<ul id="[^"]+" class="ui-row-lines" aria-label="Hana Ali&#x27;s pay">/)
    })

    it("a row that opens onto something other than lines of amounts draws it as given, hidden until it's open (PR 294)", () => {
        const row = (open: boolean) => render(h("ol", { className: "ui-rows" }, h(ui.DisclosureRow, {
            title: "A scan, stored", detail: "14 Sept 2026", open, onToggle: () => {}, label: "What it sent",
        }, h("pre", null, "POST /x"))))
        const closed = row(false)
        const id = closed.match(/aria-controls="([^"]+)"/)![1]
        expect(closed).toContain(`<div id="${id}" class="ui-row-more" role="group" aria-label="What it sent" hidden=""><pre>POST /x</pre></div>`)
        // In place of the lines, never beside them.
        expect(closed).not.toContain("ui-row-lines")
        expect(row(true)).toMatch(/aria-expanded="true".*<div id="[^"]+" class="ui-row-more" role="group" aria-label="What it sent"><pre>/)
    })

    it("a tile can link to what it counts and carry a note", () => {
        const html = render(h(ui.TotalTiles, { items: [
            { label: "Task reviews", value: 3, href: "/dashboard/tasks?status=PENDING_CONFIRMATION" },
            { label: "Team bonuses", value: "2 days", note: "This month" },
        ] }))
        expect(html).toContain('<dt><a class="ui-tile-link" href="/dashboard/tasks?status=PENDING_CONFIRMATION">Task reviews</a></dt>')
        expect(html).toContain('<dd class="ui-tile-note">This month</dd>')
        expect(html.match(/ui-tile-link/g)).toHaveLength(1)
        expect(html).toContain('<dl class="ui-tiles">')
        // Counts alone, more to a row (Home).
        expect(render(h(ui.TotalTiles, { compact: true, items: [{ label: "Task reviews", value: 3 }] }))).toContain('<dl class="ui-tiles ui-tiles-compact">')
    })

    it("a line card is its title and a few facts, each a link where it opens something", () => {
        const html = render(h(ui.LineCard, { title: "Client records", items: [
            { key: "expired", content: "Expired 3", href: "/dashboard/records?expiry=alert-expired" },
            { key: "none", content: "Nothing else" },
        ] }))
        expect(html).toContain('<section class="ui-panel ui-line-card"><h2 class="ui-line-card-title">Client records</h2>')
        expect(html).toContain('<li><a class="ui-line-card-link" href="/dashboard/records?expiry=alert-expired">Expired 3</a></li><li>Nothing else</li>')
        // The card itself a link, by its title, over all of it.
        expect(render(h(ui.LineCard, { title: "Your punch today", href: "/dashboard/attendance", items: [{ key: "a", content: "On time" }] })))
            .toContain('<h2 class="ui-line-card-title"><a class="ui-line-card-whole" href="/dashboard/attendance">Your punch today</a></h2>')
        // A finger's height on a phone.
        expect(readFileSync("components/ui/ui.css", "utf8")).toMatch(/@media \(max-width: 767px\) \{\s*\.ui-line-card-link \{\s*min-height: 44px;/)
    })
})

describe("holding the room of what can show (Reserve)", () => {
    it("draws each alternative hidden in the same place as what shows, laid out alike, out of reach and unheard", () => {
        const html = render(h(ui.Reserve, { className: "ui-card-actions", room: ["Pause", "Turn on"], children: "Loading" }))
        expect(html).toBe(
            '<div class="ui-reserve">' +
            '<div class="ui-reserve-room ui-card-actions" aria-hidden="true" inert="">Pause</div>' +
            '<div class="ui-reserve-room ui-card-actions" aria-hidden="true" inert="">Turn on</div>' +
            '<div class="ui-card-actions">Loading</div></div>')
    })
})

describe("the donut chart", () => {
    const parts = [
        { key: "done", label: "Completed", value: 3, tone: "good" as const, share: "75%", href: "/t?status=COMPLETED" },
        { key: "ok", label: "Approved", value: 1, tone: "good" as const, share: "25%" },
        { key: "late", label: "Rejected", value: 0, tone: "problem" as const, share: "0%" },
    ]
    const chart = (p = parts) => render(h(ui.DonutChart, { label: "Tasks by status", parts: p, total: "4", totalLabel: "Total", emptyLabel: "No data available" }))
    const css = readFileSync("components/ui/ui.css", "utf8")
    const ring = 2 * Math.PI * 44

    it("is a picture of its legend: the ring is hidden, the legend says every word, count and share", () => {
        const html = chart()
        expect(html).toContain('<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">')
        expect(html).toContain('<ul class="ui-donut-legend" aria-label="Tasks by status">')
        // Every part is in the legend, an empty one too, so the counts add up.
        for (const word of ["Completed", "Approved", "Rejected"]) expect(html).toContain(`<span class="ui-donut-label">${word}</span>`)
        expect(html).toContain('<span class="ui-donut-label">Completed</span> <span class="ui-donut-count">3</span> <span class="ui-donut-share">75%</span>')
        expect(html).toContain('<strong>4</strong><span>Total</span>')
    })

    it("has an arc for every part in the legend's order, so a row can pick out its own", () => {
        const html = chart()
        expect(html.match(/class="ui-donut-arc"/g)).toHaveLength(3)
        // The empty part's arc is there but not drawn, and its row steps back.
        expect(html).toMatch(/class="ui-donut-arc" data-tone="problem" data-empty="true"/)
        expect(html).toContain('<li data-empty="true">')
        for (let n = 1; n <= 8; n++) {
            expect(css).toContain(`.ui-donut:has(.ui-donut-legend > li:nth-child(${n}):is(:hover, :focus-within)) .ui-donut-arc:not(:nth-child(${n}))`)
        }
    })

    it("rounds each part's ends and leaves a clear gap between parts", () => {
        expect(ui.donutArcs([3, 1, 0])).toEqual([
            { dash: `${(ring * 3 / 4 - 13).toFixed(3).replace(/0+$/, "")} ${Number(ring.toFixed(3))}`, offset: -6.5 },
            { dash: `${Number((ring / 4 - 13).toFixed(3))} ${Number(ring.toFixed(3))}`, offset: -Number((ring * 3 / 4 + 6.5).toFixed(3)) },
            undefined,
        ])
        expect(css).toMatch(/\.ui-donut-arc \{\s*stroke: currentColor;\s*stroke-linecap: round;/)
        // A part too small for its ends is a dot, not a negative dash.
        expect(ui.donutArcs([1000, 1])[1]!.dash).toMatch(/^0 /)
    })

    it("fills the whole ring with one part alone", () => {
        expect(ui.donutArcs([0, 5, 0])).toEqual([undefined, {}, undefined])
        expect(chart([parts[0]])).not.toContain("stroke-dasharray")
    })

    it("gives a part repeating an earlier one's meaning a deeper shade, in the ring and the legend", () => {
        const html = chart()
        expect(html).toMatch(/class="ui-donut-arc" data-tone="good" cx=/)
        expect(html).toMatch(/class="ui-donut-arc" data-tone="good" data-shade="2"/)
        expect(html).toContain('<span class="ui-donut-mark" data-tone="good" data-shade="2" aria-hidden="true">')
    })

    it("draws in the chart colours, never the status text colours", () => {
        for (const tone of ["neutral", "progress", "waiting", "good", "problem"]) {
            expect(css).toContain(`.ui-donut [data-tone="${tone}"] { color: var(--chart-${tone}); }`)
            expect(css).toContain(`.ui-donut [data-tone="${tone}"][data-shade="2"] { color: color-mix(in srgb, var(--chart-${tone}) 65%, var(--ink)); }`)
        }
        expect(css.slice(css.indexOf("Donut chart (§5.5)"), css.indexOf("Empty state (§5.5)"))).not.toMatch(/--status-[a-z]+-fg/)
    })

    it("keeps its legend at most 28rem wide, so a count stays near its word on a wide page", () => {
        expect(css).toMatch(/\.ui-donut-legend \{[^}]*max-inline-size: 28rem;/)
    })

    it("steps a long total down a size, so it stays clear of the ring", () => {
        expect(chart()).toContain('<div class="ui-donut-total"><strong>4</strong>')
        const days = render(h(ui.DonutChart, { label: "Credit", parts, total: "12 days", totalLabel: "Total", emptyLabel: "None" }))
        expect(days).toContain('<div class="ui-donut-total ui-donut-total-long"><strong>12 days</strong>')
        expect(css).toMatch(/\.ui-donut-total-long strong \{\s*font-size: var\(--text-xl\);/)
    })

    it("links a legend row to what it counts", () => {
        expect(chart()).toMatch(/<a class="ui-donut-row" href="\/t\?status=COMPLETED">/)
    })

    it("says when there's nothing to count, over a faint ring", () => {
        const html = chart(parts.map(p => ({ ...p, value: 0 })))
        expect(html).toContain('class="ui-donut-track"')
        expect(html).not.toContain("ui-donut-arc")
        expect(html).toContain('<p class="ui-donut-empty">No data available</p>')
    })

    it("only fades, quickly, and not at all with reduced motion", () => {
        const rules = css.slice(css.indexOf("Donut chart (§5.5)"), css.indexOf("Empty state (§5.5)"))
        expect(rules).not.toMatch(/animation|transform|transition: (stroke|all)/)
        expect(rules).toContain("transition: opacity 150ms ease-out;")
        const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"))
        expect(reduced.slice(0, reduced.indexOf("transition: none"))).toContain(".ui-donut-arc")
    })
})

describe("the selection bar", () => {
    it("says how many are picked, as it changes, with what can be done and Clear selection at the end", () => {
        const html = render(h(ui.SelectionBar, { count: "3 selected", clear: h(ui.Button, { variant: "quiet", children: "Clear selection" }), children: h(ui.Button, { variant: "primary", children: "Assign" }) }))
        expect(html).toContain('<span class="ui-selectionbar-count" aria-live="polite">3 selected</span>')
        expect(html.indexOf("Assign")).toBeLessThan(html.indexOf("Clear selection"))
        expect(html).toContain('<span class="ui-selectionbar-clear">')
    })
})

describe("a list about a period (§5.3)", () => {
    it("has it beside the search, before the Filters button, and never among what folds away", () => {
        const html = render(h(ui.FilterBar, { search: "S", period: h("i", null, "P"), children: "F" }))
        expect(html).toContain('class="ui-panel ui-filterbar ui-filterbar-period"')
        expect(html).toMatch(/<div class="ui-filterbar-search">S<\/div><i>P<\/i><button/)
        expect(html).toMatch(/class="ui-filterbar-filters">F<\/div>/)
    })

    it("and a bar with none is as it was", () => {
        expect(render(h(ui.FilterBar, { search: "S", children: "F" }))).toContain('class="ui-panel ui-filterbar"')
    })
})

describe("the row menu", () => {
    it("is a named button that says it opens a menu, and shows nothing until it's opened", () => {
        const html = render(h(ui.RowMenu, { label: "More actions for Sara Hassan", tooltip: "More actions", items: [
            { key: "edit", label: "Edit", href: "/e" },
            { key: "delete", label: "Delete", danger: true, onSelect: () => {} },
        ] }))
        expect(html).toContain('aria-label="More actions for Sara Hassan"')
        expect(html).toContain('title="More actions"')
        expect(html).toContain('aria-haspopup="menu"')
        expect(html).toContain('aria-expanded="false"')
        expect(html).not.toContain('role="menu"')
    })

    it("closes when the window is resized, which isn't a node in the page, without throwing (found on an obligation's page)", async () => {
        const { movedAway } = await import("./Menu")
        const inside = { nodeType: 1 }
        // As the browser's contains() does, refusing anything that isn't a node.
        const menu = { contains: (n: unknown) => { if (!n || typeof n !== "object" || !("nodeType" in n)) throw new TypeError("parameter 1 is not of type 'Node'"); return n === inside } }
        const theWindow = {}
        expect(() => movedAway(menu, theWindow as EventTarget)).not.toThrow()
        expect(movedAway(menu, theWindow as EventTarget)).toBe(true)
        expect(movedAway(menu, { nodeType: 1 } as unknown as EventTarget)).toBe(true)
        expect(movedAway(menu, inside as unknown as EventTarget)).toBe(false)
    })

    it("puts destructive items last, after a hairline", () => {
        const src = readFileSync("components/ui/Menu.tsx", "utf8")
        expect(src).toContain("const ordered = [...items.filter(i => !i.danger), ...items.filter(i => i.danger)]")
        expect(src).toMatch(/i === firstDanger && i > 0 && <div role="separator"/)
    })
})

describe("the stylesheet keeps the rules", () => {
    const css = readFileSync("components/ui/ui.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "")

    it("uses start and end, never left and right, so Arabic mirrors by itself", () => {
        expect(css).not.toMatch(/(margin|padding|border)-(left|right)\b/)
        expect(css).not.toMatch(/(^|[\s;{])(left|right)\s*:/m)
        expect(css).not.toMatch(/text-align:\s*(left|right)/)
    })

    it("takes its colours from the tokens", () => {
        expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/)
        const tsx = readdirSync("components/ui").filter(f => f.endsWith(".tsx"))
        for (const f of tsx) expect([f, /#[0-9a-fA-F]{6}\b/.test(readFileSync(`components/ui/${f}`, "utf8"))]).toEqual([f, false])
    })

    it("the menu is level 2 with menu corners, from their tokens", () => {
        expect(css).toMatch(/\.ui-menu \{[^}]*border-radius: var\(--radius-menu\);[^}]*box-shadow: var\(--elev-2\);/)
    })

    it("the top bar has no title, so a page is named once, by its page header (§5.1)", () => {
        expect(css).not.toMatch(/\.ui-topbar-title/)
        const header = readFileSync("components/DashboardHeader.tsx", "utf8")
        expect(header).not.toMatch(/ui-topbar-title|<h1/)
        expect(header).not.toMatch(/getPageTitle|useHeader/)
    })

    it("a page on the building blocks sits on the page colour, not the old moving gradient", () => {
        expect(css).toMatch(/:root:has\(\.ui-page\) body \{\s*background: var\(--page\);\s*animation: none;/)
        expect(css).toMatch(/:root:has\(\.ui-page\) body::before \{\s*display: none;/)
    })

    it("a toned card has its meaning's bar on its start edge, and keeps the panel's background", () => {
        expect(css).toMatch(/\.ui-card\[data-tone="waiting"\] \{\s*border-inline-start: 3px solid var\(--status-waiting-fg\);\s*\}/)
        expect(css).toMatch(/\.ui-card\[data-tone="problem"\] \{\s*border-inline-start: 3px solid var\(--problem-text\);\s*\}/)
        expect(css).not.toMatch(/\.ui-card\[data-tone="[a-z]+"\] \{[^}]*background/)
    })

    it("a row that opens turns its caret when it's open, without motion for whoever asked for none", () => {
        expect(css).toMatch(/\.ui-row-toggle\[aria-expanded="true"\] \.ui-row-caret \{\s*transform: rotate\(180deg\);\s*\}/)
        expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^@]*\.ui-row-caret[^{]*\{\s*transition: none;/)
        expect(css).toMatch(/\.ui-row-toggle:focus-visible \{[^}]*outline: 2px solid var\(--brand-text\);/)
    })

    it("an opened row's long line wraps, and its amount stays whole beside it", () => {
        // Found in the interface audit (PR 145): a label with no spaces in it
        // pushed its amount out of the row.
        expect(css).toMatch(/\.ui-row-lines > li > :first-child \{\s*min-width: 0;\s*overflow-wrap: anywhere;\s*\}/)
        expect(css).toMatch(/\.ui-row-lines > li > \.ui-num \{\s*flex: none;\s*\}/)
    })

    it("a card spaces what's in it itself: a paragraph in it keeps no margins of its own", () => {
        // Found in the browser on Payroll (PR 141): an approved month's one
        // line stood in a card twice its height.
        expect(css).toMatch(/\.ui-card > p \{\s*margin: 0;\s*\}/)
    })

    it("is loaded once, by the root layout", () => {
        expect(readFileSync("app/layout.tsx", "utf8")).toContain("import '@/components/ui/ui.css'")
    })
})

describe("the building blocks page", () => {
    it("is the Super Admin's only", () => {
        const page = readFileSync("app/(dashboard)/dashboard/ui-kit/page.tsx", "utf8")
        expect(page).toMatch(/if \(viewer\?\.role !== 'SUPER_ADMIN'\) return <AccessDenied superAdmins \/>/)
    })
})

describe("a client's page and its records (DESIGN.md §5.5)", () => {
    it("the page header's back link goes to the page it belongs to, its arrow mirrored in Arabic", () => {
        const html = render(h(ui.PageHeader, { title: "Acme", back: { href: "/dashboard/clients", label: "Clients" } }))
        expect(html).toMatch(/<a class="ui-back-link" href="\/dashboard\/clients"><svg[^>]*class="ui-icon ui-flip"[^>]*>.*<\/svg>Clients<\/a><h1 class="ui-page-title">Acme<\/h1>/)
        expect(render(h(ui.PageHeader, { title: "Acme" }))).not.toContain("ui-back-link")
    })

    it("details are one fact to a row on a phone, in a dialog too", () => {
        const css = readFileSync("components/ui/ui.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "")
        // Every rule, with where it is and whether it's in a phone's media block.
        const rules: { selectors: string[]; body: string; at: number; phone: boolean }[] = []
        let depth = 0, phoneDepth = 0, from = 0
        for (let i = 0; i < css.length; i++) {
            if (css[i] === "{") {
                const head = css.slice(from, i).trim()
                depth++
                if (head.startsWith("@media (max-width: 767px)")) phoneDepth = depth
                else if (!head.startsWith("@")) {
                    const close = css.indexOf("}", i)
                    rules.push({ selectors: head.split(",").map(x => x.trim()), body: css.slice(i + 1, close), at: i, phone: phoneDepth > 0 })
                    i = close
                    depth--
                }
                from = i + 1
            } else if (css[i] === "}") {
                if (depth === phoneDepth) phoneDepth = 0
                depth--
                from = i + 1
            }
        }
        // Each selector that gives details more columns, overridden as specifically, and later, on a phone.
        for (const selector of [".ui-details", ".ui-dialog .ui-details"]) {
            const wide = rules.filter(r => !r.phone && r.selectors.includes(selector) && /grid-template-columns/.test(r.body))
            expect(wide.length, selector).toBeGreaterThan(0)
            const narrow = rules.filter(r => r.phone && r.selectors.includes(selector) && /grid-template-columns:\s*minmax\(0, 1fr\)/.test(r.body))
            expect(narrow.length, selector).toBeGreaterThan(0)
            expect(Math.max(...narrow.map(r => r.at)), selector).toBeGreaterThan(Math.max(...wide.map(r => r.at)))
        }
    })

    it("details are a list of labels and their values", () => {
        const html = render(h(ui.Details, { items: [{ label: "Owner", value: "Mona" }, { label: "Mobile", value: "0100" }] }))
        expect(html).toBe('<dl class="ui-details"><div class="ui-detail"><dt>Owner</dt><dd>Mona</dd></div><div class="ui-detail"><dt>Mobile</dt><dd>0100</dd></div></dl>')
    })

    it("a file's chip has its name with no extension, its type and its size; a remove button is named for it", () => {
        const saved = render(h(ui.FileChip, { name: "licence.pdf", size: 2_516_582, href: "https://x/licence.pdf", onRemove: () => {} }))
        expect(saved).toContain('<a href="https://x/licence.pdf" target="_blank" rel="noopener noreferrer" class="ui-file-open">')
        expect(saved).toContain('<span class="ui-visually-hidden">(opens in a new tab)</span>')
        expect(saved).toContain('<span class="ui-file-size">2.4 MB</span>')
        expect(saved).toContain('<span class="ui-file-name">licence</span>')
        expect(saved).toContain('<span class="ui-badge ui-badge-neutral">PDF</span>')
        expect(saved).toContain('aria-label="Remove licence"')
        // Picked but not saved yet: nothing to open.
        const picked = render(h(ui.FileChip, { name: "scan.png", size: 2048 }))
        expect(picked).not.toContain("<a ")
        expect(picked).not.toContain("ui-file-remove")
        locale = "ar"
        expect(render(h(ui.FileChip, { name: "scan.png", size: 2048, onRemove: () => {} }))).toContain('aria-label="إزالة scan"')
    })

    it("a saved photo or PDF opens in the window, and another file is a download under its own name", () => {
        const photo = render(h(ui.FileChip, { name: "gate.jpg", href: "/api/files/c1/misc/1-a.jpg", by: "Mona", on: "2026-12-24T09:00:00Z" }))
        expect(photo).toContain('<a href="/api/files/c1/misc/1-a.jpg" target="_blank" rel="noopener noreferrer" class="ui-file-open" aria-haspopup="dialog" data-file-name="gate.jpg" data-file-kind="photo" data-file-by="Mona" data-file-on="2026-12-24T09:00:00Z">')
        expect(photo).not.toContain("new tab")
        const sheet = render(h(ui.FileChip, { name: "accounts.xlsx", href: "/api/files/c1/misc/1-b.xlsx" }))
        expect(sheet).toContain('<a href="/api/files/c1/misc/1-b.xlsx" download="accounts.xlsx" class="ui-file-open">')
        expect(sheet).toContain('<span class="ui-badge ui-badge-neutral">Excel file</span>')
    })

    it("the file picker is a button, with the hint beside it and the input out of the way", () => {
        const html = render(h(ui.FilePicker, { label: "Attach files", hint: "Up to 4 MB each", accept: ".pdf", onFiles: () => {} }))
        expect(html).toContain('<button type="button" class="ui-btn ui-btn-secondary">')
        expect(html).toContain("Attach files</button>")
        expect(html).toContain('<span class="ui-hint">Up to 4 MB each</span>')
        expect(html).toMatch(/<input type="file" multiple="" accept=".pdf" class="ui-visually-hidden" tabindex="-1" aria-hidden="true"\/>/)
    })

    it("the file picker picks one file with multiple off, such as a cost's receipt, dropped or picked", () => {
        const html = render(h(ui.FilePicker, { label: "Attach receipt", hint: "Optional", accept: ".jpg", onFiles: () => {}, multiple: false }))
        expect(html).toMatch(/<input type="file" accept=".jpg" class="ui-visually-hidden" tabindex="-1" aria-hidden="true"\/>/)
        const source = readFileSync("components/ui/Files.tsx", "utf8")
        expect(source.slice(source.indexOf("export function FilePicker"))).toContain("give([...e.dataTransfer.files].slice(0, multiple ? undefined : 1))")
    })

    it("the file picker has Take a photo beside it where photos are taken, for phones and tablets alone", () => {
        const photos = render(h(ui.FilePicker, { label: "Attach files", hint: "", accept: ".jpg,.pdf", onFiles: () => {} }))
        expect(photos).toMatch(/<button type="button" class="ui-btn ui-btn-secondary ui-file-camera">(?:(?!<\/button>).)*Take a photo<\/button>/)
        expect(photos).toContain('accept="image/*" capture="environment"')
        expect(render(h(ui.FilePicker, { label: "Choose a file", hint: "", accept: ".xlsx", onFiles: () => {} }))).not.toContain("ui-file-camera")
        const css = readFileSync("components/ui/ui.css", "utf8")
        expect(css).toMatch(/\.ui-file-camera \{\s*display: none;\s*\}\s*@media \(hover: none\) and \(pointer: coarse\) \{\s*\.ui-file-camera \{\s*display: inline-flex;/)
    })

    it("the file picker takes a drop even while disabled, so the browser doesn't open the file in place of the page", () => {
        const source = readFileSync("components/ui/Files.tsx", "utf8")
        const picker = source.slice(source.indexOf("export function FilePicker"))
        expect(picker).not.toContain("if (disabled) return")
        expect(picker.match(/e\.preventDefault\(\)/g)).toHaveLength(2)
        expect(picker).toContain("if (!disabled) give([...e.dataTransfer.files]")
    })

    it("an expiry says Expired with the warning icon, or Expires soon, and nothing otherwise", () => {
        const expired = render(h(ui.ExpiryDate, { state: "expired", children: "1 Oct 2026" }))
        expect(expired).toContain('<span class="ui-expiry-date">1 Oct 2026</span>')
        expect(expired).toMatch(/<span class="ui-badge ui-badge-problem"><svg[^>]*>.*<\/svg>Expired<\/span>/)
        expect(render(h(ui.ExpiryDate, { state: "soon", children: "1 Nov 2026" }))).toContain('<span class="ui-badge ui-badge-waiting">Expires soon</span>')
        expect(render(h(ui.ExpiryDate, { state: null, children: "1 Dec 2027" }))).not.toContain("ui-badge")
        locale = "ar"
        expect(render(h(ui.ExpiryBadge, { state: "soon" }))).toContain("ينتهي قريبًا")
    })

    it("their styles keep to logical properties and tokens", () => {
        const css = readFileSync("components/ui/ui.css", "utf8")
        const block = css.slice(css.indexOf("/* A page that belongs to another"), css.indexOf("/* ── Page layout and sections"))
        expect(block.length).toBeGreaterThan(500)
        expect(block).not.toMatch(/\b(left|right)\s*:/)
        expect(block).not.toMatch(/(margin|padding)-(left|right)/)
        expect(block).not.toMatch(/#[0-9a-f]{3,6}\b/i)
    })
})

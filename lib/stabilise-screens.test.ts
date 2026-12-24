import { describe, it, expect } from "vitest"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

/**
 * Found by visiting every page as each kind of user, in both languages
 * (Super Admin, company Admin, Team Leader, Employee and a custom HR role),
 * and recording page errors and failed requests.
 */

describe("a page reached by typing its address", () => {
    it("New obligation tells somebody who may not create one so, instead of crashing", () => {
        // An Employee opening it asked for the colleague list, was refused,
        // and the page read .data of the refusal: a blank screen.
        const page = readFileSync("components/obligations/ObligationForm.tsx", "utf8")
        expect(page).toContain("const mayCreate = permissions.can('obligations.create')")
        expect(page).toContain("const allowed = initial ? permissions.can('obligations.edit_details') : mayCreate")
        expect(page).toContain("if (!allowed) return <AccessDenied />")
        // What it reads of the names-only list's answer (PR 371): its list, or nobody.
        expect(page).toContain("Array.isArray(result?.data) ? result.data : []")
    })
})

describe("the menu", () => {
    it("offers My payslips to people, not to the Super Admin, who has none", () => {
        // Who sees each of the side bar's pages is lib/side-bar.ts.
        const sideBar = readFileSync("lib/side-bar.ts", "utf8")
        expect(sideBar).toContain("case 'myPayslips': return !v.superAdmin")
        expect(readFileSync("components/DashboardShell.tsx", "utf8")).toContain("superAdmin: user?.role === 'SUPER_ADMIN'")
    })

    it("and while the Super Admin previews a role, shows it as the role would see it without asking for their payslips", () => {
        const page = readFileSync("app/(dashboard)/dashboard/documents/page.tsx", "utf8")
        expect(page).toContain("const previewing = !!(session?.user as any)?.preview")
        expect(page).toContain("const nobodysEmployee = previewing || (session?.user as any)?.role === 'SUPER_ADMIN'")
        expect(page).toContain("useSWR(userId && !nobodysEmployee ? `/api/users/${userId}/payslips` : null, fetcher)")
    })

    it("and the Super Admin reaching it by its address isn't sent looking for payslips they don't have", () => {
        // The menu no longer offers it, but the address still opened the page,
        // which asked for the Super Admin's payslips and got a 404.
        const page = readFileSync("app/(dashboard)/dashboard/documents/page.tsx", "utf8")
        expect(page).toContain("(session?.user as any)?.role === 'SUPER_ADMIN'")
        // Their list is empty, not asked for. A failed load says so on its own since PR 154 (lib/my-payslips.test.ts).
        expect(page).toContain("nobodysEmployee ? [] : null")
    })
})

/**
 * Found by visiting every page at phone width (390px) as each kind of user,
 * in both languages, and measuring what made the page scroll sideways.
 */
describe("at phone width", () => {
    it("a row of tabs scrolls by itself, not the whole page", () => {
        // The company settings tabs and the role-requests tabs ran past the
        // screen's edge, so the page could be dragged sideways.
        // They're the building blocks' tabs now, whose row scrolls within
        // itself (lib/phone-tabs.test.ts), and the old toggle is gone (PR 205).
        const css = readFileSync("components/ui/ui.css", "utf8")
        expect(css.match(/\.ui-tabs,\s*\.ui-tablinks\s*\{([^}]*)\}/)?.[1] ?? "").toContain("overflow-x: auto")
        expect(existsSync("components/SegmentedToggle.tsx")).toBe(false)
    })

    it("the task list's cards fit the screen", () => {
        // The list was a grid whose one column was sized to its widest card's
        // content: 380px of cards in a 326px space. It's the building
        // blocks' list now, whose phone cards are the screen's width and wrap
        // what doesn't fit.
        const list = readFileSync("app/(dashboard)/dashboard/tasks/TasksClient.tsx", "utf8")
        expect(list).toContain("<DataList")
        expect(list).not.toContain("gridTemplateColumns")
        const css = readFileSync("components/ui/ui.css", "utf8")
        expect(css).toMatch(/\.ui-item-detail,\n\.ui-meta \{\n  overflow-wrap: anywhere;/)
    })

    it("the dashboard's grids never ask for more than the screen has", () => {
        // Their columns had fixed minimums up to 400px, so the Obligations
        // section on an Employee's dashboard was 400px in a 326px space.
        // It now lays out with the building blocks, whose grids give way on a
        // narrow screen: min(Npx, 100%) is the same on a wide screen and the
        // screen's width on a narrow one.
        const page = readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8")
        expect(page).not.toContain("gridTemplateColumns")
        expect(page).toContain("<Columns>")
        const css = readFileSync("components/ui/ui.css", "utf8")
        expect(css).toContain("grid-template-columns: repeat(auto-fit, minmax(min(360px, 100%), 1fr));")
        expect(css).toContain("grid-template-columns: repeat(auto-fit, minmax(min(160px, 100%), 1fr));")
    })

    it("no grid on any screen asks for a column wider than the screen has", () => {
        // A fixed minimum of 350px put the Employees, Day off and Requests
        // cards 350px wide in a 326px space, their right edge cut off.
        // min(Npx, 100%) is the same on a wide screen and gives way on a
        // narrow one.
        const screens = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
            e.isDirectory() ? screens(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : [])
        const fixed = [...screens("app"), ...screens("components")]
            .filter(f => /minmax\(\d+px, *1fr\)/.test(readFileSync(f, "utf8")))
        expect(fixed).toEqual([])
    })

    it("the Super Admin's four figures stack rather than run off the screen", () => {
        // Two to a row needed ~336px in a 326px column: the right-hand
        // tiles were cut off. They're the building blocks' total tiles now,
        // whose columns give way on a narrow screen; the old grid's rules
        // went with the old styles (PR 223).
        const css = readFileSync("app/globals.css", "utf8")
        expect(css).not.toMatch(/minmax\(\d+px, *1fr\)/)
        const page = readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8")
        const overview = page.slice(page.indexOf("if (superAdmin && !recordCompanyId) {"))
        expect(overview.slice(0, overview.indexOf("t('global_task_status')"))).toContain("<TotalTiles items={[")
        expect(readFileSync("components/ui/ui.css", "utf8")).toMatch(/\.ui-tiles \{\n  display: grid;\n  grid-template-columns: repeat\(auto-fit, minmax\(min\(160px, 100%\), 1fr\)\);/)
    })
})

/**
 * Found by visiting every page in the dark theme as each kind of user and
 * measuring the contrast of every piece of text against what is behind it.
 */
describe("in the dark theme", () => {
    it("the audit log's total is the pager's, as every other list's is", () => {
        // It was white on --text-strong: near-white in the dark theme, 1.04:1,
        // then a chip of its own. It's the building blocks' pager now, which
        // says how many there are (lib/super-admin-audit-logs.test.ts).
        const page = readFileSync("app/(dashboard)/dashboard/audit-logs/page.tsx", "utf8")
        expect(page).toContain("<Pager ")
        expect(page).toContain("countOf(t, locale, listed.total, 'logged')")
        expect(page).not.toContain("var(--text-strong)")
    })
})


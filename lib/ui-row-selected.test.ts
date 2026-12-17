import { describe, it, expect } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"

/**
 * Kept from the Super Admin's access lists' tests when role change requests
 * and access reviews left the app (LATER_CHANGES_PLAN.md §7.59): the building
 * block and the shared Role list they used, which other screens still do.
 */

describe("a row", () => {
    it("can be the one you came to see, and carry more than one note", async () => {
        const { Row } = await import("@/components/ui")
        const html = renderToStaticMarkup(h("ul", null, h(Row, { title: "Collector", tone: "selected", note: ["Let collectors see tasks.", "Response: done"] })))
        expect(html).toContain('<li data-tone="selected">')
        expect(html).toContain('<span class="ui-item-note">Let collectors see tasks.</span><span class="ui-item-note">Response: done</span>')
        const css = readFileSync("components/ui/ui.css", "utf8")
        expect(css).toMatch(/\.ui-rows > li\[data-tone="selected"\] \{\s*background: var\(--brand-tint\);/)
        const design = readFileSync("DESIGN.md", "utf8").replace(/\s+/g, " ")
        expect(design).toContain("The row you came to see, such as the one a notification opened, has `--brand-tint` behind it")
        expect(design).toContain("A list with one filter and no search")
    })
})

describe("the Role list for giving a role", () => {
    it("comes from the same roles on a person's profile and on Add employee", () => {
        expect(readFileSync("lib/useAssignableRoles.ts", "utf8")).toContain("export function useAssignableRoles(")
        expect(readFileSync("components/EmployeeProfileForm.tsx", "utf8")).toContain("useAssignableRoles(companyId, picksRole)")
        expect(readFileSync("app/(dashboard)/dashboard/employees/new/page.tsx", "utf8")).toContain("useAssignableRoles(companyId)")
    })
})

import { describe, expect, it } from "vitest"
import { readFileSync } from "fs"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

// The connection badge as the approved mockup draws it (canvas
// N9tvb9q6XEB2LELjQ19Cuc, "No connection badge (#545)"): in the top bar, not
// a ribbon over the page; light red offline, green for 3 seconds when back,
// an icon in each state; buttons that need the internet greyed out offline.
describe("the connection badge", () => {
    const badge = readFileSync("components/ConnectionBadge.tsx", "utf8")
    const status = readFileSync("components/ConnectionStatus.tsx", "utf8")
    const css = readFileSync("components/ui/ui.css", "utf8")
    const rule = (selector: string) => {
        const at = css.indexOf(`\n${selector} {`)
        expect(at, selector).toBeGreaterThan(-1)
        return css.slice(at, css.indexOf("}", at))
    }

    it("sits in both top bars, after the spacer, so it covers no page button", () => {
        for (const file of ["components/DashboardHeader.tsx", "components/portal/PortalTopBar.tsx"]) {
            expect(readFileSync(file, "utf8"), file).toMatch(/<span className="ui-topbar-spacer" \/>\s*<ConnectionBadge \/>/)
        }
    })

    it("has an icon in each state, so it reads without its colour", () => {
        expect(badge).toMatch(/data-tone="problem">\s*<Icon icon=\{WifiSlashIcon\}/)
        expect(badge).toMatch(/data-tone="good">\s*<Icon icon=\{WifiHighIcon\}/)
    })

    it("is light red offline and green when the connection is back", () => {
        expect(rule(".ui-connection-badge")).toContain("background: var(--status-problem-bg);")
        expect(rule('.ui-connection-badge[data-tone="good"]')).toContain("background: var(--status-good-bg);")
    })

    it("stays while offline and goes 3 seconds after the connection returns", () => {
        expect(badge).toContain("{!online && (")
        expect(badge).toContain("timer = setTimeout(() => setRestored(false), 3000)")
    })

    it("says it in the approved words", () => {
        expect(en.connection_offline).toBe("No internet connection")
        expect(en.connection_restored).toBe("Connected again")
        expect(ar.connection_offline).toBe("لا يوجد اتصال بالإنترنت")
        expect(ar.connection_restored).toBe("عاد الاتصال")
    })

    it("shows in a corner only on a page with no top bar", () => {
        expect(status).toContain("<ConnectionBadge corner />")
        expect(rule("body:has(.ui-topbar) .ui-connection-corner")).toContain("display: none;")
    })

    it("is its icon alone on a phone, the words kept for screen readers", () => {
        expect(badge.match(/<span className="ui-connection-words">/g)).toHaveLength(2)
        const phone = css.slice(css.indexOf("@media (max-width: 599px) {\n  .ui-connection-badge {"))
        expect(phone).toMatch(/\.ui-connection-badge \{\s*inline-size: 32px;/)
        expect(phone).toMatch(/\.ui-connection-words \{[^}]*clip-path: inset\(50%\);/)
    })

    it("starts the toasts below the corner badge, not under it", () => {
        const stack = rule("body:not(:has(.ui-topbar)):has(.ui-connection-corner .ui-connection-badge) .ui-toasts")
        expect(stack).toContain("inset-block-start: calc(2 * var(--space-4) + 32px);")
        expect(rule(".ui-connection-badge")).toContain("block-size: 32px;")
    })

    it("greys out buttons that need the internet while offline, and says why", () => {
        expect(status).toContain("root.dataset.offline = 'true'")
        expect(status).toContain("root.style.setProperty('--needs-online', JSON.stringify(t('connection_needs_online')))")
        const off = 'html[data-offline] :is(.ui-page-actions .ui-btn, button[type="submit"]):not([data-works-offline], [aria-expanded], [aria-haspopup])'
        expect(rule(off)).toContain("pointer-events: none;")
        expect(rule(`${off}::before`)).toContain("mask: url(")
        expect(rule("html[data-offline] .ui-page-actions:has(.ui-btn:not([data-works-offline], [aria-expanded], [aria-haspopup]))::after")).toContain('content: var(--needs-online, "");')
    })

    it("leaves Print and menu buttons working offline", () => {
        for (const file of ["components/TerminalGuidePage.tsx", "components/tax/TaxStatement.tsx", "app/(dashboard)/dashboard/documents/payslip/[id]/page.tsx",
            "app/(dashboard)/dashboard/documents/settlement/[id]/page.tsx", "app/(dashboard)/dashboard/clients/[id]/statement/page.tsx", "app/(dashboard)/dashboard/costs/expenses/statement/page.tsx"]) {
            expect(readFileSync(file, "utf8"), file).toContain("onClick={() => window.print()} data-works-offline>")
        }
    })

    it("keeps one toast for a save stopped offline", () => {
        expect(status).toContain("'error', { connection: true })")
    })
})

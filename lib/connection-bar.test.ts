import { describe, expect, it } from "vitest"
import { readFileSync } from "fs"

// The No connection bar as the approved mockup shows it (canvas
// KwRyaaZ6ZfZ7yeWRRX5TAf, §7.31): a Wi-Fi icon beside its words, crossed out
// while offline, over a hairline in the bar's own colour.
describe("the No connection bar", () => {
    const bar = readFileSync("components/ConnectionStatus.tsx", "utf8")
    const css = readFileSync("components/ui/ui.css", "utf8")

    it("shows a crossed-out Wi-Fi icon offline and a Wi-Fi icon when back", () => {
        expect(bar).toContain("<Icon icon={WifiSlashIcon} size={16} />{t('connection_offline')}")
        expect(bar).toContain("<Icon icon={WifiHighIcon} size={16} />{t('connection_restored')}")
    })

    it("centres the icon and words over a hairline in each tone", () => {
        const rule = css.slice(css.indexOf(".ui-connection-banner {"), css.indexOf("@media print", css.indexOf(".ui-connection-banner {")))
        expect(rule).toContain("justify-content: center;")
        expect(rule).toContain("min-height: 36px;")
        expect(rule).toContain("border-block-end: 1px solid color-mix(in srgb, var(--status-waiting-fg) 30%, transparent);")
        expect(rule).toContain("border-block-end-color: color-mix(in srgb, var(--status-good-fg) 30%, transparent);")
    })

    it("keeps one toast for a save stopped offline", () => {
        expect(bar).toContain("'error', { connection: true })")
    })
})

import { describe, it, expect, vi, beforeEach } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { COMMANDS } from "../../tax-agent/src/main"
import { readClients } from "../../tax-agent/src/clients"
import { ar } from "../translations/ar"
import { en } from "../translations/en"
import { encodeGrants } from "../permissions/grants"
import { inlineCode } from "../attendance/setup-guide"
import { resolveTitleKey } from "../page-title"
import { PAGE_MODULE_ROUTES } from "../features/routes"
import { SAMPLE_LOGIN, taxGuideHref, taxSetupGuide } from "./setup-guide"

/** The tax server's setup steps (TAX_SERVER_PLAN.md §2), as the approved mockup draws them. */

const state = { locale: "en" as "en" | "ar", user: {} as any, swr: {} as Record<string, any> }
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: state.user }, status: "authenticated" }) }))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: state.locale, isRtl: state.locale === "ar", t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), usePathname: () => "/dashboard/settings/tax-server-guide", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/lib/useHydrated", () => ({ useHydrated: () => true }))
vi.mock("swr", () => ({ default: (key: string | null) => ({ data: undefined, error: undefined, ...(key ? state.swr[key] : {}) }) }))

const SERVER = "https://nizmo.vercel.app"
const guide = (over = {}) => taxSetupGuide({ superAdmin: false, server: SERVER, shell: "CMD", ...over })
const lines = (over = {}) => guide(over).flatMap(step => step.lines)
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim()

beforeEach(() => {
    state.locale = "en"
    state.user = { id: "u1", role: "ADMIN", companyId: "c1", grants: encodeGrants({ "tax.manage_server": "COMPANY" } as any) }
    state.swr = { "/api/company-messages/server": { data: { data: { server: null } } } }
})

describe("the steps", () => {
    it("are five, then what to do if something goes wrong", () => {
        expect(guide().map(step => en[step.title])).toEqual(["At the office, before the agent", "Install the agent", "Connect it to Nizmo", "Add the clients' logins", "Start it", "If something goes wrong"])
    })

    it("type only commands the programs have", () => {
        const typed = lines().flatMap(line => line.code?.split("\n") ?? [])
        const agent = typed.filter(line => line.startsWith("nizmo-tax-agent.exe ")).map(line => line.slice("nizmo-tax-agent.exe ".length))
        expect(agent).toHaveLength(5)
        for (const line of agent) expect(COMMANDS.some(command => line === command || line.startsWith(`${command} `)), line).toBe(true)
        // The Windows service's own (tax-agent/service, WinSW).
        expect(typed.filter(line => line.startsWith("nizmo-tax-agent-service.exe ")).map(line => line.split(" ")[1])).toEqual(["install", "start", "status"])
    })

    it("are the README's: every command, the package and its folder", () => {
        const readme = readFileSync("tax-agent/README.md", "utf8")
        for (const line of lines().flatMap(l => l.code?.split("\n") ?? [])) expect(readme, line).toContain(line)
        expect(readme).toContain("nizmo-tax-agent-windows")
        expect(readFileSync(".github/workflows/tax-agent.yml", "utf8")).toMatch(/name: nizmo-tax-agent-windows/)
        expect(readFileSync(".github/workflows/tax-agent.yml", "utf8")).toMatch(/^name: Tax agent$/m)
    })

    it("say the words the program prints", () => {
        expect(inlineCode(en.tax_guide_enrol_see)).toContainEqual({ code: "Enrolled as" })
        expect(readFileSync("tax-agent/src/main.ts", "utf8")).toContain("Enrolled as")
        expect(inlineCode(en.tax_guide_check_see)).toContainEqual({ code: "Run:" })
        expect(readFileSync("tax-agent/src/run.ts", "utf8")).toContain("Run: ")
    })

    it("name what's on screen as it's named there, in both languages", () => {
        const named = (key: keyof typeof en, words: typeof en | typeof ar) => words[key].split("**").filter((_, i) => i % 2 === 1)
        for (const words of [en, ar]) {
            expect(named("tax_guide_numbers", words)).toEqual([words.tax_match_title])
            expect(named("tax_guide_add", words)).toEqual([words.tax_server_title, words.tax_server_add])
            expect(named("tax_guide_source", words)).toEqual([words.tax_source_title, words.tax_source_OFFICE_SERVER])
            expect(named("tax_guide_silent", words)).toEqual([words.tax_server_health_SILENT])
            expect(named("tax_guide_move", words)).toEqual([words.tax_server_move])
        }
    })

    it("tell the Super Admin where the package is built, and anyone else to ask for it", () => {
        expect(lines({ superAdmin: true }).map(l => l.text)).toContain("tax_guide_package_sa")
        expect(lines({ superAdmin: true }).map(l => l.text)).not.toContain("tax_guide_package")
        expect(lines().map(l => l.text)).not.toContain("tax_guide_package_sa")
    })
})

describe("the page", () => {
    const page = async (companyId?: string) => {
        const { default: TaxServerGuidePage } = await import("@/components/tax-server/TaxServerGuidePage")
        // In place only while it's drawn: what it imports asks for a window's document.
        vi.stubGlobal("window", { location: { origin: "https://nizmo.example" } })
        try {
            return renderToStaticMarkup(h(TaxServerGuidePage, { companyId }))
        } finally {
            vi.unstubAllGlobals()
        }
    }

    it("goes back to the Client portal tab, prints, and types the address it's opened at", async () => {
        const html = await page()
        expect(html).toContain('href="/dashboard/settings?tab=client_portal"')
        expect(html).toContain("nizmo-tax-agent.exe enrol https://nizmo.example K7QD-2MXP")
        expect(text(html)).toContain("With commands for Command Prompt . Printed on")
        expect(readFileSync("components/tax-server/TaxServerGuidePage.tsx", "utf8")).toContain("onClick={() => window.print()}")
    })

    it("shows the file's three columns in the order the program reads them, with no password in it", async () => {
        const html = await page()
        expect(text(html)).toContain(`Tax number Username Password ${SAMPLE_LOGIN.taxNumber} ${SAMPLE_LOGIN.username} ••••••••`)
        expect(readFileSync("tax-agent/src/clients.ts", "utf8")).toMatch(/const \[taxNumber = "", username = ""\] = [^\n]+\n\s+const password = cells\[2\]/)
        expect(readClients).toBeTypeOf("function")
        state.locale = "ar"
        expect(text(await page())).toContain("رقم التسجيل الضريبي اسم المستخدم كلمة المرور")
    })

    it("writes the agent's commands for PowerShell", async () => {
        const { TaxGuideSteps } = await import("@/components/tax-server/TaxServerGuidePage")
        const html = renderToStaticMarkup(h(TaxGuideSteps, { superAdmin: false, server: SERVER, shell: "POWERSHELL" }))
        const boxes = [...html.matchAll(/<pre[^>]*><code>([^<]*)<\/code>/g)].flatMap(m => m[1].split("\n"))
        for (const line of boxes.filter(l => l.includes("nizmo-tax-agent"))) expect(line).toMatch(/^\.\\nizmo-tax-agent(-service)?\.exe /)
        expect(boxes).toContain(".\\nizmo-tax-agent-service.exe start")
        expect(text(html)).toContain("Open PowerShell as administrator")
    })

    it("refuses whoever may not set the server up, and still helps when the server only fails to answer", async () => {
        const own = "/api/company-messages/server"
        state.swr = { [own]: { error: Object.assign(new Error("x"), { status: 404 }) } }
        expect(await page()).not.toContain("nizmo-tax-agent")
        state.swr = { [own]: { error: Object.assign(new Error("x"), { status: 500 }) } }
        expect(await page()).toContain("nizmo-tax-agent.exe enrol")
        // A company's page by its address is the Super Admin's alone.
        expect(await page("c1")).not.toContain("nizmo-tax-agent")
    })
})

it("has its addresses, its package's gate and its title", () => {
    expect(taxGuideHref("c 9", false)).toBe("/dashboard/settings/tax-server-guide")
    expect(taxGuideHref("c 9", true)).toBe("/dashboard/companies/c%209/settings/tax-server-guide")
    expect(PAGE_MODULE_ROUTES).toContainEqual(["/dashboard/settings/tax-server-guide", "TAX_POSITION"])
    expect(readFileSync("app/(dashboard)/dashboard/settings/tax-server-guide/layout.tsx", "utf8")).toContain("guardModule('TAX_POSITION')")
    expect(resolveTitleKey("/dashboard/settings/tax-server-guide")).toBe("tax_guide_button")
    expect(readFileSync("components/tax-server/TaxServerCard.tsx", "utf8")).toContain("<GuideLink label={t('tax_guide_button')} href={taxGuideHref(companyId, superAdmin)} />")
})

import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { en } from "./translations/en"
import { ar } from "./translations/ar"
import { COMPANY_SETTINGS_TABS, settingsTab } from "./company-settings-tabs"
import { leavingHref, unsavedGuard } from "./useUnsavedChanges"
import { startsNavigation } from "./navigation-progress"

/**
 * The company settings tabs (ATTENDANCE_PLAN.md §5.1): one registry, and a
 * page that shows every entry in it. The cards themselves are unchanged and
 * keep their own tests.
 */

const TABS = readFileSync("components/CompanySettingsTabs.tsx", "utf8")
const PAGE = readFileSync("app/(dashboard)/dashboard/companies/[id]/settings/page.tsx", "utf8")

describe("the company settings tabs", () => {
    it("name every tab in both languages", () => {
        for (const tab of COMPANY_SETTINGS_TABS) {
            expect((en as Record<string, string>)[tab.labelKey], `en ${tab.labelKey}`).toBeTruthy()
            expect((ar as Record<string, string>)[tab.labelKey], `ar ${tab.labelKey}`).toBeTruthy()
        }
    })

    it("show something on every tab, and have no tab the registry does not list", () => {
        const shown = [...TABS.matchAll(/tab === '(\w+)'/g)].map(m => m[1])
        expect([...new Set(shown)].sort()).toEqual(COMPANY_SETTINGS_TABS.map(t => t.key).sort())
    })

    it("keep every card the page had", () => {
        for (const card of ["CompanyGeneralCard", "CompanyLogoCard", "CompanyPayrollCard", "CompanyRolesCard", "CompanyModulesCard"]) {
            expect(TABS, card).toMatch(new RegExp(`<${card}[\\s/>]`))
        }
        expect(PAGE).toMatch(/<CompanySettingsTabs[\s/>]/)
    })

    it("put each field in one tab", () => {
        const fields = COMPANY_SETTINGS_TABS.flatMap(t => [...t.fields])
        expect(new Set(fields).size).toBe(fields.length)
        for (const tab of COMPANY_SETTINGS_TABS) {
            for (const field of (tab as { superAdminOnly?: readonly string[] }).superAdminOnly ?? []) expect(tab.fields).toContain(field)
        }
    })

    it("open on the first tab shown, from the URL otherwise", () => {
        expect(COMPANY_SETTINGS_TABS[0].key).toBe("general")
        expect(TABS).toContain("?? tabs[0]?.key")
        expect(settingsTab("payroll")?.key).toBe("payroll")
        expect(settingsTab("nonsense")).toBeUndefined()
        expect(TABS).toContain("searchParams.get('tab')")
    })

    it("ask before leaving unsaved edits", () => {
        // Every card with a Save button says when it holds edits.
        expect(readFileSync("components/CompanyPayrollCard.tsx", "utf8")).toContain("useReportUnsaved('payroll', dirty)")
        expect(readFileSync("components/CompanyModulesCard.tsx", "utf8")).toContain("useReportUnsaved('modules', isDirty)")
        expect(readFileSync("components/CompanySettingsAccessCard.tsx", "utf8")).toContain("useReportUnsaved('access', dirty)")
        // The access review switch, on the Roles tab.
        expect(readFileSync("components/AccessReviewSetting.tsx", "utf8")).toContain("useReportUnsaved('access-review', dirty)")
        expect(TABS).toContain("if (dirty) setLeavingFor({ tab: next })")
    })

    it("count the access review switch as saved once it is, not once the page has read it back (review on #5)", () => {
        // It compared with the setting it was given, which changes only after
        // a fresh read: until then Save stayed on and leaving asked about
        // edits already kept, and for good if that read failed.
        const review = readFileSync("components/AccessReviewSetting.tsx", "utf8")
        expect(review).toContain("const dirty = enabled !== saved.enabled || months !== saved.months")
        const save = review.slice(review.indexOf("const save = async"))
        const kept = save.indexOf("setSaved({ enabled, months })")
        expect(kept).toBeGreaterThan(save.indexOf("if (!res.ok) return"))
        expect(kept).toBeLessThan(save.indexOf("onSaved()"))
    })

    it("ask before a card's own way out too: the Roles tab's Preview (review on #5)", () => {
        // Preview moved to the dashboard with router.push, which neither the
        // link guard nor the browser's prompt sees: an access review edit on
        // the same tab was dropped without a word.
        const changes: boolean[] = [], asked: Array<() => void> = []
        let gone = 0
        const guard = unsavedGuard(d => changes.push(d), go => asked.push(go))
        guard.leave(() => gone++)
        expect(gone).toBe(1)
        expect(asked).toHaveLength(0)

        guard.report("access-review", true)
        guard.leave(() => gone++)
        expect(gone).toBe(1)
        expect(asked).toHaveLength(1)
        // Only once the person chooses to discard the edits.
        asked[0]()
        expect(gone).toBe(2)

        guard.report("access-review", false)
        guard.leave(() => gone++)
        expect(gone).toBe(3)
        expect(asked).toHaveLength(1)
        expect(changes).toEqual([true, false])

        expect(TABS).toContain("<UnsavedChangesProvider onChange={setDirty} onLeave={go => setLeavingFor({ go })}>")
        expect(TABS).toContain("if ('go' in next) return next.go()")
        const roles = readFileSync("components/CompanyRolesCard.tsx", "utf8")
        // Preview is in each role's menu since part 4b.
        expect(roles).toContain("onSelect: () => leave(() => preview(role))")
        expect(roles).not.toContain("onSelect: () => preview(role)")
    })

    it("keep the edits guarded until Preview has gone, and stay if it fails (review on #49)", () => {
        // Discarding switched the guard off before Preview's session update,
        // which can wait or fail: meanwhile, or for good after a failure, the
        // edits still on screen could be left by a link without a word.
        // The building blocks' dialog's Discard runs leave() (company settings part 1).
        const confirm = TABS.slice(TABS.indexOf("const leave = () => {"))
        expect(confirm.indexOf("if ('go' in next) return next.go()")).toBeGreaterThan(-1)
        expect(confirm.indexOf("if ('go' in next) return next.go()")).toBeLessThan(confirm.indexOf("setDirty(false)"))
        // A failed update comes back without the preview: it says so and
        // stays. Sent itself since LATER_CHANGES_PLAN.md §7.23
        // (lib/preview-exit.test.ts).
        const roles = readFileSync("components/CompanyRolesCard.tsx", "utf8")
        const preview = roles.slice(roles.indexOf("const preview = async"), roles.indexOf("replacePage('/dashboard')") + 40)
        expect(preview).toContain("await postSessionUpdate({ previewRoleId: role.id })")
        expect(preview.indexOf("if (!previewOn(session)) return showToast(t('error_generic'), 'error')")).toBeGreaterThan(-1)
        expect(preview.indexOf("if (!previewOn(session))")).toBeLessThan(preview.indexOf("replacePage('/dashboard')"))
    })

    it("don't ask a second time once Preview has started it: the page loads past the browser's own question (review on #451)", () => {
        // Discarding keeps the guard on while Preview waits on the server,
        // and the whole page loads again once it has started: the browser
        // asked about the edits again, and staying kept a page with no note
        // while the preview was on. Only once it has started
        // (lib/preview-exit.test.ts).
        const roles = readFileSync("components/CompanyRolesCard.tsx", "utf8")
        const preview = roles.slice(roles.indexOf("const preview = async"), roles.indexOf("const save = async"))
        expect(preview).toContain("replacePage('/dashboard')")
        expect(preview).not.toContain("window.location")
        expect(preview.indexOf("if (!previewOn(session))")).toBeLessThan(preview.indexOf("replacePage('/dashboard')"))
        // The settings' own question listens as every other does, after replacePage's.
        const unsaved = readFileSync("lib/useUnsavedChanges.tsx", "utf8")
        expect(unsaved).toContain("window.addEventListener('beforeunload', warn)")
        expect(unsaved).not.toMatch(/addEventListener\('beforeunload', warn, (true|\{)/)
    })

    describe("and before leaving the page by a link", () => {
        const here = "https://nizmo.test/dashboard/companies/c1/settings?tab=payroll"
        const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false }
        const link = (href: string, extra: object = {}) => ({ href: new URL(href, here).href, ...extra })

        it("asks about a link to another page of the site: the sidebar, the back link", () => {
            expect(leavingHref(link("/dashboard/tasks"), click, here)).toBe("/dashboard/tasks")
            expect(leavingHref(link("/dashboard/companies"), click, here)).toBe("/dashboard/companies")
            expect(leavingHref(link("?tab=modules"), click, here)).toBe("/dashboard/companies/c1/settings?tab=modules")
        })

        it("not about one that leaves nothing behind", () => {
            expect(leavingHref(null, click, here)).toBeNull()
            expect(leavingHref(link("https://example.com/x"), click, here)).toBeNull()
            expect(leavingHref(link("/dashboard/tasks", { target: "_blank" }), click, here)).toBeNull()
            expect(leavingHref(link("/api/roles/export", { download: true }), click, here)).toBeNull()
            expect(leavingHref(link("/dashboard/tasks"), { ...click, ctrlKey: true }, here)).toBeNull()
            expect(leavingHref(link("/dashboard/tasks"), { ...click, button: 1 }, here)).toBeNull()
            expect(leavingHref(link("#top"), click, here)).toBeNull()
        })

        it("only prevents the click: the link's own click still runs, and the progress bar doesn't start (review on #5)", () => {
            // The click was stopped, so a sidebar link's own click, which
            // closes the sidebar on a phone, never ran: confirmed, the next
            // page opened under the sidebar. And the progress bar, listening
            // on the document first, had already started and ran on after Cancel.
            const guard = readFileSync("lib/useUnsavedChanges.tsx", "utf8")
            const links = guard.slice(guard.indexOf("export function useGuardLinks"), guard.indexOf("export function useUnsavedState"))
            expect(links).toContain("e.preventDefault()")
            expect(links).not.toMatch(/stopPropagation|stopImmediatePropagation/)
            // On the window, so before the progress bar's listener on the document.
            expect(links).toContain("window.addEventListener('click', onClick, true)")
            expect(readFileSync("components/NavigationProgress.tsx", "utf8")).toContain("document.addEventListener('click', onClick, true)")
            const sidebarLink = { href: new URL("/dashboard/tasks", here).href, target: "", hasAttribute: () => false }
            expect(startsNavigation(click, sidebarLink, here)).toBe(true)
            expect(startsNavigation({ ...click, defaultPrevented: true }, sidebarLink, here)).toBe(false)
            // The sidebar's links close its drawer in their own click (components/SideBar.tsx).
            expect(readFileSync("components/SideBar.tsx", "utf8")).toContain("onClick={asDialog ? onClose : undefined}")
        })

        it("is wired to the tabs, and the back link is a link", () => {
            expect(TABS).toContain("useGuardLinks(dirty, href => setLeavingFor({ href }))")
            // The page header's back link, a Link (company settings part 1).
            expect(PAGE).toContain("back={{ href: '/dashboard/companies'")
        })
    })

    it("the General tab's control has a name a screen reader can say", () => {
        // Found by running axe on every page: a checkbox sat beside its text
        // without a label. It's a button now (company settings part 1), named
        // by its own text, in a row named by the setting it changes.
        const card = readFileSync("components/CompanyGeneralCard.tsx", "utf8")
        expect(card).toContain("title={t('auto_verify_location_label')}")
        expect(card).toContain("{t(autoVerifyLocation ? 'settings_turn_off' : 'settings_turn_on')}")
    })
})

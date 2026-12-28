import { describe, it, expect } from "vitest"
import { resolveTitleKey, buildTitle, ownsItsTitle, APP_NAME } from "@/lib/page-title"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"

// The failure mode this guards: a route mapped to a translation key that does
// not exist in one of the languages, which leaves the page out of its tab. Four
// of the keys in the first draft of this map were exactly that.

const ROUTES = [
    "/dashboard",
    "/dashboard/tasks",
    "/dashboard/tasks/abc-123",
    "/dashboard/obligations",
    "/dashboard/obligations/abc-123",
    "/dashboard/requests",
    "/dashboard/requests/history",
    "/dashboard/day-off-requests",
    "/dashboard/records",
    "/dashboard/records/abc",
    "/dashboard/costs",
    "/dashboard/costs/expenses/statement",
    "/dashboard/employees",
    "/dashboard/employees/abc/history",
    "/dashboard/clients",
    "/dashboard/super-admins",
    "/dashboard/companies",
    "/dashboard/companies/abc/payments",
    "/dashboard/packages",
    "/dashboard/all-users",
    "/dashboard/audit-logs",
    "/dashboard/health",
    "/dashboard/system-settings",
    "/dashboard/security-settings",
    "/dashboard/profile-requests",
    "/dashboard/usernames",
    "/dashboard/maintenance",
    "/portal",
    "/portal/tax-authority",
    "/portal/documents",
    "/portal/statements",
    "/portal/statements/abc-123",
    "/portal/password",
    "/portal/security",
    "/portal/notification-preferences",
]

describe("every route's title key exists in both locales", () => {
    for (const route of ROUTES) {
        it(route, () => {
            const key = resolveTitleKey(route)
            expect(key).not.toBeNull()
            // Anything under /dashboard that has no entry of its own still
            // matches the /dashboard prefix and resolves to "dashboard" — a
            // real key in both locales, so it passes every assertion below
            // while the tab says the wrong thing. That is not hypothetical:
            // this fixture kept two routes after their entries were removed,
            // and went on passing. A route in this list is here because it
            // has a name of its own.
            if (route !== "/dashboard") {
                expect(key, `${route} falls through to the generic dashboard title`).not.toBe("dashboard")
            }
            expect(en, `missing "${key}" in en`).toHaveProperty(key!)
            expect(ar, `missing "${key}" in ar`).toHaveProperty(key!)
            expect(String((en as any)[key!]).length).toBeGreaterThan(0)
            expect(String((ar as any)[key!]).length).toBeGreaterThan(0)
        })
    }
})

describe("prefix resolution", () => {
    it("a longer prefix wins over a shorter one", () => {
        // /requests/history must not be swallowed by /requests.
        expect(resolveTitleKey("/dashboard/requests/history")).toBe("history")
        expect(resolveTitleKey("/dashboard/requests")).toBe("requests")
    })

    it("the bare dashboard does not swallow its children", () => {
        expect(resolveTitleKey("/dashboard")).toBe("dashboard")
        expect(resolveTitleKey("/dashboard/tasks")).toBe("tasks")
    })

    it("matches on a path segment, never a partial word", () => {
        // /dashboard/taskspecial is not the tasks page.
        expect(resolveTitleKey("/dashboard/taskspecial")).toBe("dashboard")
    })

    it("an unknown route outside the dashboard resolves to nothing", () => {
        expect(resolveTitleKey("/login")).toBeNull()
        expect(resolveTitleKey("/")).toBeNull()
    })
})

describe("buildTitle", () => {
    it("is the page, then the company, so a narrow tab still says which page it is", () => {
        expect(buildTitle("Obligations", "Nile Works")).toBe("Obligations — Nile Works")
        expect(buildTitle("الالتزامات", "أعمال النيل")).toBe("الالتزامات — أعمال النيل")
    })

    it("is Nizmo's with no company: the Super Admin's, the terms and the privacy policy", () => {
        for (const none of [undefined, null, ""]) expect(buildTitle("Obligations", none)).toBe(`Obligations — ${APP_NAME}`)
    })

    it("falls back to the bare name rather than a dangling dash", () => {
        expect(buildTitle(null)).toBe(APP_NAME)
        expect(buildTitle(null, "Nile Works")).toBe("Nile Works")
    })
})

describe("pages with a title of their own", () => {
    it("a client's tax position statement, on either side, which names its PDF", () => {
        expect(ownsItsTitle("/dashboard/clients/abc/tax-statement")).toBe(true)
        expect(ownsItsTitle("/portal/statement")).toBe(true)
        for (const page of ["/portal", "/portal/statements", "/portal/statements/abc", "/dashboard/clients/abc"]) expect(ownsItsTitle(page), page).toBe(false)
    })
})

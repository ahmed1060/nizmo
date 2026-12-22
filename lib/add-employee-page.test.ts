import { beforeAll, describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { ar } from "./translations/ar"
import { en } from "./translations/en"
import { serializeAccess, type Bundle } from "./features/bundles"

/**
 * Add employee on the building blocks (UI_PLAN.md §5 step 5, the pages
 * left): a card of its own making, its sides chosen by hand for each
 * language, its mistakes said in English whatever the language, and a
 * password eye drawn by hand.
 */

type Loaded = { data?: unknown; error?: unknown; isValidating?: boolean }
const state = {
    locale: "en" as "en" | "ar",
    viewer: { id: "a1", role: "ADMIN" } as Record<string, unknown>,
    perms: new Set<string>(),
    swr: {} as Record<string, Loaded>,
    keys: [] as (string | null)[],
}

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: state.viewer }, status: "authenticated" }) }))
vi.mock("@/lib/useCan", () => ({ useCan: () => ({ can: (k: string) => state.perms.has(k) }), useViewer: () => state.viewer }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: (k: string) => (k === "employees" ? "Employees" : k) }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }), usePathname: () => "/dashboard/employees/new" }))
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: state.locale, t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }),
}))
vi.mock("@/components/AccessDenied", () => ({ default: () => h("div", { "data-denied": "" }) }))
vi.mock("swr", () => ({
    default: (key: string | null) => {
        state.keys.push(key)
        const loaded: Loaded = key ? state.swr[key] ?? {} : {}
        return { data: undefined, error: undefined, isValidating: false, mutate: async () => {}, ...loaded }
    },
}))

const PAGE = "app/(dashboard)/dashboard/employees/new/page.tsx"
const COMPANIES = "/api/companies?limit=1000"
const LEADERS = "/api/users?role=TEAM_LEADER&limit=1000"
const ROLES = "/api/roles/assignable"
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;")
const input = (attrs: Record<string, string>) =>
    new RegExp(`<input${Object.entries(attrs).map(([k, v]) => `(?=[^>]*${k}="${v}")`).join("")}[^>]*>`)
const label = (text: string) => new RegExp(`<label for="[^"]+" class="ui-label">${esc(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</label>`)
const all = ["employees.create", "employees.assign_team", "employees.assign_role"]

async function render(options: { viewer?: Record<string, unknown>; perms?: string[]; swr?: Record<string, Loaded>; locale?: "en" | "ar" } = {}) {
    Object.assign(state, {
        viewer: options.viewer ?? { id: "a1", role: "ADMIN" },
        perms: new Set(options.perms ?? all),
        swr: options.swr ?? {},
        keys: [],
        locale: options.locale ?? "en",
    })
    const { default: Page } = await import("@/app/(dashboard)/dashboard/employees/new/page")
    return renderToStaticMarkup(h(Page))
}

beforeAll(async () => {
    await import("@/app/(dashboard)/dashboard/employees/new/page")
}, 120000)

describe("Add employee", () => {
    it("has the page header, with a way back to the list", async () => {
        const html = await render()
        expect(html).toContain(`<h1 class="ui-page-title">${en.add_employee}</h1>`)
        expect(html).toMatch(/<a class="ui-back-link" href="\/dashboard\/employees">[\s\S]*?Employees<\/a>/)
        // The Super Admin adds anyone, so it says so.
        const sa = await render({ viewer: { id: "sa1", role: "SUPER_ADMIN" } })
        expect(sa).toContain(`<h1 class="ui-page-title">${en.add_new_user_title}</h1>`)
    })

    it("takes each name in English and in Arabic, as a group under its label, the page's language first (PR 402)", async () => {
        const html = await render()
        for (const [legend, name] of [[en.first_name_label, "firstName"], [en.last_name_label, "lastName"]]) {
            expect(html).toContain(`<legend class="ui-name-fields-label">${legend}</legend>`)
            expect(html).toMatch(input({ name, dir: "ltr", lang: "en", autoComplete: "off", maxLength: "30" }))
            expect(html).toMatch(input({ name: `${name}Ar`, dir: "rtl", lang: "ar", autoComplete: "off", maxLength: "30" }))
        }
        expect(html).toMatch(label(en.name_in_english))
        expect(html).toMatch(label(en.name_in_arabic))
        expect(html.indexOf('name="firstName"')).toBeLessThan(html.indexOf('name="firstNameAr"'))
        const arabic = await render({ locale: "ar" })
        expect(arabic.indexOf('name="firstNameAr"')).toBeLessThan(arabic.indexOf('name="firstName"'))
        // Nothing asked of the server until a name is typed.
        expect(state.keys.filter(key => key?.startsWith("/api/names/"))).toEqual([])
    })

    it("takes the email and password as the building blocks' fields, each with its label above it", async () => {
        const html = await render()
        expect(html).toMatch(input({ name: "email", type: "email", autoComplete: "off", spellCheck: "false" }))
        // The building blocks' password field, its eye named for what it does, and how long it must be said under it.
        expect(html).toMatch(input({ name: "password", type: "password", autoComplete: "new-password", maxLength: "72" }))
        expect(html).toContain(`aria-label="${en.show_password}"`)
        expect(html).toContain(esc(en.emp_new_password_hint))
    })

    it("takes the pay and the day off credit as numbers", async () => {
        const html = await render()
        expect(html).toMatch(input({ name: "salary", type: "number", inputMode: "decimal", min: "0" }))
        expect(html).toMatch(input({ name: "dayOffCredit", type: "number", inputMode: "decimal", min: "0", step: "0.5" }))
    })

    it("offers the roles the viewer may hand out, the company's default first", async () => {
        const roles = [
            { id: "r1", name: "Employee", baseRole: "EMPLOYEE", builtIn: "EMPLOYEE", isDefault: true },
            { id: "r2", name: "Team leader", baseRole: "TEAM_LEADER", builtIn: "TEAM_LEADER", isDefault: false },
        ]
        const html = await render({ swr: { [ROLES]: { data: { data: roles } } } })
        expect(html).toMatch(/<select(?=[^>]*name="roleId")(?=[^>]*class="ui-select")[^>]*><option value="" selected="">[^<]+<\/option><option value="r1">[^<]+<\/option><option value="r2">/)
        // Not for somebody who may neither give one nor ask for one.
        const without = await render({ perms: ["employees.create", "employees.assign_team"], swr: { [ROLES]: { data: { data: roles } } } })
        expect(without).not.toContain('name="roleId"')
    })

    it("offers an employee a team leader, none by default, with what it means", async () => {
        const leaders = [{ id: "l1", firstName: "Mona", lastName: "Adel" }]
        const html = await render({ swr: { [LEADERS]: { data: { data: { data: leaders } } } } })
        expect(html).toMatch(new RegExp(`<select(?=[^>]*name="teamLeaderId")[^>]*><option value="" selected="">${esc(en.team_leader_none)}</option><option value="l1">Mona Adel</option>`))
        expect(html).toContain(esc(en.team_leader_hint))
        // Asked for only by somebody who may assign a team.
        await render({ perms: ["employees.create"] })
        expect(state.keys).not.toContain(LEADERS)
    })

    it("asks the Super Admin for the company, from the companies there are", async () => {
        const companies = [{ id: "c1", name: "Acme" }]
        const html = await render({ viewer: { id: "sa1", role: "SUPER_ADMIN" }, swr: { [COMPANIES]: { data: { data: { data: companies } } } } })
        expect(html).toMatch(new RegExp(`<select(?=[^>]*name="companyId")[^>]*><option value="" selected="">${esc(en.select_company_placeholder)}</option><option value="c1">Acme</option>`))
        // Nobody else is asked, or asks the server for them.
        const admin = await render()
        expect(admin).not.toContain('name="companyId"')
        expect(state.keys).not.toContain(COMPANIES)
    })

    it("says when the companies or the team leaders didn't load, with Try again", async () => {
        const html = await render({ viewer: { id: "sa1", role: "SUPER_ADMIN" }, swr: { [COMPANIES]: { error: new Error("down") }, [LEADERS]: { error: new Error("down") } } })
        expect(html).toContain(esc(en.emp_new_companies_failed))
        expect(html).toContain(esc(en.emp_new_leaders_failed))
        expect(html.match(new RegExp(`>${en.try_again}</button>`, "g"))?.length).toBe(2)
    })

    it("creates with the building blocks' buttons, Cancel a link back", async () => {
        const html = await render()
        expect(html).toMatch(new RegExp(`<button type="submit" class="ui-btn ui-btn-primary">[\\s\\S]*?${en.create_employee_button}</button>`))
        expect(html).toMatch(new RegExp(`<a class="ui-btn ui-btn-secondary" href="/dashboard/employees">${en.cancel}</a>`))
    })

    it("is for those who may add people; anybody else is told so and nothing is asked", async () => {
        const html = await render({ perms: [] })
        expect(html).toContain("data-denied")
        expect(state.keys.filter(Boolean)).toEqual([])
    })
})

describe("its checks", () => {
    it("says what's wrong in the reader's language, under each field, the first one focused", async () => {
        const { newEmployeeErrors } = await import("@/lib/new-employee-form")
        expect(newEmployeeErrors({ whatsappNumber: "01001234567", firstName: "", firstNameAr: "", lastName: " ", lastNameAr: "", email: "nope", password: "short", company: { needed: true, id: "" } })).toEqual({
            firstName: "name_required_en",
            firstNameAr: "name_required_ar",
            lastName: "name_required_en",
            lastNameAr: "name_required_ar",
            email: "emp_new_email_invalid",
            password: "emp_new_password_short",
            companyId: "emp_new_company_required",
        })
        expect(newEmployeeErrors({ whatsappNumber: "01001234567", firstName: "Mona", firstNameAr: "منى", lastName: "Adel", lastNameAr: "عادل", email: "mona@example.co.uk", password: "a-long-enough-one", company: { needed: false, id: "" } })).toEqual({})
        // Each name needed in both languages, each in its own letters (PR 402).
        expect(newEmployeeErrors({ whatsappNumber: "01001234567", firstName: "Mona", firstNameAr: "", lastName: "عادل", lastNameAr: "Adel", email: "mona@example.co.uk", password: "a-long-enough-one", company: { needed: false, id: "" } })).toEqual({
            firstNameAr: "name_use_suggestion_ar",
            lastName: "name_not_english",
            lastNameAr: "name_not_arabic",
        })
        expect(newEmployeeErrors({ whatsappNumber: "01001234567", firstName: " ", firstNameAr: "منى", lastName: "Adel", lastNameAr: "عادل", email: "mona@example.co.uk", password: "a-long-enough-one", company: { needed: false, id: "" } })).toEqual({
            firstName: "name_use_suggestion_en",
        })
        // Each says which name it's about: "Enter the first name in Arabic."
        const { NAME_OF } = await import("@/lib/new-employee-form")
        expect(NAME_OF).toEqual({ firstName: "first_name_in_sentence", firstNameAr: "first_name_in_sentence", lastName: "last_name_in_sentence", lastNameAr: "last_name_in_sentence" })
        expect(en.name_required_ar.replace("{name}", en.first_name_in_sentence)).toBe("Enter the first name in Arabic.")
        expect(ar.name_required_ar.replace("{name}", ar.first_name_in_sentence)).toBe("يُرجى إدخال الاسم الأول بالعربية.")
        const { mistakeText } = await import("@/lib/new-employee-form")
        expect(mistakeText(k => en[k], "en", "firstNameAr", "name_required_ar")).toBe("Enter the first name in Arabic.")
        expect(mistakeText(k => ar[k], "ar", "lastName", "name_use_suggestion_en")).toBe("يُرجى إدخال اسم العائلة بالإنجليزية، أو استخدام الاقتراح.")
        // A name's limit in the reader's digits (Codex, PR 402).
        expect(mistakeText(k => en[k], "en", "firstName", "name_too_long")).toBe("Shorten the first name to 30 characters.")
        expect(mistakeText(k => ar[k], "ar", "lastNameAr", "name_too_long")).toBe("يُرجى اختصار اسم العائلة إلى ٣٠ حرفاً.")
        expect(mistakeText(k => en[k], "en", "email", "emp_new_email_invalid")).toBe(en.emp_new_email_invalid)
        expect(readFileSync(PAGE, "utf8").match(/mistakeText\(t, locale, /g)).toHaveLength(2)
        // A suggestion used may be longer than a name may be (Codex, PR 402).
        expect(newEmployeeErrors({ whatsappNumber: "01001234567", firstName: "Mohamed Mostafa Abdelrahman Abdallah", firstNameAr: "محمد مصطفى عبد الرحمن عبد الله", lastName: "Adel", lastNameAr: "عادل", email: "mona@example.co.uk", password: "a-long-enough-one", company: { needed: false, id: "" } })).toEqual({
            firstName: "name_too_long",
        })
        expect(newEmployeeErrors({ whatsappNumber: "01001234567", firstName: "Mona", firstNameAr: "منى", lastName: "Abdelmoneim Abdelghaffar Elshenawy", lastNameAr: "عبد المنعم عبد الغفار", email: "mona@example.co.uk", password: "a-long-enough-one", company: { needed: false, id: "" } })).toEqual({
            lastName: "name_too_long",
        })
        const { fieldsInFormOrder } = await import("@/lib/new-employee-form")
        expect(fieldsInFormOrder("en").slice(0, 4)).toEqual(["firstName", "firstNameAr", "lastName", "lastNameAr"])
        expect(fieldsInFormOrder("ar").slice(0, 4)).toEqual(["firstNameAr", "firstName", "lastNameAr", "lastName"])
        const src = readFileSync(PAGE, "utf8")
        expect(src).toContain("if (first) setFocusOn(f => ({ field: first, n: (f?.n ?? 0) + 1 }))")
        for (const english of ["Email must be in format", "First Name max", "Password must be 12-72", "Company is required", "An error occurred", "Failed to create user", "Username already in use"]) {
            expect(src, english).not.toContain(english)
        }
        for (const key of ["name_too_long", "name_required_en", "name_required_ar", "name_use_suggestion_en", "name_use_suggestion_ar", "name_not_english", "name_not_arabic", "emp_new_email_invalid", "emp_new_password_short", "emp_new_company_required", "emp_new_email_taken", "emp_new_password_hint", "emp_new_companies_failed", "emp_new_leaders_failed"] as const) {
            expect(en[key], key).toBeTruthy()
            expect(ar[key], key).toBeTruthy()
        }
    })

    it("puts the server's refusal under the field it's about: an email that's taken under the email", async () => {
        const { refusedField } = await import("@/lib/new-employee-form")
        expect(refusedField({ error: "User already exists" })).toEqual({ field: "email", key: "emp_new_email_taken" })
        expect(refusedField({ error: "Validation Error", details: { email: { _errors: ["Invalid email"] } } })).toEqual({ field: "email", key: "emp_new_email_invalid" })
        expect(refusedField({ error: "Validation Error", details: { password: { _errors: ["Too short"] } } })).toEqual({ field: "password", key: "emp_new_password_short" })
        expect(refusedField({ error: "Validation Error", details: { firstName: { _errors: ["Written in English letters"] } } })).toEqual({ field: "firstName", key: "name_not_english" })
        expect(refusedField({ error: "Validation Error", details: { lastNameAr: { _errors: ["Written in Arabic letters"] } } })).toEqual({ field: "lastNameAr", key: "name_not_arabic" })
        expect(refusedField({ error: "Validation Error", details: { firstNameAr: { _errors: ["Written in Arabic letters"] } } })).toEqual({ field: "firstNameAr", key: "name_not_arabic" })
        expect(refusedField({ error: "Validation Error", details: { lastName: { _errors: ["Written in English letters"] } } })).toEqual({ field: "lastName", key: "name_not_english" })
        // Too long, as a suggestion used may be: said so, not as the wrong letters (Codex, PR 402).
        expect(refusedField({ error: "Validation Error", details: { firstName: { _errors: ["Too big: expected string to have <=30 characters"] } } })).toEqual({ field: "firstName", key: "name_too_long" })
        expect(refusedField({ error: "Validation Error", details: { lastNameAr: { _errors: ["Too big: expected string to have <=30 characters"] } } })).toEqual({ field: "lastNameAr", key: "name_too_long" })
        expect(refusedField({ error: "Something else" })).toBeNull()
    })

    it("asks before leaving what's typed, but not once it's being sent", () => {
        const src = readFileSync(PAGE, "utf8")
        expect(src).toContain("if (!started || loading) return")
        expect(src).toContain("window.addEventListener('beforeunload', warn)")
    })
})

describe("on the building blocks", () => {
    const src = readFileSync(PAGE, "utf8")

    it("leaves its typed-in styles, hand-picked sides and hand-drawn eye behind", () => {
        expect(src).not.toContain("style={")
        expect(src).not.toContain('className="card"')
        expect(src).not.toMatch(/'left'|'right'/)
        expect(src).not.toContain("<svg")
        expect(src).not.toContain("<RoleSelect")
    })

    it("writes its labels in sentence case, in English as in the rest of the app", () => {
        expect(en.first_name_label).toBe("First name")
        expect(en.last_name_label).toBe("Last name")
        expect(en.monthly_base_salary_label).toBe("Monthly base salary (EGP)")
        expect(en.day_off_credit).toBe("Day off credit")
        expect(en.add_new_user_title).toBe("Add a user")
        expect(en.create_user_button).toBe("Create user")
        expect(en.create_employee_button).toBe("Create employee")
        expect(en.select_company_placeholder).toBe("Select a company…")
    })
})

describe("Add employee, found in the browser", () => {
    it("puts the focus on the field a refusal is about once the form can be used again", () => {
        // The fields are off while it's sent, and the refused email was
        // focused while it still was: the focus went nowhere.
        const src = readFileSync(PAGE, "utf8")
        expect(src).toContain("if (!focusOn || loading) return")
        expect(src).toContain("document.querySelector<HTMLElement>(`[name=\"${focusOn.field}\"]`)?.focus()")
    })
})

describe("Add employee, found in the web interface audit", () => {
    it("says how much of a name it takes, as it stops at 30 characters", async () => {
        // Typing stopped at the 15th character with nothing to say why.
        const html = await render()
        const count = esc(en.ui_characters_used.replace("{used}", "0").replace("{max}", "30"))
        // Each name in English and in Arabic (PR 402).
        expect(html.split(count).length - 1).toBe(4)
    })
})

describe("Add employee, found by Codex", () => {
    it("says a negative pay or day off credit is wrong under its field, before anything is sent", async () => {
        // The form takes over the browser's own checks (noValidate), and these
        // two weren't checked: -5 reached the server, which said only
        // "Validation Error".
        const { newEmployeeErrors, refusedField, FIELDS } = await import("@/lib/new-employee-form")
        const ok = { firstName: "Mona", firstNameAr: "منى", lastName: "Adel", lastNameAr: "عادل", email: "mona@example.com", password: "a-long-enough-one", company: { needed: false, id: "" } }
        expect(newEmployeeErrors({ ...ok, whatsappNumber: "01001234567", salary: { shown: true, text: "-5" }, dayOffCredit: { shown: true, text: "-1" } }))
            .toEqual({ salary: "emp_new_salary_invalid", dayOffCredit: "emp_new_day_off_invalid" })
        expect(newEmployeeErrors({ ...ok, whatsappNumber: "01001234567", salary: { shown: true, text: "" }, dayOffCredit: { shown: true, text: "2.5" } })).toEqual({})
        // Not asked for, not checked: an Admin has neither.
        expect(newEmployeeErrors({ ...ok, whatsappNumber: "01001234567", salary: { shown: false, text: "-5" }, dayOffCredit: { shown: false, text: "-1" } })).toEqual({})
        // The server's refusal of either, under it too.
        expect(refusedField({ error: "Validation Error", details: { salary: { _errors: ["Too small"] } } })).toEqual({ field: "salary", key: "emp_new_salary_invalid" })
        expect(refusedField({ error: "Validation Error", details: { dayOffCredit: { _errors: ["Too small"] } } })).toEqual({ field: "dayOffCredit", key: "emp_new_day_off_invalid" })
        expect(FIELDS).toEqual(["firstName", "firstNameAr", "lastName", "lastNameAr", "email", "whatsappNumber", "password", "companyId", "salary", "dayOffCredit"])
        for (const key of ["emp_new_salary_invalid", "emp_new_day_off_invalid"] as const) {
            expect(en[key], key).toBeTruthy()
            expect(ar[key], key).toBeTruthy()
        }
        const src = readFileSync(PAGE, "utf8")
        expect(src).toContain("salary: { shown: salaryShown, text: salary }, dayOffCredit: { shown: dayOffShown, text: dayOffCredit }")
        expect(src).toContain("<Field label={t('monthly_base_salary_label')} error={fieldErrors.salary}>")
        expect(src).toContain("<Field label={t('day_off_credit')} error={fieldErrors.dayOffCredit}>")
        // Sent only where they're asked for.
        expect(src).toContain("if (salaryShown && salary) {")
        expect(src).toContain("...(dayOffShown ? { dayOffCredit: parseFloat(dayOffCredit) || 0 } : {})")
    })
})

describe("Add employee, a number the browser can't read", () => {
    // In a number field, what the browser can't read ("1e", "-") reads as
    // empty, as though left empty: a pay typed as "1e" was saved as 0, and a
    // day off credit too. The profile form has asked its fields since PR 193.
    const ok = { firstName: "Mona", firstNameAr: "منى", lastName: "Adel", lastNameAr: "عادل", email: "mona@example.com", password: "a-long-enough-one", company: { needed: false, id: "" } }
    const empty = { salary: { shown: true, text: "" }, dayOffCredit: { shown: true, text: "" } }

    it("says so under its field, before anything is sent", async () => {
        const { newEmployeeErrors } = await import("@/lib/new-employee-form")
        expect(newEmployeeErrors({ ...ok, whatsappNumber: "01001234567", ...empty, unreadable: ["salary"] })).toEqual({ salary: "emp_new_salary_invalid" })
        expect(newEmployeeErrors({ ...ok, whatsappNumber: "01001234567", ...empty, unreadable: ["dayOffCredit"] })).toEqual({ dayOffCredit: "emp_new_day_off_invalid" })
        expect(newEmployeeErrors({ ...ok, whatsappNumber: "01001234567", ...empty, unreadable: ["salary", "dayOffCredit"] }))
            .toEqual({ salary: "emp_new_salary_invalid", dayOffCredit: "emp_new_day_off_invalid" })
        // Left empty, it's still fine: the server counts it as 0.
        expect(newEmployeeErrors({ ...ok, whatsappNumber: "01001234567", ...empty, unreadable: [] })).toEqual({})
        expect(newEmployeeErrors({ ...ok, whatsappNumber: "01001234567", ...empty })).toEqual({})
        // Not asked for, not checked.
        expect(newEmployeeErrors({ ...ok, whatsappNumber: "01001234567", salary: { shown: false, text: "" }, dayOffCredit: { shown: false, text: "" }, unreadable: ["salary", "dayOffCredit"] })).toEqual({})
    })

    it("asks the fields themselves, as the profile form does", () => {
        const src = readFileSync(PAGE, "utf8")
        expect(src).toContain("const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {")
        expect(src).toContain("const unreadable = (['salary', 'dayOffCredit'] as const).filter(name => {")
        expect(src).toContain("return field instanceof HTMLInputElement && field.validity.badInput")
        expect(src).toContain("salary: { shown: salaryShown, text: salary }, dayOffCredit: { shown: dayOffShown, text: dayOffCredit }, unreadable,")
    })
})

describe("Add employee, where the company's package leaves pay or day off out", () => {
    // DESIGN.md §5.5, Page layout: pay is Payroll's, a day off balance Day
    // off's. Both were asked for whatever the package, and saved.
    const at = (...bundles: Bundle[]) => ({ id: "a1", role: "ADMIN", featureAccess: serializeAccess({ unrestricted: false, bundles: new Set(bundles) }) })

    it("asks for neither where the package hasn't HR", async () => {
        const html = await render({ viewer: at("COMPANY_MANAGEMENT") })
        expect(html).not.toContain('name="salary"')
        expect(html).not.toContain('name="dayOffCredit"')
        expect(html).not.toMatch(label(en.monthly_base_salary_label))
        expect(html).not.toMatch(label(en.day_off_credit))
        // The rest of the form stays.
        expect(html).toMatch(input({ name: "firstName" }))
        expect(html).toMatch(input({ name: "password" }))
    })

    it("asks for both where it has", async () => {
        const html = await render({ viewer: at("COMPANY_MANAGEMENT", "HR") })
        expect(html).toMatch(input({ name: "salary" }))
        expect(html).toMatch(input({ name: "dayOffCredit" }))
    })

    it("neither checks nor sends what it doesn't ask for", () => {
        const src = readFileSync(PAGE, "utf8")
        expect(src).toContain("const salaryShown = features.has('PAYROLL') && !['ADMIN', 'SUPER_ADMIN'].includes(role) && role !== ''")
        expect(src).toContain("const dayOffShown = features.has('DAY_OFF') && (role === 'EMPLOYEE' || role === 'TEAM_LEADER')")
    })
})

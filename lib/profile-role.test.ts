import { beforeEach, describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { existsSync, readFileSync } from "node:fs"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * A person's profile, part 4 (UI_PLAN.md §5 step 5, PR 194): its role field
 * on the building blocks, its label above it and what's wrong under it
 * (DESIGN.md §5.3). Whoever may give a role picks one, and the day an acting
 * one ends. Asking for a role, for approval, is gone (LATER_CHANGES_PLAN.md
 * §7.59). It was a select of its own making with a button of its own beside
 * it, its date and notes styled by hand, and its refusals said in a toast, in
 * English.
 */

const state = { locale: "en" as "en" | "ar" }
const words = () => (state.locale === "ar" ? ar : en) as Record<string, string>
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: state.locale, t: (key: string) => words()[key] ?? key }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: (key: string) => words()[key] ?? key }) }))
vi.mock("@/lib/useHydrated", () => ({ useHydrated: () => true }))
vi.mock("react-dom", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-dom")>()), createPortal: (node: unknown) => node }))
vi.mock("next/image", () => ({ default: (p: { src: string; alt: string }) => h("img", { src: p.src, alt: p.alt }) }))
beforeEach(() => { state.locale = "en" })

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;")
const FORM = readFileSync("components/EmployeeProfileForm.tsx", "utf8")
const FIELDS = () => readFileSync("components/profile/RoleFields.tsx", "utf8")

const ROLES = [
    { id: "r-emp", name: "Employee", baseRole: "EMPLOYEE", builtIn: "EMPLOYEE", isDefault: true },
    { id: "r-tl", name: "Team Leader", baseRole: "TEAM_LEADER", builtIn: "TEAM_LEADER", isDefault: false },
    { id: "r-acc", name: "Accountant", baseRole: "EMPLOYEE", builtIn: null, isDefault: false },
]
const HELD = { id: "r-emp", name: "Employee", builtIn: "EMPLOYEE" }

const fieldProps = (over: Record<string, unknown> = {}) => ({
    how: "assign", superAdmin: false, roles: ROLES, current: HELD, value: "r-emp", onChange: () => {},
    actingUntil: "", onActingUntil: () => {}, actingFrom: "2026-11-05", acting: null, errors: {}, busy: false, ...over,
})
async function fields(over: Record<string, unknown> = {}) {
    const { RoleFields } = await import("@/components/profile/RoleFields")
    return renderToStaticMarkup(h(RoleFields, fieldProps(over) as never))
}
/** A field by its label, up to its end: its control, and its hint or its error. */
function field(html: string, label: string): string {
    const at = html.indexOf(`>${esc(label)}</label>`)
    expect(at, `no field labelled ${label}`).toBeGreaterThan(-1)
    const start = html.lastIndexOf('<div class="ui-field">', at)
    return html.slice(start, html.indexOf("</div>", at) + 6)
}
const tag = (chunk: string, element = "input") => chunk.match(new RegExp(`<${element}[^>]*>`))?.[0] ?? ""
const hint = (chunk: string) => chunk.match(/<span id="[^"]+" class="ui-hint">(.*?)<\/span><\/div>$/)?.[1] ?? null
const wrong = (chunk: string) => chunk.match(/<span id="[^"]+" class="ui-error">(.*?)<\/span>/)?.[1] ?? null
const options = (chunk: string) => [...chunk.matchAll(/<option value="([^"]*)"[^>]*>(.*?)<\/option>/g)].map(m => [m[1], m[2]])

describe("what's checked before it's sent", () => {
    // Picked on the calendar, it can't be half typed (PR 210): a day before
    // tomorrow can't be picked, though the page may stay open past midnight.
    it("asks for an acting role to end after today, where it's offered", async () => {
        const { profileErrors } = await import("@/lib/profile-form")
        const ok = { firstName: "Mona", lastName: "Ali", password: "", actingFrom: "2026-11-05" }
        // Left empty, the change is for good.
        expect(profileErrors({ ...ok, actingUntil: "" })).toEqual({})
        expect(profileErrors({ ...ok, actingUntil: "2026-11-05" })).toEqual({})
        expect(profileErrors({ ...ok, actingUntil: "2026-11-04" })).toEqual({ actingUntil: "profile_acting_past" })
        // Not offered, as with no other role picked: not checked.
        expect(profileErrors({ ...ok, actingUntil: undefined })).toEqual({})
    })

    // The server reads the date in the company's calendar
    // (RoleAssignmentService.returnOn): the browser's was a day out for a
    // viewer in another zone, and its own check then refused a day the
    // server takes (Codex review, PR 194). It was UTC's before this part.
    it("offers tomorrow in the company's calendar as the first day it may end on, wherever the viewer is", async () => {
        const { dayAfter } = await import("@/lib/profile-form")
        // 16:00 UTC on 5 November: still the 5th in London, already the 6th in Tokyo.
        const at = new Date(Date.UTC(2026, 10, 5, 16))
        expect(dayAfter(at, "Europe/London")).toBe("2026-11-06")
        expect(dayAfter(at, "Asia/Tokyo")).toBe("2026-11-07")
        expect(dayAfter(new Date(Date.UTC(2026, 11, 31, 22, 30)), "Africa/Cairo")).toBe("2027-01-02")
        // The company's zone, loaded with them; the server's own default while it has none.
        expect(FORM).toContain("const tomorrow = dayAfter(openedAt, companyZone ?? DEFAULT_TIME_ZONE)")
        expect(FORM).toContain("setCompanyZone(employee.company?.timezone ?? null)")
        expect(FORM).not.toContain("toISOString().slice(0, 10)")
        const route = readFileSync("app/api/users/route.ts", "utf8")
        expect(route).toContain("company: { select: { timezone: true } },")
    })

    it("focuses the role, then its date, after the fields before them", async () => {
        const { PROFILE_FIELDS } = await import("@/lib/profile-form")
        expect(PROFILE_FIELDS.slice(-3)).toEqual(["password", "roleId", "actingUntil"])
    })
})

describe("the server's refusals, said under the role or its date", () => {
    it("are read by their codes, in the reader's language", async () => {
        const { refusedField } = await import("@/lib/profile-form")
        for (const [code, key] of [
            ["FORBIDDEN_ROLE_ASSIGNMENT", "profile_role_not_given"],
            ["ROLE_EXCEEDS_YOURS", "profile_role_exceeds"],
            ["ROLE_NOT_IN_COMPANY", "requests_role_gone"],
            ["ADMIN_IS_SUPER_ADMINS", "profile_role_admin"],
            ["LAST_ADMIN", "profile_role_last_admin"],
        ]) expect(refusedField({ error: "said in English", code }), code).toEqual({ field: "roleId", key })
        expect(refusedField({ error: "An acting role must end in the future", code: "ACTING_END_IN_PAST" })).toEqual({ field: "actingUntil", key: "profile_acting_past" })
        // About whom, not which role, or a request's, which are gone: said above the buttons, as it comes.
        for (const code of ["FORBIDDEN", "USER_NOT_FOUND", "OWN_ROLE", "SAME_ROLE", "ALREADY_PENDING"]) expect(refusedField({ error: "said in English", code }), code).toBeNull()
    })

    it("come with their codes from the profile's save too", async () => {
        const { adminRefusal } = await import("@/lib/role-errors")
        for (const [code, status] of [["LAST_ADMIN", 400], ["ADMIN_IS_SUPER_ADMINS", 403]] as const) {
            const res = adminRefusal(new Error(code))!
            expect(res.status, code).toBe(status)
            expect(await res.json(), code).toMatchObject({ success: false, code })
        }
        expect(adminRefusal(new Error("SOMETHING_ELSE"))).toBeNull()
        const route = readFileSync("app/api/users/route.ts", "utf8")
        const put = route.slice(route.indexOf("export const PUT"), route.indexOf("export const DELETE"))
        expect(put).toContain("const refusedAdmin = adminRefusal(error)")
        expect(put).not.toContain("if (error.message === 'LAST_ADMIN')")
        expect(put).not.toContain("if (error.message === 'ADMIN_IS_SUPER_ADMINS')")
    })
})

describe("the role field, to whoever gives a role", () => {
    it("is a labelled select of the roles theirs may give, with theirs picked", async () => {
        const role = field(await fields(), en.role_label)
        expect(tag(role, "select")).toContain('name="roleId"')
        expect(tag(role, "select")).not.toContain("disabled")
        expect(options(role)).toEqual([["r-emp", en.role_employee], ["r-tl", en.role_team_leader], ["r-acc", "Accountant"]])
        expect(role).toMatch(/<option value="r-emp" selected="">/)
        expect(hint(role)).toBeNull()
    })

    it("keeps theirs to pick, where it isn't one the viewer may give", async () => {
        const role = field(await fields({ current: { id: "r-chief", name: "Chief", builtIn: null }, value: "r-chief" }), en.role_label)
        expect(options(role)[0]).toEqual(["r-chief", "Chief"])
        expect(options(role)).toHaveLength(4)
    })

    it("asks until when, once another role is picked, from tomorrow", async () => {
        expect(await fields()).not.toContain(`>${esc(en.acting_until_label)}</label>`)
        const html = await fields({ value: "r-tl", actingUntil: "2026-12-05" })
        const until = field(html, en.acting_until_label)
        // The calendar every other date opens (DESIGN.md §5.3, PR 210), not
        // the browser's own date field, named as the form finds it.
        expect(until).not.toContain("<input")
        expect(tag(until, "button")).toContain('aria-haspopup="dialog"')
        expect(tag(until, "button")).toContain('name="actingUntil"')
        // The day in the page's language; the days before tomorrow can't be picked.
        expect(until).toContain(">5 Dec 2026</button>")
        expect(FIELDS()).toContain("minDate={actingFrom}")
        expect(hint(until)).toBe(esc(en.acting_until_hint))
        // After the role, which it's about.
        expect(html.indexOf(`>${esc(en.acting_until_label)}</label>`)).toBeGreaterThan(html.indexOf(`>${en.role_label}</label>`))
    })

    it("says under it until when they're acting in it, until another is picked", async () => {
        const acting = "Acting until 5 December 2026, then back to Team Leader"
        expect(hint(field(await fields({ acting }), en.role_label))).toBe(acting)
        // Another picked, its date says what follows instead.
        expect(hint(field(await fields({ acting, value: "r-tl" }), en.role_label))).toBeNull()
    })

    it("says what's wrong under the role and under its date, each marked wrong", async () => {
        const html = await fields({ value: "r-tl", errors: { roleId: "Not this one.", actingUntil: "Not that day." } })
        const role = field(html, en.role_label)
        expect(wrong(role)).toBe("Not this one.")
        expect(tag(role, "select")).toContain('aria-invalid="true"')
        expect(wrong(field(html, en.acting_until_label))).toBe("Not that day.")
    })

    it("is off while the form is sent", async () => {
        const html = await fields({ value: "r-tl", busy: true })
        expect(tag(field(html, en.role_label), "select")).toContain('disabled=""')
        expect(tag(field(html, en.acting_until_label), "button")).toContain('disabled=""')
    })
})

describe("a role that isn't changed here", () => {
    it("is a Super Admin's, shown off, and says so", async () => {
        const role = field(await fields({ superAdmin: true, how: null, current: null, value: "" }), en.role_label)
        expect(tag(role)).toContain(`value="${en.role_super_admin}"`)
        expect(tag(role)).toContain('disabled=""')
        expect(hint(role)).toBe(esc(en.profile_role_super_admin))
    })

    it("is an Admin's, to anyone but the Super Admin, shown off, and says who changes it", async () => {
        const role = field(await fields({ how: null, current: { id: "r-adm", name: "Admin", builtIn: "ADMIN" }, value: "r-adm" }), en.role_label)
        expect(tag(role, "select")).toContain('disabled=""')
        expect(options(role)[0]).toEqual(["r-adm", en.role_admin])
        expect(hint(role)).toBe(esc(en.profile_role_admin))
    })
})

describe("the role field in Arabic", () => {
    it("says each role, and until when, in Arabic", async () => {
        state.locale = "ar"
        const html = await fields({ value: "r-tl" })
        const role = field(html, ar.role_label)
        expect(options(role).map(([, label]) => label)).toEqual([ar.role_employee, ar.role_team_leader, "Accountant"])
        expect(hint(role)).toBeNull()
        expect(hint(field(html, ar.acting_until_label))).toBe(esc(ar.acting_until_hint))
    })
})

describe("their details, beside the role", () => {
    const details = (html: string) => [...html.matchAll(/<div class="ui-detail"><dt>(.*?)<\/dt><dd>(.*?)<\/dd><\/div>/g)].map(m => [m[1], m[2]])
    const ACCESS = { own: false, edit: false, company: false, salary: false, dayOffCredit: false, resetPassword: false, role: true, ownTeamLeader: false, teamLeader: false, status: false, endContract: false }
    const FACTS = { email: "mona@delta.test", username: "ds7", gender: "FEMALE", company: null, role: "Employee", acting: null as string | null, teamLeader: null, status: "ACTIVE", salary: "", dayOffCredit: "" }
    async function view(over: Record<string, unknown> = {}) {
        const { ProfileView } = await import("@/components/profile/ProfileView")
        return Object.fromEntries(details(renderToStaticMarkup(h(ProfileView, { name: "Mona Ali", photo: null, access: ACCESS, facts: FACTS, onResetPassword: () => {}, onEndContract: () => {}, ...over } as never))))
    }

    // Asking for a role from here is gone with role requests (LATER_CHANGES_PLAN.md §7.59).
    it("is the role, and until when they're acting in it, with nothing to ask", async () => {
        expect((await view())[en.role_label]).toBe("Employee")
        const got = await view({ facts: { ...FACTS, acting: "Acting until 5 December 2026" } })
        expect(got[en.role_label]).toBe(`Employee<span class="ui-detail-note">Acting until 5 December 2026</span>`)
        expect(readFileSync("components/profile/ProfileView.tsx", "utf8")).not.toMatch(/roleAsk|RoleWaiting|profile_role_ask/)
    })
})

describe("the profile, wired to its role", () => {
    it("asks for the roles to pick from only where a role is picked: the form", () => {
        expect(FORM).toContain("const picksRole = !!access.changeRole && !seeing")
        expect(FORM).toContain("const roles = useAssignableRoles(companyId, picksRole)")
        expect(FORM).toContain("role={access.role && (")
        expect(FORM).toContain("<RoleFields")
    })

    it("checks the date before one's password is asked for", () => {
        const submit = FORM.slice(FORM.indexOf("const handleSubmit"), FORM.indexOf("const executeSubmit"))
        // Its number fields are asked what the browser couldn't read; its date, picked on the calendar, is whole.
        expect(submit).toContain("(['salary', 'dayOffCredit'] as const).filter(")
        expect(submit).toContain("actingUntil: roleChange ? actingDate : undefined,")
        expect(submit).toContain("actingFrom: tomorrow,")
    })

    it("gives a role in the save only to whoever may give it, and never sends its kind", () => {
        const payload = FORM.slice(FORM.indexOf("method: 'PUT'"), FORM.indexOf("reassignReportsTo: reassignTo"))
        expect(payload).toContain("roleId: access.changeRole === 'assign' && roleChange ? roleId : undefined,")
        expect(payload).toContain("actingUntil: access.changeRole === 'assign' && roleChange && actingDate ? actingDate : undefined,")
        // Sent with every save, the kind was a change whenever the form's
        // was another's, as it stayed after picking back a role theirs
        // couldn't give.
        expect(payload).not.toMatch(/^\s*role,$/m)
    })

    it("puts back their kind, as loaded, when their own role is picked back", () => {
        expect(FORM).toContain("if (access.changeRole === 'assign') setRole(id === currentRole?.id ? savedRole : chosen?.baseRole ?? savedRole)")
    })

    it("says a refusal about the role under it only when the save changed the role", () => {
        const save = FORM.slice(FORM.indexOf("const executeSubmit"), FORM.indexOf("// Their role, as the form may change it"))
        expect(save).toContain("if (refused && (refused.field !== 'roleId' || roleGiven)) wrongAt({ [refused.field]: mistakeText(t, locale, refused.field, refused.key) })")
        expect(save).toContain("else if (refused) setFormError(t(refused.key))")
    })

    // Role requests are gone (LATER_CHANGES_PLAN.md §7.59): a role is given, or not changed at all.
    it("asks for no role, and shows no change waiting", () => {
        expect(FORM).toContain("const roleChange = !!access.changeRole && !!roleId && roleId !== currentRole?.id")
        for (const gone of ["askForRole", "/api/role-requests", "RoleRequestDialog", "setAskedElsewhere", "waitingRole", "roleAsk=", "'ask'"]) expect(FORM, gone).not.toContain(gone)
        expect(existsSync("components/profile/RoleRequestDialog.tsx")).toBe(false)
    })

    it("leaves the old role controls behind: their own select and button, and the styles typed in", () => {
        expect(existsSync("components/RoleRequestControl.tsx")).toBe(false)
        expect(existsSync("components/RoleSelect.tsx")).toBe(false)
        for (const gone of ["RoleSelect", "RoleRequestControl", "style={{", 'className="input"', "textAlign"]) expect(FORM, gone).not.toContain(gone)
        for (const src of [FIELDS()]) {
            expect(src).not.toContain("style={")
            expect(src).not.toMatch(/'left'|'right'/)
            expect(src).not.toContain('className="btn')
        }
    })
})

describe("its words", () => {
    const KEYS = ["profile_role_super_admin", "profile_role_not_given", "profile_role_exceeds", "profile_role_admin",
        "profile_role_last_admin", "profile_acting_past", "acting_until_hint", "acting_now"] as const

    it("are in both languages, and the Arabic asks nothing in the masculine", () => {
        for (const key of KEYS) {
            expect(en[key], key).toBeTruthy()
            expect(ar[key], key).toBeTruthy()
            expect(ar[key], key).not.toMatch(/(^|\s)(أدخل|اختر|حاول|اكتب|انسخ|تحقق|اتركه|اطلب)(\s|$)|هل أنت متأكد|هل تريد|يعود إلى دوره/)
            expect(en[key], key).not.toMatch(/\b(he|his|him|she|her)\b/i)
        }
    })

    it("leave asking for a role behind", () => {
        for (const gone of ["role_requests_ask", "profile_role_ask", "profile_role_ask_send", "profile_role_will_ask", "profile_role_already_asked", "role_requests_pending_for"]) {
            expect(en, gone).not.toHaveProperty(gone)
            expect(ar, gone).not.toHaveProperty(gone)
        }
    })
})

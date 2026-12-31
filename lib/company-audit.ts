import type { AUDIT_ENTITY_TYPES } from "@/lib/audit-codes"
import { GONE, HIDDEN } from "@/lib/audit-marks"
import type { Permission } from "@/lib/permissions/catalogue"
import { canCompanyWide, type Actor } from "@/lib/permissions/can"

/**
 * What a company's own people read of its audit log (ROLES_PLAN.md §3.2,
 * audit-view). Whoever holds `audit.view` sees who did what in their company
 * and when; what each entry says stays with whoever may open the thing it's
 * about. Rules only, no database (lib/services/company-audit.service.ts reads
 * it), so each is tested on its own.
 *
 * Shown is a list of what may be, never of what may not: a kind of item the
 * code starts writing later is left out until it's given a rule here, and a
 * test says so.
 */

type ItemType = typeof AUDIT_ENTITY_TYPES[number]
/** Any one of these, held for the whole company: the log is the company's, not a team's. */
type AnyOf = readonly [Permission, ...Permission[]]

/** Nizmo's own: its system, packages, payments and templates. No company reads them, whoever's company an entry names. */
export const PLATFORM_ITEMS = [
    "SYSTEM", "SUPER_ADMIN", "PACKAGE", "COMPANY_PAYMENT", "ROLE_TEMPLATE", "POLICY_TEMPLATE", "PUBLIC_HOLIDAY", "TERMINAL_BRAND",
] as const satisfies readonly ItemType[]

/** What Nizmo does with a company as its customer, on items that are otherwise the company's. */
export const PLATFORM_ACTIONS = [
    "SYSTEM_API_ERROR", "CREATE_COMPANY", "DELETE_COMPANY", "ASSIGN_COMPANY_PACKAGE", "EXTEND_COMPANY_TRIAL",
    "START_ROLE_PREVIEW", "END_ROLE_PREVIEW",
] as const

const TIME: AnyOf = ["attendance.view_team"]
const TERMINALS: AnyOf = ["attendance.manage_terminals"]
const SETTINGS: AnyOf = ["settings.view"]
const ROLES: AnyOf = ["employees.assign_role"]

/** What opens each kind of item: its name on the entry, and what the entry says. */
export const ITEM_NEEDS: Record<Exclude<ItemType, typeof PLATFORM_ITEMS[number]>, AnyOf> = {
    USER: ["employees.view"],
    SALARY: ["salary.view"],
    SALARY_ADVANCE: ["salary.view"],
    DEBT: ["debts.view"],
    PAYROLL: ["payroll.view"],
    DAY_OFF_REQUEST: ["dayoff.view"],
    REQUEST: ["requests.view"],
    TASK: ["tasks.view"],
    TASK_REQUEST: ["task_requests.approve"],
    // A task's or an obligation's: see needsOf.
    DEADLINE_REQUEST: ["tasks.view"],
    OBLIGATION: ["obligations.view"],
    LIST_ENTRY: ["lists.add", "lists.rename", "lists.merge", "lists.archive"],
    // A client: VENDOR is its first name, kept in the log.
    VENDOR: ["clients.view"],
    CLIENT: ["clients.view"],
    LOCATION: ["locations.view"],
    SECTION: ["records.view"],
    NOTE: ["records.view"],
    // An account opens to the roles given it; the log says what's in every one.
    CASH_ACCOUNT: ["cash_accounts.manage"],
    EXPENSE: ["expenses.approve", "expenses.pay"],
    CLIENT_EXPENSE: ["client_expenses.record", "client_expenses.approve"],
    CLIENT_FEE: ["client_expenses.record", "client_fees.approve"],
    CLIENT_STATEMENT: ["client_statements.approve", "client_statements.delete"],
    CLIENT_MESSAGE: ["client_messages.manage"],
    TAX_SERVER: ["tax.manage_server"],
    COMPANY: SETTINGS,
    ATTENDANCE_CALENDAR: SETTINGS,
    ATTENDANCE_POLICY: SETTINGS,
    WORK_LOCATION: SETTINGS,
    ROLE: ROLES,
    ROLE_REQUEST: ROLES,
    ROLE_CHANGE_REQUEST: ROLES,
    ACCESS_REVIEW: ROLES,
    ATTENDANCE_AGENT: TERMINALS,
    ATTENDANCE_DEVICE: TERMINALS,
    ATTENDANCE_CODE: TIME,
    ATTENDANCE_DAY_DECISION: TIME,
    ATTENDANCE_DISCREPANCY: TIME,
    ATTENDANCE_IMPORT: TIME,
    ATTENDANCE_PUNCH: TIME,
    MISSING_PUNCH_REQUEST: TIME,
    MISSION_REQUEST: TIME,
    OVERTIME_APPROVAL: TIME,
    PERMISSION_REQUEST: TIME,
    CHECK_IN_PHONE: ["attendance.approve_devices"],
    FACE_REVIEW: ["attendance.approve_face"],
}

/** The kinds of item a company's log has. */
export const COMPANY_ITEMS = Object.keys(ITEM_NEEDS) as (keyof typeof ITEM_NEEDS)[]

const CASH: AnyOf = ["cash_advances.view"]
const PAY: AnyOf = ["salary.view"]
const CHARGES: AnyOf = ["charges.view"]
const CLIENT_PEOPLE: AnyOf = ["client_accounts.view"]
const TAX: AnyOf = ["tax.view"]
const FACES: AnyOf = ["attendance.approve_face"]
const RATED: AnyOf = ["employees.view_appraisal"]

/** An act that says more than its item does, such as cash given to a person: what else reading it needs. */
export const ACTION_NEEDS: Record<string, AnyOf> = {
    // On a person.
    UPDATE_PERSON_DEDUCTIONS: PAY, DECIDE_SUSPENDED_DAYS: PAY, APPLY_MANUAL_PENALTY: PAY,
    RESEND_SETTLEMENT: ["settlements.view"],
    SYSTEM_DAY_OFF_RESET: ["dayoff.view"], CREATE_DAY_OFF: ["dayoff.view"],
    GIVE_CASH_ADVANCE: CASH, RETURN_CASH_ADVANCE: CASH, CORRECT_CASH_ADVANCE: CASH, CONFIRM_CASH_ADVANCE: CASH,
    MOVE_CASH_ADVANCE: CASH, TRANSFER_CASH_ADVANCE: CASH, SETTLE_CASH_ADVANCE: CASH,
    RESET_USER_POINTS: RATED, RESET_ALL_POINTS: RATED,
    REQUEST_FACE_REVERIFY: FACES, REQUIRE_FACE_VERIFICATION: FACES, STOP_FACE_VERIFICATION: FACES,
    ACCEPT_FACE_CONSENT: FACES, WITHDRAW_FACE_CONSENT: FACES, VIEW_FACE_PHOTO: FACES,
    // On a task or an obligation.
    APPLY_TASK_PENALTY: PAY,
    RATE_TASK: ["tasks.rate", "employees.view_appraisal"], RATE_OBLIGATION: ["obligations.rate", "employees.view_appraisal"],
    UPDATE_PAYMENT_STATUS: ["tasks.pay", "costs.view"], BULK_UPDATE_PAYMENT_STATUS: ["tasks.pay", "costs.view"], BULK_UPDATE_PAYMENT: ["tasks.pay", "costs.view"],
    SET_SERVICE_FEE: CHARGES, SET_NOT_CHARGED: CHARGES, COLLECT_CHARGES: CHARGES, UNCOLLECT_CHARGE: CHARGES,
    // On a client: its people, its tax position, and its area.
    ADD_CLIENT_ACCOUNT: CLIENT_PEOPLE, ADD_CLIENT_ACCOUNT_NOT_SENT: CLIENT_PEOPLE, REMOVE_CLIENT_ACCOUNT: CLIENT_PEOPLE,
    RESEND_CLIENT_INVITATION: CLIENT_PEOPLE, RESEND_CLIENT_INVITATION_NOT_SENT: CLIENT_PEOPLE, ACCEPT_CLIENT_INVITATION: CLIENT_PEOPLE,
    CLIENT_SIGN_IN: CLIENT_PEOPLE, CLIENT_SIGN_IN_FAILURE: CLIENT_PEOPLE, CLIENT_PASSWORD_CHANGE: CLIENT_PEOPLE,
    CLIENT_MFA_RESET: CLIENT_PEOPLE, CLIENT_MFA_ENABLED: CLIENT_PEOPLE, CLIENT_MFA_DISABLED: CLIENT_PEOPLE,
    CLIENT_TRUST_DEVICE: CLIENT_PEOPLE, CLIENT_REMOVE_TRUSTED_DEVICE: CLIENT_PEOPLE,
    UPDATE_TAX_POSITION: TAX, UPDATE_TAX_POSITION_NOT_EMAILED: TAX, SHOW_TAX_NOTICE: TAX, HIDE_TAX_NOTICE: TAX,
    START_CLIENT_PORTAL_PREVIEW: ["client_portal.preview"], END_CLIENT_PORTAL_PREVIEW: ["client_portal.preview"],
}

/** Done by one of a client's own people, who have no account among the company's: nobody is named as having done it. */
export const CLIENT_ACTIONS = [
    "CLIENT_SIGN_IN", "CLIENT_SIGN_IN_FAILURE", "CLIENT_PASSWORD_CHANGE", "PASSWORD_RESET", "ACCEPT_CLIENT_INVITATION",
    "CLIENT_MFA_ENABLED", "CLIENT_MFA_DISABLED", "CLIENT_TRUST_DEVICE", "CLIENT_REMOVE_TRUSTED_DEVICE",
] as const

export type StoredEntry = {
    id: string
    action: string
    entityType: string
    entityId: string
    userId: string | null
    superAdminId: string | null
    details: unknown
    before: unknown
    after: unknown
}

type Json = Record<string, unknown>
export const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v)

const holds = (actor: Actor, any: AnyOf) => any.some(permission => canCompanyWide(actor, permission))

/** What the item an entry is on needs, or null for one that's no company's to read. */
function needsOf(entry: Pick<StoredEntry, "entityType" | "details">): AnyOf | null {
    // More time asked for, on a task or on an obligation.
    if (entry.entityType === "DEADLINE_REQUEST" && isObject(entry.details) && entry.details.obligationId) return ITEM_NEEDS.OBLIGATION
    return Object.prototype.hasOwnProperty.call(ITEM_NEEDS, entry.entityType) ? ITEM_NEEDS[entry.entityType as keyof typeof ITEM_NEEDS] : null
}

/** Whether this reader may open the item an entry is on. */
export function seesItem(actor: Actor, entry: Pick<StoredEntry, "entityType" | "details">): boolean {
    const needs = needsOf(entry)
    return !!needs && holds(actor, needs)
}

/** Whether this reader may read what an entry says: its item is theirs to open, and so is what the act was about. */
export function seesDetails(actor: Actor, entry: Pick<StoredEntry, "action" | "entityType" | "details">): boolean {
    if (!seesItem(actor, entry)) return false
    // A rollback says what the act it undid said.
    const undone = entry.action === "ROLL_BACK" && isObject(entry.details) && typeof entry.details.rolledBack === "string" ? entry.details.rolledBack : null
    const action = undone ?? entry.action
    // A client's person's new password, and not an employee's.
    if (action === "PASSWORD_RESET" && entry.entityType === "VENDOR") return holds(actor, CLIENT_PEOPLE)
    const more = Object.prototype.hasOwnProperty.call(ACTION_NEEDS, action) ? ACTION_NEEDS[action] : null
    return !more || holds(actor, more)
}

/** Pay, wherever it's said: a person's edited account has their salary among the rest of it. */
const PAY_FIELDS = new Set(["salary", "salaryEffective", "salaryReason", "payable", "netPay", "personDeductions", "otherDebts"])

/** What only Nizmo reads: technical, its own hold over the company, a file's address, and whoever wrote something by a name with nothing to say whose. */
const LEFT_OUT = new Set([
    "ip", "stack", "route", "method", "schema", "sessionVersion", "attested", "attestationReason", "textVersion", "logoUrl", "url", "avatar", "receiptUrl", "receipt",
    "dimensions", "format", "company", "companyName", "adminSettingsEnabled", "adminSettingsTabs", "lifecycleNoticesSent",
    "subscriptionType", "trialPreset", "trialEnd", "trialExtensionDays", "totalExtensionDays", "extendTrialDays", "graceExtensionHours",
    "createdBy", "lastEditBy", "lastStatusUpdateBy", "author", "authorName", "uploadedBy", "comments", "memberCosts", "memberPaymentStatus",
])
/** A secret, though its writer hides it already (lib/redact.ts). */
const SECRET = /password|passcode|token|secret/i

/** Of one act alone: signing in says no more than who and when. */
const LEFT_OUT_OF: Record<string, readonly string[]> = { LOGIN: ["email", "role"], LOGIN_FAILURE: ["email"] }

/** An ID's field, and the field its name is shown as; any other ID says nothing to a reader, and is left out. */
const NAMED_AS: Record<string, string> = {
    assigneeIds: "assignees", newAssigneeIds: "newAssignees", removedIds: "removedAssignees",
    userId: "person", targetUserId: "person", forUserId: "person", fromUserId: "fromPerson", toUserId: "toPerson",
    createdById: "createdBy", teamLeaderId: "teamLeader",
    clientId: "clientName", previousClientId: "previousClient", forClientId: "forClient", vendorId: "clientName",
    taskId: "taskTitle", forTaskId: "forTask", fromTaskId: "fromTask", toTaskId: "toTask", obligationId: "obligationTitle",
    sectionId: "section", accountId: "account", roleId: "roleName", roleIds: "roleNames", defaultRoleId: "defaultRole", returnRoleId: "returnRole",
}
/** Whose value may be an ID with nothing in its name to say so: a team's old and new leader. */
const EITHER = new Set(["from", "to", "before", "after", "old", "new", "affected"])

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v)

/** Every ID in what an entry says, to be named. */
export function idsIn(value: unknown, into = new Set<string>()): Set<string> {
    if (isId(value)) into.add(value)
    else if (Array.isArray(value)) for (const one of value) idsIn(one, into)
    else if (isObject(value)) for (const one of Object.values(value)) idsIn(one, into)
    return into
}

/** A value with the IDs in it named; undefined where there's nothing left to say. */
function named(value: unknown, reference: boolean, nameOf: (id: string) => string | null, seesPay: boolean): unknown {
    if (isId(value)) return nameOf(value) ?? (reference ? GONE : undefined)
    if (Array.isArray(value)) {
        const kept = value.map(one => named(one, reference, nameOf, seesPay)).filter(one => one !== undefined)
        return value.length > 0 && kept.length === 0 ? undefined : kept
    }
    return isObject(value) ? shownFields(value, { nameOf, seesPay, reference }) : value
}

/** What a reader sees of an entry's fields, at any depth; undefined where that is nothing. */
function shownFields(fields: Json, { nameOf, seesPay, reference = false, without = [] }: {
    nameOf: (id: string) => string | null; seesPay: boolean; reference?: boolean; without?: readonly string[]
}): Json | undefined {
    const out: Json = {}
    for (const [key, value] of Object.entries(fields)) {
        if (LEFT_OUT.has(key) || SECRET.test(key) || isId(key) || without.includes(key) || value === undefined) continue
        if (PAY_FIELDS.has(key) && !seesPay) { out[key] = HIDDEN; continue }
        const as = Object.prototype.hasOwnProperty.call(NAMED_AS, key) ? NAMED_AS[key] : null
        if (!as && /(^id|Ids?)$/.test(key)) continue
        const shown = named(value, !!as || reference || EITHER.has(key), nameOf, seesPay)
        if (shown !== undefined) out[as ?? key] = shown
    }
    return Object.keys(out).length > 0 ? out : undefined
}

/**
 * What a reader is told an entry changed and kept, or that it's hidden. The
 * item's own name, said already as what the entry is on, isn't said again.
 */
export function shownEntry(actor: Actor, entry: StoredEntry, nameOf: (id: string) => string | null, itemName: string | null):
    { hidden: true } | { hidden: false; details: unknown; before: unknown; after: unknown } {
    const never = LEFT_OUT_OF[entry.action] ?? []
    if (!seesDetails(actor, entry)) {
        // Nothing's hidden where nobody would be told anything, as of a sign-in.
        const says = [entry.details, entry.before, entry.after].some(part => isObject(part) && shownFields(part, { nameOf: () => GONE, seesPay: true, without: never }))
        return says ? { hidden: true } : { hidden: false, details: null, before: null, after: null }
    }
    const seesPay = canCompanyWide(actor, "salary.view")
    // A record is said by its section and its client.
    const itemNames = itemName ? [itemName, ...itemName.split(/[,،] /)] : []
    const part = (value: unknown, own: boolean) => {
        if (!isObject(value)) return null
        // As typed, or by its ID: whose request it is, or whose fee.
        const said = (key: string) => {
            const it = isId(value[key]) ? NAMED_AS[key] && nameOf(value[key]) : ["name", "title", "taskTitle", "userName"].includes(key) && value[key]
            return !!it && itemNames.includes(it as string)
        }
        const again = own ? Object.keys(value).filter(said) : []
        return shownFields(value, { nameOf, seesPay, without: [...never, ...again] }) ?? null
    }
    // A name that changed is the change: said again whole.
    const changed = isObject(entry.before) && isObject(entry.after)
    return { hidden: false, details: part(entry.details, true), before: part(entry.before, !changed), after: part(entry.after, !changed) }
}

/**
 * Whether an entry's item is named to this reader. Whose something is, always:
 * the log says who did what, and to whom. The company and a payroll month say
 * nothing by their name. The rest, such as a task's title or a client, only to
 * whoever may open it.
 */
export function namesItem(actor: Actor, entry: Pick<StoredEntry, "entityType" | "details">): boolean {
    return isPersonItem(entry.entityType) || entry.entityType === "COMPANY" || entry.entityType === "PAYROLL" || seesItem(actor, entry)
}

/** Where an entry's item is a person: whose request, pay or punch it was. */
const PERSON_ITEMS: ReadonlySet<string> = new Set([
    "USER", "SALARY", "SALARY_ADVANCE", "DEBT", "DAY_OFF_REQUEST", "EXPENSE", "ATTENDANCE_DAY_DECISION", "ATTENDANCE_DISCREPANCY", "ATTENDANCE_PUNCH", "ATTENDANCE_CODE",
    "MISSING_PUNCH_REQUEST", "MISSION_REQUEST", "OVERTIME_APPROVAL", "PERMISSION_REQUEST", "CHECK_IN_PHONE", "FACE_REVIEW", "ROLE_REQUEST",
])
export const isPersonItem = (entityType: string) => PERSON_ITEMS.has(entityType)

/** What someone asks for or takes back for themselves: whoever did it is whose it is. */
const ONES_OWN = /^(REQUEST|REPORT|REGISTER|SUBMIT|WITHDRAW|CANCEL|CREATE)_/

/** The person an entry's item is, or whose it is: named in what it kept, or on its row (`rows`), or whoever asked. */
export function personOf(entry: StoredEntry, rows: ReadonlyMap<string, string>): string | null {
    if (!isPersonItem(entry.entityType)) return null
    if (entry.entityType === "USER") return entry.entityId
    const details = isObject(entry.details) ? entry.details : {}
    for (const key of ["forUserId", "targetUserId", "userId"]) if (isId(details[key])) return details[key]
    return rows.get(entry.entityId) ?? (entry.entityType === "SALARY" ? entry.entityId : ONES_OWN.test(entry.action) ? entry.userId : null)
}

/** The name an entry kept of its own item, for one that's gone or has no row to read. A person's is only ever a person's. */
export function keptName(entry: Pick<StoredEntry, "entityType" | "details" | "before" | "after">): string | null {
    const keys = isPersonItem(entry.entityType) ? ["userName", "name"] : ["title", "name", "taskTitle", "fileName"]
    const details = isObject(entry.details) ? entry.details : {}
    const places = [entry.before, details, entry.after, details.before, details.after]
    for (const place of places) {
        if (!isObject(place)) continue
        for (const key of keys) {
            const value = place[key]
            if (typeof value === "string" && value.trim()) return value
            // As it is now, of a name that changed.
            if (isObject(value)) for (const side of [value.new, value.to]) if (typeof side === "string" && side.trim()) return side
        }
    }
    return null
}

/** Who did it, as a company is told: one of its people, Nizmo's team, a client's person, or the system. */
export type DoneBy =
    | { kind: "person"; id: string; name: string; role: string }
    | { kind: "nizmo" }
    | { kind: "client"; name: string | null }
    | { kind: "system" }

/** Whether a client's own person did it (`CLIENT_ACTIONS`). */
export const byClient = (entry: Pick<StoredEntry, "action" | "entityType" | "userId" | "superAdminId">): boolean =>
    !entry.userId && !entry.superAdminId && entry.entityType === "VENDOR" && (CLIENT_ACTIONS as readonly string[]).includes(entry.action)

/** The three the list is filtered by besides one of the company's people. */
export const DONE_BY = ["NIZMO", "CLIENT", "SYSTEM"] as const
export type DoneByKind = typeof DONE_BY[number]

export type CompanyAuditEntry = {
    id: string
    action: string
    createdAt: string
    item: { type: string; name: string | null; href: string | null }
    by: DoneBy
    /** What it says is for whoever may open its item. */
    hidden: boolean
    details: unknown
    before: unknown
    after: unknown
}

export type CompanyAuditList = {
    data: CompanyAuditEntry[]
    total: number
    page: number
    totalPages: number
    /** What the company's log can be narrowed to: only what's in it. */
    offered: { people: { id: string; name: string }[]; doneBy: DoneByKind[]; items: string[]; actions: string[] }
}

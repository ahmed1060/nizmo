import type { AUDIT_ENTITY_TYPES } from "@/lib/audit-codes"
import { GONE, HIDDEN } from "@/lib/audit-marks"
import type { Module } from "@/lib/features/bundles"
import { definitionOf, type Permission } from "@/lib/permissions/catalogue"
import { canCompanyWide, type Actor } from "@/lib/permissions/can"
import { COMPANY_SETTINGS_TABS, type CompanySettingsTab, type CompanySettingsTabKey } from "@/lib/company-settings-tabs"
import { AUTOMATIC_FIELD } from "@/lib/tax-notice-settings"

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
/**
 * What opens something: a permission, held for the whole company, as the log
 * is the company's and not a team's, and in its package; a tab of the
 * company's settings, which the Super Admin may keep from its people whatever
 * their permissions; or what the company itself has to have on as well:
 * setting up its own terminals or tax server, and appraisals.
 *
 * What's a client's takes seeing every client as well (client-visibility.ts):
 * someone sees the clients they're on, and the log is of them all.
 */
type Need = Permission | { ofEveryClient: Permission } | { tab: CompanySettingsTabKey } | { allowed: "terminals" | "taxServer" | "appraisals" }
/** Any one of these. */
type AnyOf = readonly [Need, ...Need[]]
/** For whoever reads the log. */
const EVERYONE = "everyone"
type Needs = AnyOf | typeof EVERYONE

/** Who's reading: their permissions, and what of their company's settings is theirs to see (CompanyAuditService.readerOf). */
export type Reader = Actor & {
    has: (module: Module) => boolean
    settings: { tabs: readonly CompanySettingsTabKey[]; terminals: boolean; taxServer: boolean; appraisals: boolean }
}

/** Nizmo's own: its system, packages, payments and templates. No company reads them, whoever's company an entry names. */
export const PLATFORM_ITEMS = [
    "SYSTEM", "SUPER_ADMIN", "PACKAGE", "COMPANY_PAYMENT", "ROLE_TEMPLATE", "POLICY_TEMPLATE", "PUBLIC_HOLIDAY", "TERMINAL_BRAND",
] as const satisfies readonly ItemType[]

/** What Nizmo does with a company as its customer, on items that are otherwise the company's. */
export const PLATFORM_ACTIONS = [
    "SYSTEM_API_ERROR", "CREATE_COMPANY", "DELETE_COMPANY", "ASSIGN_COMPANY_PACKAGE", "EXTEND_COMPANY_TRIAL",
    "START_ROLE_PREVIEW", "END_ROLE_PREVIEW",
    // Its refused check-ins suddenly rising: an alert for Super Admins alone.
    "REVIEW_REFUSED_CHECK_INS",
] as const

const TIME: AnyOf = ["attendance.view_team"]
/** Employee numbers, imports and reports of a missing punch: whoever corrects attendance, as their screens ask. */
const CORRECTS: AnyOf = ["attendance.correct"]
const TERMINALS: AnyOf = [{ allowed: "terminals" }]
const ATTENDANCE_TAB: AnyOf = [{ tab: "attendance" }]
const PAYROLL_TAB: AnyOf = [{ tab: "payroll" }]
const ROLES: AnyOf = ["employees.assign_role"]
const CLIENTS: AnyOf = ["clients.view_all"]
const RECORDS: AnyOf = [{ ofEveryClient: "records.view" }]
const CHARGES: AnyOf = [{ ofEveryClient: "charges.view" }]
const CLIENT_PEOPLE: AnyOf = [{ ofEveryClient: "client_accounts.view" }]
const TAX: AnyOf = [{ ofEveryClient: "tax.view" }]
const PORTAL_PREVIEW: AnyOf = [{ ofEveryClient: "client_portal.preview" }]
const LEAVE: AnyOf = ["dayoff.view"]

/**
 * What opens each kind of item: its name on the entry, and what the entry
 * says. Always what opens every one of its kind in the company, never what
 * opens some, such as one's own.
 */
export const ITEM_NEEDS: Record<Exclude<ItemType, typeof PLATFORM_ITEMS[number]>, Needs> = {
    USER: ["employees.view"],
    SALARY: ["salary.view"],
    // One asked for is for whoever approves them, and one being paid back is pay: ACTION_NEEDS.
    SALARY_ADVANCE: ["salary_advances.approve", "salary.view"],
    DEBT: ["debts.view"],
    PAYROLL: ["payroll.view"],
    DAY_OFF_REQUEST: LEAVE,
    REQUEST: ["requests.view"],
    TASK: ["tasks.view"],
    TASK_REQUEST: ["task_requests.approve"],
    // A task's or an obligation's: see needsOf.
    DEADLINE_REQUEST: ["tasks.extend"],
    OBLIGATION: ["obligations.view"],
    LIST_ENTRY: ["lists.add", "lists.rename", "lists.merge", "lists.archive"],
    // A client: VENDOR is its first name, kept in the log.
    VENDOR: CLIENTS,
    CLIENT: CLIENTS,
    // The company's own places and its clients': an entry doesn't always say whose.
    LOCATION: [{ ofEveryClient: "locations.view" }],
    SECTION: RECORDS,
    NOTE: RECORDS,
    // An account opens to the roles given it; the log says what's in every one.
    CASH_ACCOUNT: ["cash_accounts.manage"],
    // One with no task: a task's, paid back, is with its costs (needsOf).
    EXPENSE: ["expenses.approve", "expenses.pay"],
    // Whoever only records them sees their own alone.
    CLIENT_EXPENSE: [{ ofEveryClient: "client_expenses.approve" }],
    CLIENT_FEE: [{ ofEveryClient: "client_expenses.record" }, { ofEveryClient: "client_fees.approve" }],
    CLIENT_STATEMENT: CHARGES,
    CLIENT_MESSAGE: ["client_messages.manage"],
    TAX_SERVER: [{ allowed: "taxServer" }],
    // Its settings, each with its own tab: see COMPANY_ACTS.
    COMPANY: EVERYONE,
    ATTENDANCE_CALENDAR: ATTENDANCE_TAB,
    ATTENDANCE_POLICY: ATTENDANCE_TAB,
    WORK_LOCATION: ATTENDANCE_TAB,
    ROLE: ROLES,
    ROLE_REQUEST: ROLES,
    ROLE_CHANGE_REQUEST: ROLES,
    ACCESS_REVIEW: ROLES,
    ATTENDANCE_AGENT: TERMINALS,
    ATTENDANCE_DEVICE: TERMINALS,
    ATTENDANCE_CODE: CORRECTS,
    ATTENDANCE_DAY_DECISION: TIME,
    ATTENDANCE_DISCREPANCY: ["payroll.view"],
    ATTENDANCE_IMPORT: CORRECTS,
    ATTENDANCE_PUNCH: TIME,
    MISSING_PUNCH_REQUEST: CORRECTS,
    MISSION_REQUEST: ["attendance.approve_missions"],
    OVERTIME_APPROVAL: ["attendance.approve_overtime"],
    PERMISSION_REQUEST: ["attendance.approve_permissions"],
    CHECK_IN_PHONE: ["attendance.approve_devices"],
    FACE_REVIEW: ["attendance.approve_face"],
}

/** The kinds of item a company's log has. */
export const COMPANY_ITEMS = Object.keys(ITEM_NEEDS) as (keyof typeof ITEM_NEEDS)[]

const CASH: AnyOf = ["cash_advances.view"]
const PAY: AnyOf = ["salary.view"]
const FACES: AnyOf = ["attendance.approve_face"]
/** A person's points, as their appraisal shows them. Rating work isn't enough: someone on it who rates others' sees their own alone there. */
const RATED: AnyOf = [{ allowed: "appraisals" }]
const ADVANCES: AnyOf = ["salary_advances.approve"]
/** A person's employment record. */
const EMPLOYMENT: AnyOf = ["employees.edit"]
/** A task's costs, paid to whoever they're due to. */
const TASK_COSTS: AnyOf = ["tasks.pay", "costs.view"]
/** Roles and what each allows: the Super Admin's tab alone, whoever may give a role to a person. */
const ROLES_TAB: AnyOf = [{ tab: "roles" }]
const NAME_CHANGES: AnyOf = ["profile_requests.review"]
const PORTAL_SETTINGS: AnyOf = ["client_messages.manage"]

/** An act that says more than its item does, such as cash given to a person: what else reading it needs. */
export const ACTION_NEEDS: Record<string, AnyOf> = {
    // On a person.
    UPDATE_PERSON_DEDUCTIONS: PAY, DECIDE_SUSPENDED_DAYS: PAY, APPLY_MANUAL_PENALTY: PAY,
    RESEND_SETTLEMENT: ["settlements.view"],
    END_CONTRACT: EMPLOYMENT, REINSTATE_USER: EMPLOYMENT,
    SYSTEM_DAY_OFF_RESET: LEAVE, CREATE_DAY_OFF: LEAVE, CARRY_DAY_OFF_CREDIT: LEAVE, UNDO_CARRY_DAY_OFF_CREDIT: LEAVE,
    GIVE_CASH_ADVANCE: CASH, RETURN_CASH_ADVANCE: CASH, CORRECT_CASH_ADVANCE: CASH, CONFIRM_CASH_ADVANCE: CASH,
    MOVE_CASH_ADVANCE: CASH, TRANSFER_CASH_ADVANCE: CASH, SETTLE_CASH_ADVANCE: CASH,
    RESET_USER_POINTS: RATED, RESET_ALL_POINTS: RATED,
    REQUEST_FACE_REVERIFY: FACES, REQUIRE_FACE_VERIFICATION: FACES, STOP_FACE_VERIFICATION: FACES,
    ACCEPT_FACE_CONSENT: FACES, WITHDRAW_FACE_CONSENT: FACES, VIEW_FACE_PHOTO: FACES,
    REQUEST_PROFILE_UPDATE: NAME_CHANGES, APPROVE_PROFILE_UPDATE: NAME_CHANGES, REJECT_PROFILE_UPDATE: NAME_CHANGES,
    // On a salary advance.
    REQUEST_SALARY_ADVANCE: ADVANCES, WITHDRAW_SALARY_ADVANCE: ADVANCES, REJECT_SALARY_ADVANCE: ADVANCES,
    APPROVE_SALARY_ADVANCE: PAY, SETTLE_SALARY_ADVANCE: PAY, MOVE_SALARY_ADVANCE_INSTALLMENT: PAY, SALARY_ADVANCE_AT_CONTRACT_END: PAY,
    // On a punch the system flagged.
    ACCEPT_FLAGGED_CHECK_IN: CORRECTS, REJECT_FLAGGED_CHECK_IN: CORRECTS,
    // On a task or an obligation.
    APPLY_TASK_PENALTY: PAY,
    RATE_TASK: RATED, RATE_OBLIGATION: RATED,
    UPDATE_PAYMENT_STATUS: TASK_COSTS, BULK_UPDATE_PAYMENT_STATUS: TASK_COSTS, BULK_UPDATE_PAYMENT: TASK_COSTS,
    SET_SERVICE_FEE: CHARGES, SET_NOT_CHARGED: CHARGES, COLLECT_CHARGES: CHARGES, UNCOLLECT_CHARGE: CHARGES,
    // On a client: its people, its tax position, and its area.
    ADD_CLIENT_ACCOUNT: CLIENT_PEOPLE, ADD_CLIENT_ACCOUNT_NOT_SENT: CLIENT_PEOPLE, REMOVE_CLIENT_ACCOUNT: CLIENT_PEOPLE,
    RESEND_CLIENT_INVITATION: CLIENT_PEOPLE, RESEND_CLIENT_INVITATION_NOT_SENT: CLIENT_PEOPLE, ACCEPT_CLIENT_INVITATION: CLIENT_PEOPLE,
    CLIENT_SIGN_IN: CLIENT_PEOPLE, CLIENT_SIGN_IN_FAILURE: CLIENT_PEOPLE, CLIENT_PASSWORD_CHANGE: CLIENT_PEOPLE,
    CLIENT_MFA_RESET: CLIENT_PEOPLE, CLIENT_MFA_ENABLED: CLIENT_PEOPLE, CLIENT_MFA_DISABLED: CLIENT_PEOPLE,
    CLIENT_TRUST_DEVICE: CLIENT_PEOPLE, CLIENT_REMOVE_TRUSTED_DEVICE: CLIENT_PEOPLE,
    UPDATE_TAX_POSITION: TAX, UPDATE_TAX_POSITION_NOT_EMAILED: TAX, SHOW_TAX_NOTICE: TAX, HIDE_TAX_NOTICE: TAX,
    START_CLIENT_PORTAL_PREVIEW: PORTAL_PREVIEW, END_CLIENT_PORTAL_PREVIEW: PORTAL_PREVIEW,
}

/**
 * What reading an act on the company itself needs. One that isn't here is
 * told as done, and its details as hidden: the company's settings hold what
 * Nizmo agreed with it too.
 */
export const COMPANY_ACTS: Record<string, Needs> = {
    // Each setting for itself: SETTING_NEEDS.
    UPDATE_COMPANY: EVERYONE,
    UPDATE_PAYROLL_DEDUCTIONS: PAYROLL_TAB, UPDATE_SALARY_ADVANCE_POLICY: PAYROLL_TAB,
    SET_ATTENDANCE_PAYROLL_FROM: ATTENDANCE_TAB, CONFIRM_FACE_LEGAL: ATTENDANCE_TAB, WITHDRAW_FACE_LEGAL: ATTENDANCE_TAB,
    COPY_ROLES: ROLES_TAB, SET_DEFAULT_ROLE: ROLES_TAB,
    CLIENT_MFA_POLICY: PORTAL_SETTINGS,
}

/** Who's told a company's setting changed: whoever is shown the tab it's on, as its settings API answers (visibleSettingsTabs). One that isn't here is nobody's. */
export const SETTING_NEEDS: Record<string, Needs> = {
    ...Object.fromEntries((COMPANY_SETTINGS_TABS as readonly CompanySettingsTab[]).flatMap(tab => tab.fields.map((field): [string, AnyOf] => [field, [{ tab: tab.key as CompanySettingsTabKey }]]))),
    ...Object.fromEntries(Object.values(AUTOMATIC_FIELD).map((field): [string, AnyOf] => [field, [{ tab: "notifications" }]])),
    taxClaimsSource: PORTAL_SETTINGS, taxUpdateEmails: PORTAL_SETTINGS,
    // On every page its people open.
    name: EVERYONE, nameAr: EVERYONE, moduleLabels: EVERYONE, moduleIcons: EVERYONE,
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
    /** Whether an expense's entry is a task's cost paid back, as its row says. */
    taskCost?: boolean
}

type Json = Record<string, unknown>
export const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v)

const own = <T>(of: Record<string, T>, key: string): T | null => Object.prototype.hasOwnProperty.call(of, key) ? of[key] : null

function meets(reader: Reader, need: Need): boolean {
    if (typeof need === "string") {
        const { module } = definitionOf(need)
        return (!module || reader.has(module)) && canCompanyWide(reader, need)
    }
    if ("ofEveryClient" in need) return meets(reader, "clients.view_all") && meets(reader, need.ofEveryClient)
    return "tab" in need ? reader.settings.tabs.includes(need.tab) : reader.settings[need.allowed]
}
const holds = (reader: Reader, needs: Needs) => needs === EVERYONE || needs.some(need => meets(reader, need))

/** What says which item an entry is on. */
type ItemOf = Pick<StoredEntry, "entityType" | "details" | "taskCost">

/** What the item an entry is on needs, or null for one that's no company's to read. */
function needsOf(entry: ItemOf): Needs | null {
    if (entry.entityType === "EXPENSE" && (entry.taskCost || (isObject(entry.details) && (entry.details.taskId || entry.details.costId)))) return TASK_COSTS
    // More time asked for, on a task or on an obligation.
    if (entry.entityType === "DEADLINE_REQUEST" && isObject(entry.details) && entry.details.obligationId) return ["obligations.extend"]
    return own(ITEM_NEEDS, entry.entityType)
}

/** Whether this reader may open the item an entry is on. */
export function seesItem(reader: Reader, entry: ItemOf): boolean {
    const needs = needsOf(entry)
    return !!needs && holds(reader, needs)
}

/** The act an entry's words are of: a rollback says what the one it undid said. */
const actOf = (entry: Pick<StoredEntry, "action" | "details">): string =>
    entry.action === "ROLL_BACK" && isObject(entry.details) && typeof entry.details.rolledBack === "string" ? entry.details.rolledBack : entry.action

/** Whether this reader may read what an entry says: its item is theirs to open, and so is what the act was about. */
export function seesDetails(reader: Reader, entry: ItemOf & Pick<StoredEntry, "action">): boolean {
    if (!seesItem(reader, entry)) return false
    const action = actOf(entry)
    if (entry.entityType === "COMPANY") {
        const needs = own(COMPANY_ACTS, action)
        return !!needs && holds(reader, needs)
    }
    // A client's person's new password, and not an employee's.
    if (action === "PASSWORD_RESET" && entry.entityType === "VENDOR") return holds(reader, CLIENT_PEOPLE)
    const more = own(ACTION_NEEDS, action)
    return !more || holds(reader, more)
}

/** What an ID may be of, once it's found in the company. */
export type NamedKind = "person" | "nizmo" | "role" | "task" | "obligation" | "client" | "section" | "account" | "location"
export type Named = { kind: NamedKind; name: string }

/** Whose name an entry on something else says: people's always, a role's as theirs, and the rest to whoever may open it. */
export const KIND_NEEDS: Record<NamedKind, Needs> = {
    person: EVERYONE, nizmo: EVERYONE, role: EVERYONE,
    task: ["tasks.view"], obligation: ["obligations.view"], client: CLIENTS, section: RECORDS,
    account: ["cash_accounts.manage"], location: [{ ofEveryClient: "locations.view" }],
}

/**
 * A field that needs more than its entry does, wherever it's said: pay, such
 * as a person's salary in their edited account; the points of their
 * appraisal; their own number; what a role allows; and the names of other
 * items, kept as typed.
 */
const FIELD_NEEDS: Record<string, Needs> = {
    salary: PAY, salaryEffective: PAY, salaryReason: PAY, payable: PAY, netPay: PAY, personDeductions: PAY, otherDebts: PAY,
    salaryMoved: PAY, deductSuspension: PAY, suspendedDays: PAY,
    pointsChange: RATED, pointsDeducted: RATED,
    asked: ADVANCES, overInstallment: ADVANCES, overDebts: ADVANCES,
    whatsappNumber: EMPLOYMENT,
    grants: ROLES_TAB, separationOfDuties: ROLES_TAB, worksWithLess: ROLES_TAB,
    taskTitle: KIND_NEEDS.task, taskTitles: KIND_NEEDS.task, obligationTitle: KIND_NEEDS.obligation, clientName: KIND_NEEDS.client, clientNameAr: KIND_NEEDS.client,
}

/** What only Nizmo reads: technical, its own hold over the company, a file's address, and whoever wrote something by a name with nothing to say whose. */
const LEFT_OUT = new Set([
    "ip", "stack", "route", "method", "schema", "sessionVersion", "attested", "attestationReason", "textVersion", "logoUrl", "url", "avatar", "receiptUrl", "receipt",
    "dimensions", "format", "company", "companyName", "adminSettingsEnabled", "adminSettingsTabs", "lifecycleNoticesSent",
    "subscriptionType", "trialPreset", "trialEnd", "trialExtensionDays", "totalExtensionDays", "extendTrialDays", "graceExtensionHours",
    "createdBy", "lastEditBy", "lastStatusUpdateBy", "author", "authorName", "uploadedBy", "comments", "memberCosts", "memberPaymentStatus",
])
/** A secret, though its writer hides it already (lib/redact.ts). */
const SECRET = /password|passcode|token|secret/i

/** Of one act alone: signing in says no more than who and when, and which browsers someone trusts is on their own Security page. */
const LEFT_OUT_OF: Record<string, readonly string[]> = {
    LOGIN: ["email", "role"], LOGIN_FAILURE: ["email"],
    TRUST_DEVICE: ["device"], REMOVE_TRUSTED_DEVICE: ["devices"], CLIENT_TRUST_DEVICE: ["device", "devices"], CLIENT_REMOVE_TRUSTED_DEVICE: ["device", "devices"],
}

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

/**
 * The same, of one act or on one kind of item alone: how much of a client's
 * tax position and of its people went with it, and which leave an absence
 * became and what it took, where everyone who sees the day sees it's leave.
 */
const GONE_WITH_IT = { claims: TAX, people: CLIENT_PEOPLE }
const FIELD_NEEDS_ON: Record<string, Record<string, Needs>> = {
    ARCHIVE_VENDOR: GONE_WITH_IT, DELETE_VENDOR: GONE_WITH_IT,
    ATTENDANCE_DAY_DECISION: { type: LEAVE, daysToDeduct: LEAVE, deductionType: LEAVE, salaryDays: LEAVE },
}

/** How an entry's fields are read: whose name each ID is, what it's on, and what this reader may see. Without a reader, as if they saw it all. */
type Reading = { nameOf: (id: string) => Named | null; on: StoredEntry; reader: Reader | null }

/** A value with the IDs in it named, or hidden where the name is of what this reader may not open; undefined where there's nothing left to say. */
function named(value: unknown, reference: boolean, reading: Reading): unknown {
    if (isId(value)) {
        const it = reading.nameOf(value)
        if (!it) return reference ? GONE : undefined
        return !reading.reader || holds(reading.reader, KIND_NEEDS[it.kind]) ? it.name : HIDDEN
    }
    if (Array.isArray(value)) {
        const kept = value.map(one => named(one, reference, reading)).filter(one => one !== undefined)
        return value.length > 0 && kept.length === 0 ? undefined : kept
    }
    return isObject(value) ? shownFields(value, reading, { reference }) : value
}

/** What a reader sees of an entry's fields, at any depth; undefined where that is nothing. */
function shownFields(fields: Json, reading: Reading, { reference = false, without = [] }: { reference?: boolean; without?: readonly string[] } = {}): Json | undefined {
    const out: Json = {}
    for (const [key, value] of Object.entries(fields)) {
        if (LEFT_OUT.has(key) || SECRET.test(key) || isId(key) || without.includes(key) || value === undefined) continue
        const on = own(FIELD_NEEDS_ON, actOf(reading.on)) ?? own(FIELD_NEEDS_ON, reading.on.entityType)
        const needs = (on && own(on, key)) ?? own(FIELD_NEEDS, key)
        // Nothing there, nothing hidden.
        if (needs && value !== null && reading.reader && !holds(reading.reader, needs)) { out[key] = HIDDEN; continue }
        const as = own(NAMED_AS, key)
        if (!as && /(^id|Ids?)$/.test(key)) continue
        const shown = named(value, !!as || reference || EITHER.has(key), reading)
        if (shown !== undefined) out[as ?? key] = shown
    }
    return Object.keys(out).length > 0 ? out : undefined
}

/**
 * What a reader is told an entry changed and kept, or that it's hidden. The
 * item's own name, said already as what the entry is on, isn't said again.
 */
export function shownEntry(reader: Reader, entry: StoredEntry, nameOf: (id: string) => Named | null, itemName: string | null):
    { hidden: true } | { hidden: false; details: unknown; before: unknown; after: unknown } {
    const never = LEFT_OUT_OF[entry.action] ?? []
    const parts = [entry.details, entry.before, entry.after]
    // Nothing's hidden where nobody would be told anything, as of a sign-in.
    const says = (without: (part: Json) => readonly string[]) => parts.some(part => isObject(part) && shownFields(part, { nameOf, on: entry, reader: null }, { without: [...never, ...without(part)] }))
    if (!seesDetails(reader, entry)) return says(() => []) ? { hidden: true } : { hidden: false, details: null, before: null, after: null }

    // A company's settings, each for whoever is shown its tab. One that isn't
    // theirs isn't named either: the Super Admin keeps the tab itself from
    // them. A rollback's own words say which act it undid, and why.
    const settings = entry.entityType === "COMPANY" && actOf(entry) === "UPDATE_COMPANY"
    const itsOwn = (part: Json) => part === entry.details && entry.action === "ROLL_BACK" ? Object.keys(part) : []
    const notTheirs = (part: Json) => !settings ? [] : Object.keys(part).filter(key => {
        const needs = own(SETTING_NEEDS, key)
        return !itsOwn(part).includes(key) && !(needs && holds(reader, needs))
    })
    if (settings && says(itsOwn) && !says(part => [...itsOwn(part), ...notTheirs(part)])) return { hidden: true }

    // A record is said by its section and its client.
    const itemNames = itemName ? [itemName, ...itemName.split(/[,،] /)] : []
    const part = (value: unknown, once: boolean) => {
        if (!isObject(value)) return null
        // As typed, or by its ID: whose request it is, or whose fee.
        const said = (key: string) => {
            const it = isId(value[key]) ? NAMED_AS[key] && nameOf(value[key])?.name : ["name", "title", "taskTitle", "userName"].includes(key) && value[key]
            return !!it && itemNames.includes(it as string)
        }
        const again = once ? Object.keys(value).filter(said) : []
        return shownFields(value, { nameOf, on: entry, reader }, { without: [...never, ...notTheirs(value), ...again] }) ?? null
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
export function namesItem(reader: Reader, entry: ItemOf): boolean {
    return isPersonItem(entry.entityType) || entry.entityType === "COMPANY" || entry.entityType === "PAYROLL" || seesItem(reader, entry)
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
    const keys = isPersonItem(entry.entityType) ? ["userName", "name"]
        : ["title", "name", ...(["TASK", "DEADLINE_REQUEST"].includes(entry.entityType) ? ["taskTitle"] : []), "fileName"]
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

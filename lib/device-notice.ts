import type { TranslationKey } from "@/lib/translations"
import type { NoticeKey } from "@/lib/notice"

/**
 * Which of the bell's notices also reach a person's own devices, a phone or a
 * computer with the site closed, and what the lock screen says
 * (LATER_CHANGES_PLAN.md §7.76).
 *
 * A device gets what asks something of the person, or answers what they asked
 * for. The rest stays in the bell: sent everything, people switch it all off.
 *
 * What a lock screen shows can be read by whoever is beside the phone, so its
 * texts are written apart from the bell's and hold no name, title, amount or
 * reason. Money is left out in words too: an answer about a salary advance
 * says a request was answered.
 */

/** The kinds a person can turn off for themselves, by the names on their settings page. */
export const DEVICE_KINDS = ["ASSIGNED_WORK", "DECISIONS", "RESULTS", "ATTENDANCE", "PAYROLL", "REPORTS", "SYSTEM"] as const
/** A client's people have the one kind, and turn a device on or off instead. */
export type DeviceKind = (typeof DEVICE_KINDS)[number] | "CLIENT"

export type DeviceTextKey = Extract<TranslationKey, `push_${string}`>

export type DeviceRule = {
    kind: DeviceKind
    text: DeviceTextKey
    /** Useful only at its moment: not held for quiet hours, nor to go with others. */
    atOnce?: true
    /** Says how many wait and how many are overdue after its text, from the notice's own numbers. */
    counted?: true
}

/** Stays in the bell. */
const BELL = "BELL"
/** Not a notice: a word or a part of another's sentence, or an email's. */
const PART = "PART"

const work = (text: DeviceTextKey): DeviceRule => ({ kind: "ASSIGNED_WORK", text })
const decide = (text: DeviceTextKey): DeviceRule => ({ kind: "DECISIONS", text })
const result = (text: DeviceTextKey): DeviceRule => ({ kind: "RESULTS", text })
const attendance = (text: DeviceTextKey): DeviceRule => ({ kind: "ATTENDANCE", text })
const payroll = (text: DeviceTextKey): DeviceRule => ({ kind: "PAYROLL", text })
const system = (text: DeviceTextKey): DeviceRule => ({ kind: "SYSTEM", text })
const client = (text: DeviceTextKey): DeviceRule => ({ kind: "CLIENT", text })
const report = (text: DeviceTextKey): DeviceRule => ({ kind: "REPORTS", text, counted: true })

/**
 * Every notice there is. The type asks for each key, so a new notice doesn't
 * compile until somebody has decided whether it reaches a device.
 */
export const DEVICE_RULES: Record<NoticeKey, DeviceRule | typeof BELL | typeof PART> = {
    // Work given to them, sent back to them, or running out of time.
    notice_task_assigned: work("push_task_new"),
    notice_task_imported: work("push_task_new"),
    notice_task_transferred: work("push_task_new"),
    notice_task_reverted: work("push_task_back"),
    notice_task_rejected: work("push_task_back"),
    notice_task_transfer_back: work("push_task_back"),
    notice_part_rejected: work("push_part_back"),
    notice_task_transferred_away: work("push_part_needed"),
    notice_work_sent_back: work("push_work_back"),
    notice_submission_sent_back: work("push_work_back"),
    notice_obligation_given: work("push_obligation_new"),
    notice_obligation_recurred: work("push_obligation_new"),
    notice_obligation_rejected: work("push_obligation_back"),
    notice_obligation_rejected_why: work("push_obligation_back"),
    notice_obligation_sent_back: work("push_obligation_back"),
    notice_obligation_sent_back_by: work("push_obligation_back"),
    notice_obligation_reverted: work("push_obligation_back"),
    notice_obligation_due: work("push_obligation_due"),
    notice_task_extended: work("push_deadline_extended"),
    notice_obligation_extended: work("push_deadline_extended"),
    notice_obligation_comment: work("push_comment"),
    notice_note_expiring_today: work("push_record_today"),
    notice_note_expiring: work("push_record_expiring"),
    // From the office's tax server (TAX_SERVER_PLAN.md): theirs to put right for a client.
    notice_tax_password_refused: work("push_tax_password_refused"),
    notice_tax_not_matched: work("push_tax_not_matched"),
    notice_tax_from_run: work("push_tax_from_run"),
    notice_tax_from_run_claim: work("push_tax_from_run"),
    notice_tax_claim_unread: work("push_tax_claim_unread"),

    // Waiting for their decision.
    notice_task_submitted: decide("push_task_handed_in"),
    notice_task_all_handed_in: decide("push_task_handed_in"),
    notice_part_submitted: decide("push_task_handed_in"),
    notice_obligation_handed_in: decide("push_obligation_handed_in"),
    notice_obligation_all_handed_in: decide("push_obligation_handed_in"),
    notice_expense_sent: decide("push_expense_waiting"),
    notice_dayoff_requested: decide("push_dayoff_waiting"),
    notice_task_request_new: decide("push_task_request_waiting"),
    notice_salary_advance_requested: decide("push_request_waiting"),
    notice_request_new: decide("push_request_waiting"),
    notice_more_time_asked: decide("push_more_time_waiting"),
    notice_att_phone_requested: decide("push_phone_waiting"),
    notice_face_review: decide("push_face_waiting"),
    notice_att_permission_requested: decide("push_request_waiting"),
    notice_att_mission_requested: decide("push_request_waiting"),
    notice_att_missing_reported: decide("push_request_waiting"),
    notice_att_overtime_waiting: decide("push_overtime_waiting"),
    notice_att_overtime_waiting_many: decide("push_overtime_waiting"),
    notice_acting_held: decide("push_acting_waiting"),

    // The answer to what they asked for.
    notice_dayoff_approved: result("push_dayoff_approved"),
    notice_dayoff_rejected: result("push_dayoff_rejected"),
    notice_dayoff_reevaluated: result("push_dayoff_changed"),
    notice_dayoff_change_rolled_back: result("push_dayoff_changed"),
    notice_dayoff_rolled_back: result("push_dayoff_waiting_again"),
    notice_dayoff_marked: result("push_dayoff_marked"),
    notice_dayoff_mark_undone: attendance("push_attendance_updated"),
    notice_att_permission_approved: result("push_attendance_request_answered"),
    notice_att_permission_rejected: result("push_attendance_request_answered"),
    notice_att_missing_approved: result("push_attendance_request_answered"),
    notice_att_missing_rejected: result("push_attendance_request_answered"),
    notice_att_overtime_approved: result("push_attendance_request_answered"),
    notice_att_overtime_part_approved: result("push_attendance_request_answered"),
    notice_att_overtime_rejected: result("push_attendance_request_answered"),
    notice_att_mission_approved: result("push_attendance_request_answered"),
    notice_att_mission_rejected: result("push_attendance_request_answered"),
    notice_att_mission_cancelled: result("push_mission_cancelled"),
    notice_expense_approved: result("push_expense_approved"),
    notice_expense_rejected: result("push_expense_rejected"),
    notice_expense_paid: result("push_expense_paid"),
    notice_expense_rolled_back: result("push_expense_waiting_again"),
    notice_expense_payment_rolled_back: result("push_expense_due_again"),
    notice_expense_added: result("push_expense_added"),
    // A month they approved, or marked paid: theirs to do again.
    notice_payroll_approval_rolled_back: work("push_payroll_rolled_back"),
    notice_payroll_paid_rolled_back: work("push_payroll_rolled_back"),
    notice_task_request_approved: result("push_task_request_answered"),
    notice_task_request_rejected: result("push_task_request_answered"),
    notice_task_request_not_created: result("push_task_request_answered"),
    notice_salary_advance_approved: result("push_request_answered"),
    notice_salary_advance_rejected: result("push_request_answered"),
    notice_salary_advance_rolled_back: result("push_request_waiting_again"),
    notice_request_status: result("push_request_answered"),
    notice_more_time_approved: result("push_more_time_answered"),
    notice_more_time_rejected: result("push_more_time_answered"),
    notice_more_time_rejected_plain: result("push_more_time_answered"),
    notice_name_change_approved: result("push_request_answered"),
    notice_name_change_rejected: result("push_request_answered"),

    // Their own attendance. An absence isn't named on a lock screen.
    notice_att_day_incomplete: attendance("push_punch_missing"),
    notice_att_day_to_confirm: attendance("push_punch_to_confirm"),
    notice_att_day_absent: attendance("push_attendance_updated"),
    notice_att_checkin_reminder: { ...attendance("push_check_in_reminder"), atOnce: true },
    notice_att_checkin_accepted: attendance("push_attendance_updated"),
    notice_att_checkin_rejected: attendance("push_attendance_updated"),
    notice_att_phone_approved: attendance("push_phone_answered"),
    notice_att_phone_rejected: attendance("push_phone_answered"),
    notice_att_phone_revoked: attendance("push_phone_answered"),
    notice_face_approved: attendance("push_face_answered"),
    notice_face_rejected: attendance("push_face_answered"),
    notice_face_reverify: attendance("push_face_again"),

    // Their payslip, with no amount (§7.85).
    notice_payslip_ready: payroll("push_payslip_ready"),
    notice_payslip_amended: payroll("push_payslip_amended"),

    // Whoever runs the system, or the company's terminals, tax server and subscription.
    notice_att_agent_silent: system("push_terminal_silent"),
    notice_att_terminal_silent: system("push_terminal_silent"),
    notice_att_in_company: system("push_terminal_silent"),
    notice_att_refusals_rose: system("push_refusals_rose"),
    notice_tax_server_silent: system("push_tax_server_silent"),
    notice_tax_server_in_company: system("push_tax_server_silent"),
    notice_tax_password_in_company: system("push_tax_password_refused"),
    notice_trial_ending: system("push_company_subscription"),
    notice_grace_ending: system("push_company_subscription"),
    notice_grace_started: system("push_company_subscription"),
    notice_company_locked: system("push_company_subscription"),
    notice_subscription_expiring_operator: system("push_company_subscription"),
    notice_subscription_expiring: system("push_subscription"),

    // A company report has gone out (§7.73).
    notice_report_week: report("push_report_week"),
    notice_report_month: report("push_report_month"),
    notice_report_both: report("push_report_both"),

    // A client's people, in the portal.
    notice_client_statement_approved: client("push_client_statement"),
    notice_portal_tax_LETTERS: client("push_client_tax"),
    notice_portal_tax_ALERTS: client("push_client_tax"),
    notice_portal_tax_BELL: client("push_client_tax"),
    notice_portal_tax_more: client("push_client_tax"),
    notice_portal_tax_position: client("push_client_tax_position"),
    notice_portal_section_shared: client("push_client_documents"),
    notice_portal_record_added: client("push_client_documents"),
    notice_portal_file_added: client("push_client_documents"),
    notice_portal_document_expiring: client("push_client_document_expiring"),
    notice_portal_security_new_browser: { ...client("push_client_new_device"), atOnce: true },
    notice_portal_security_password: { ...client("push_client_password"), atOnce: true },
    notice_portal_security_enabled: { ...client("push_client_two_factor"), atOnce: true },
    notice_portal_security_disabled: { ...client("push_client_two_factor"), atOnce: true },
    notice_portal_security_reset: { ...client("push_client_two_factor"), atOnce: true },

    // For their information, with nothing to do.
    notice_task_updated: BELL,
    notice_obligation_edited: BELL,
    notice_task_approved: BELL,
    notice_part_approved: BELL,
    notice_part_closed: BELL,
    notice_obligation_approved: BELL,
    notice_task_completed_unrated: BELL,
    notice_obligation_completed_unrated: BELL,
    notice_task_rated: BELL,
    notice_obligation_rated: BELL,
    notice_task_rated_titled: BELL,
    notice_obligation_rated_titled: BELL,
    notice_task_rating_excluded: BELL,
    notice_obligation_rating_excluded: BELL,
    notice_task_rating_waiting: BELL,
    notice_obligation_rating_waiting: BELL,
    notice_task_rating_reminder: BELL,
    notice_obligation_rating_reminder: BELL,
    notice_task_deleted: BELL,
    notice_obligation_deleted: BELL,
    notice_obligation_removed: BELL,
    notice_task_transfer_undone: BELL,
    notice_work_review_rolled_back: BELL,
    notice_work_rating_rolled_back: BELL,
    notice_task_check_in_counted: BELL,
    notice_team_leader_now: BELL,
    notice_team_unassigned: BELL,
    notice_team_joined: BELL,
    notice_team_left: BELL,
    notice_team_joined_left: BELL,
    notice_acting_ended: BELL,
    notice_client_fee_stopped: BELL,
    // Pay, which a lock screen doesn't speak of.
    notice_bonus_added: BELL,
    notice_bonus_added_egp: BELL,
    notice_deduction_added: BELL,
    notice_deduction_added_egp: BELL,
    notice_task_penalty: BELL,
    notice_salary_advance_settled: BELL,
    notice_salary_advance_moved: BELL,
    notice_salary_advance_change_rolled_back: BELL,
    notice_bonus_rolled_back: BELL,
    notice_deduction_rolled_back: BELL,

    notice_just_now: PART,
    notice_client_statement_period: PART,
    notice_portal_document_email_today: PART,
    notice_portal_document_email_expiring: PART,
    notice_note_suffix: PART,
    notice_reason_suffix: PART,
    notice_someone_new: PART,
    notice_someone: PART,
    notice_name: PART,
    notice_people: PART,
    notice_acting_held_last_admin: PART,
    notice_acting_held_reports: PART,
    notice_date_range: PART,
    notice_dayoff_type_REGULAR: PART,
    notice_dayoff_type_SICK: PART,
    notice_dayoff_type_EMERGENCY: PART,
    notice_dayoff_type_UNPAID: PART,
    notice_dayoff_type_CASUAL: PART,
    notice_dayoff_from_salary: PART,
    notice_salary_advance_paid_CASH: PART,
    notice_salary_advance_paid_BANK_TRANSFER: PART,
    notice_salary_advance_changed: PART,
    notice_mission_day: PART,
    notice_mission_days: PART,
    notice_report_waiting: PART,
    notice_report_late: PART,
    notice_tax_two: PART,
    notice_tax_three: PART,
    notice_tax_claim: PART,
    notice_tax_claim_no_number: PART,
}

/** What a device gets of a notice, or null for one that stays in the bell: an older one, kept as text alone, does. */
export function deviceRule(messageKey: string | null | undefined): DeviceRule | null {
    if (!messageKey || !Object.hasOwn(DEVICE_RULES, messageKey)) return null
    const rule = DEVICE_RULES[messageKey as NoticeKey]
    return typeof rule === "string" ? null : rule
}

/** Every key a device can get, for asking the database. */
export const DEVICE_NOTICE_KEYS = (Object.keys(DEVICE_RULES) as NoticeKey[]).filter(key => deviceRule(key) !== null)

/** Several of one kind in one notification: new tasks and new obligations by name, any others as their kind. */
const MANY_OF_TEXT: Partial<Record<DeviceTextKey, string>> = { push_task_new: "push_many_tasks", push_obligation_new: "push_many_obligations" }
const MANY_OF_KIND: Record<DeviceKind, string> = {
    ASSIGNED_WORK: "push_many_work",
    DECISIONS: "push_many_decisions",
    RESULTS: "push_many_results",
    ATTENDANCE: "push_many_attendance",
    PAYROLL: "push_many_payroll",
    REPORTS: "push_many_reports",
    SYSTEM: "push_many_system",
    CLIENT: "push_many_client",
}

/** The two numbers a company report's notice has (lib/company-report-notice.ts), 0 for one that isn't a number. */
function countsOf(params: unknown): { waiting: number; late: number } {
    const of = (name: "waiting" | "late") => {
        const n = (params as Record<string, { params?: { n?: unknown } } | undefined> | null | undefined)?.[name]?.params?.n
        return typeof n === "number" ? n : 0
    }
    return { waiting: of("waiting"), late: of("late") }
}

/**
 * What the lock screen says for the notices going together, all of one kind:
 * the one's own text, or how many there are. In the reader's language and
 * digits, with the word in the form its number takes (lib/plural.ts).
 *
 * `params` are the one's own details, of which only a report's two numbers
 * are ever read: nothing else in them may be on a lock screen.
 */
export function deviceText(messageKeys: readonly string[], t: (key: TranslationKey) => string, language: string, params?: unknown): string {
    const rules = messageKeys.map(deviceRule).filter(rule => rule !== null)
    if (rules.length === 0) return ""
    const [{ kind, text, counted }] = rules
    const lang = language === "ar" ? "ar" : "en"
    const num = (n: number) => n.toLocaleString(lang === "ar" ? "ar-EG" : "en-GB")
    if (rules.length === 1) {
        if (!counted) return t(text)
        const { waiting, late } = countsOf(params)
        return [t(text), waiting && t("push_report_waiting").replace("{n}", num(waiting)), late && t("push_report_late").replace("{n}", num(late))].filter(Boolean).join(" ")
    }
    const stem = (rules.every(rule => rule.text === text) && MANY_OF_TEXT[text]) || MANY_OF_KIND[kind]
    const form = new Intl.PluralRules(lang).select(rules.length)
    return t(`${stem}_${form}` as TranslationKey).replace("{n}", num(rules.length))
}

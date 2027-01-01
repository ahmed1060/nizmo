import type { TranslationKey } from "@/lib/translations"

/**
 * A notification's message as a translation key and its details, so it reads
 * in the language of whoever opens the bell, not whoever caused it.
 *
 * Details are what the sentence mentions: a name or a title as written, a
 * number, a date (shown in the reader's format), or another key — a label
 * such as a built-in role, or a part of the sentence that is there only
 * sometimes, such as " Reason: …".
 *
 * Pure, and without the dictionaries: the bell passes its own t(), so neither
 * language is bundled with it (see lib/translations/index.ts). The server's
 * English copy is written by lib/notice-row.ts.
 */

export type NoticeKey = Extract<TranslationKey, `notice_${string}`>

export type NoticeParam =
    | string
    | number
    | { date: string }
    | { time: string }
    /** A month, "2026-12", by its name and year. */
    | { month: string }
    | { key: TranslationKey; params?: Record<string, NoticeParam> }

export type NoticeText = { key: NoticeKey; params?: Record<string, NoticeParam> }

/** A date in the reader's format, or its month alone by name. Dates are sent as ISO strings. */
export type DateFormat = (iso: string, month?: boolean) => string

/**
 * A date as the bell and the phone's notice write it, in the reader's
 * language: day, month, year, in Arabic digits in Arabic (DESIGN.md §3.3,
 * §5.1). In UTC, the day it was sent for, wherever it's read.
 */
export function noticeDate(language: string): DateFormat {
    const locale = language === "ar" ? "ar-EG" : "en-GB"
    return (iso, month) => new Date(iso).toLocaleDateString(locale, { timeZone: "UTC", ...(month && { month: "long", year: "numeric" }) })
}

export function renderNotice(
    text: { key: TranslationKey; params?: Record<string, NoticeParam> },
    t: (key: TranslationKey) => string,
    formatDate: DateFormat,
    formatTime: TimeFormat = time => time,
    formatNumber: NumberFormat = n => String(n),
): string {
    const params = text.params ?? {}
    // One pass: a title that happens to contain "{name}" is shown as written,
    // not filled in.
    return t(text.key).replace(/\{(\w+)\}/g, (whole, name: string) => {
        if (!(name in params)) return whole
        const value = params[name]
        if (typeof value === "number") return formatNumber(value)
        if (typeof value === "string") return value
        if ("date" in value) return formatDate(value.date)
        if ("time" in value) return formatTime(value.time)
        if ("month" in value) return formatDate(`${value.month}-01`, true)
        return renderNotice(value, t, formatDate, formatTime, formatNumber)
    })
}

/** A time of day, "HH:MM" on the clock where it happened, in the reader's format. */
export type TimeFormat = (hhmm: string) => string

/**
 * A time of day as the bell and the phone's notice write it: as it was on the
 * clock, in Arabic digits in Arabic (DESIGN.md §3.3; after #487).
 */
export function noticeTime(language: string): TimeFormat {
    return hhmm => language === "ar" ? hhmm.replace(/[0-9]/g, d => "٠١٢٣٤٥٦٧٨٩"[Number(d)]) : hhmm
}

/** A number in a notice, an amount or a count, in the reader's digits. */
export type NumberFormat = (n: number) => string

/**
 * A number as the bell and the phone's notice write it: Arabic digits in
 * Arabic (DESIGN.md §3.3; LATER_CHANGES_PLAN.md §7.47), as noticeTime does
 * for a time of day.
 */
export function noticeNumber(language: string): NumberFormat {
    return n => language === "ar" ? String(n).replace(/[0-9]/g, d => "٠١٢٣٤٥٦٧٨٩"[Number(d)]).replace(".", "٫") : String(n)
}

/** An optional part of a sentence: the key when there is something to say, nothing otherwise. */
export function optional(key: TranslationKey, params: Record<string, NoticeParam>, when: unknown): NoticeParam {
    return when ? { key, params } : ""
}

const KIND_LABEL = {
    SUPER_ADMIN: "role_super_admin",
    ADMIN: "role_admin",
    TEAM_LEADER: "role_team_leader",
    EMPLOYEE: "role_employee",
} as const satisfies Record<string, TranslationKey>

/** A role by name: a built-in one in the reader's language (lib/role-label.ts), any other as named. */
export function roleParam(role: { name: string; builtIn?: string | null } | null | undefined): NoticeParam {
    if (!role) return ""
    const key = role.builtIn ? KIND_LABEL[role.builtIn as keyof typeof KIND_LABEL] : undefined
    return key ? { key } : role.name
}

/** What kind of account somebody has (User.role), as a word: "Admin", not "ADMIN". */
export function roleKindParam(kind: string): NoticeParam {
    const key = KIND_LABEL[kind as keyof typeof KIND_LABEL]
    return key ? { key } : kind.replace(/_/g, " ")
}

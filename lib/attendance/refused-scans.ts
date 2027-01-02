import type { PunchFault } from "@/lib/attendance/agent-payloads"
import type { TranslationKey } from "@/lib/translations"

/**
 * The scans refused from an office's agent, as its card shows them
 * (ATTENDANCE_PLAN.md §17.15): what both the server and the screen use.
 */

/** How long a refused scan is kept, from when it last came. */
export const REFUSED_KEPT_DAYS = 60
/** The most the list shows, newest first; the badge counts them all. */
export const REFUSED_SHOWN = 500

/** Why an agent's scan is refused: where or when it was made, or what's wrong with the record itself. */
export type RefusedReason = "UNKNOWN_DEVICE" | "DEVICE_RETIRED" | "MONTH_LOCKED" | "IN_FUTURE" | PunchFault

/** A refused scan as the list gets it. */
export type RefusedScan = {
    id: string
    reason: string
    /** For a month whose payroll is approved, which: 'YYYY-MM'. */
    month: string | null
    /** Its wall-clock time, with no zone. */
    at: string | null
    /** Its employee number, as it came, and whose it is where somebody has it. */
    number: string | null
    person: { firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null } | null
    /** The terminal's name where it's the company's, and its serial number. */
    terminal: string | null
    serialNumber: string | null
}

/** An agent's refused scans: each one of a person's or a number's, and the damaged records nobody can be named for, counted. */
export type RefusedList = {
    /** How many there are of `scans`, which holds the newest of them. */
    total: number
    scans: RefusedScan[]
    damaged: {
        /** How many have an employee number that's missing or can't be read, a time no calendar has, or the rest of them damaged. */
        number: number; time: number; other: number
        /** When the first and the last of them came. */
        from: string; to: string
    } | null
}

/** A damaged record for the file of them: as it was sent (`asSent`), and when it first came. */
export type DamagedRecord = { reason: string; sent: string | null; terminal: string | null; arrived: Date }

/** What's wrong with a record itself, not with when or where it was sent. */
export const DAMAGED_REASONS = ["NO_NUMBER", "INVALID_NUMBER", "INVALID_TIME", "UNREADABLE"] as const satisfies readonly RefusedReason[]
/** The most their file holds, the newest to come: twice what the office's terminal had in its memory when it was misread. */
export const DAMAGED_IN_FILE = 50_000

const SENT_FIELDS = ["serialNumber", "userNumber", "at"] as const
export type AsSent = Partial<Record<(typeof SENT_FIELDS)[number], string>>
const MAX_SENT = 100

/** A damaged record's own three fields as they came, as JSON, which writes what text can't hold as an escape: a null can't be stored. */
export function asSent(record: unknown): string {
    const kept: AsSent = {}
    if (typeof record === "object" && record !== null) for (const field of SENT_FIELDS) {
        // Its own alone: a list has an `at` of its kind's.
        const value = Object.hasOwn(record, field) ? (record as Record<string, unknown>)[field] : null
        if (value !== null) kept[field] = (typeof value === "string" ? value : JSON.stringify(value)).slice(0, MAX_SENT)
    }
    return JSON.stringify(kept)
}

/** What came, to be read: a character that shows nothing, or that a file can't hold, as its code, such as \x01. */
export const shownAsSent = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Cs}\uFFFE\uFFFF]/gu, c => {
    const code = c.codePointAt(0)!.toString(16)
    return code.length <= 2 ? `\\x${code.padStart(2, "0")}` : `\\u${code.padStart(4, "0")}`
})

const WHY: Record<Exclude<RefusedReason, "NO_NUMBER" | "INVALID_NUMBER">, TranslationKey> = {
    INVALID_TIME: "att_refused_why_INVALID_TIME",
    UNREADABLE: "att_refused_why_UNREADABLE",
    UNKNOWN_DEVICE: "att_refused_why_UNKNOWN_DEVICE",
    DEVICE_RETIRED: "att_refused_why_DEVICE_RETIRED",
    MONTH_LOCKED: "att_refused_why_MONTH_LOCKED",
    IN_FUTURE: "att_refused_why_IN_FUTURE",
}

/** Why a scan was refused, in words. Its month's approved payroll is named; a day a final settlement counted has no month to name. */
export function whyRefused(scan: Pick<RefusedScan, "reason" | "month">): TranslationKey {
    if (scan.reason === "MONTH_LOCKED" && !scan.month) return "att_refused_why_SETTLED"
    return WHY[scan.reason as keyof typeof WHY] ?? "att_refused_why_UNREADABLE"
}

const FAULT: Record<(typeof DAMAGED_REASONS)[number], TranslationKey> = {
    NO_NUMBER: "att_refused_fault_NO_NUMBER",
    INVALID_NUMBER: "att_refused_fault_INVALID_NUMBER",
    INVALID_TIME: "att_refused_fault_INVALID_TIME",
    UNREADABLE: "att_refused_fault_UNREADABLE",
}

/** What's wrong with a damaged record, in a few words, for its row in the file. */
export const faultOf = (reason: string): TranslationKey => FAULT[reason as keyof typeof FAULT] ?? "att_refused_fault_UNREADABLE"

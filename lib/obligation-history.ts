/**
 * An obligation's history in words (LATER_CHANGES_PLAN.md §7.33, 33d-2;
 * DESIGN.md, An obligation's comments and history). Its audit lines, as
 * 33c-4 keeps them, said as what happened to it: opened, handed in,
 * approved, rejected or sent back with the reason, moved along, people and
 * files added and taken off, returned to In progress, its review rolled back. A line from before
 * 33c-4, which kept the request as sent, reads "Changed.". No database here:
 * the page and its card read it alike.
 */

import { shownFileName } from "@/lib/file-kind"

export type TwoNames = { en: string; ar: string | null }

export type HistorySentence =
    | { kind: "created" | "opened" | "handedIn" | "approved" | "rejected" | "sentBack" | "returned" | "reviewRolledBack" | "changed" }
    | { kind: "moved"; from: string; to: string }
    | { kind: "peopleAdded" | "peopleRemoved"; ids: string[] }
    | { kind: "filesAdded" | "filesRemoved"; names: string[] }
    | { kind: "reason"; reason: string }
    | { kind: "extended"; to: string }

const KEY = {
    created: "obligation_history_created",
    opened: "obligation_history_opened",
    handedIn: "obligation_history_handed_in",
    approved: "obligation_history_approved",
    rejected: "obligation_history_rejected",
    sentBack: "obligation_history_sent_back",
    returned: "obligation_history_returned",
    reviewRolledBack: "obligation_history_review_rolled_back",
    changed: "obligation_history_changed",
    moved: "obligation_history_moved",
    peopleAdded: "obligation_history_people_added",
    peopleRemoved: "obligation_history_people_removed",
    filesAdded: "obligation_history_files_added",
    filesRemoved: "obligation_history_files_removed",
    reason: "obligation_history_reason",
    extended: "obligation_history_extended",
} as const
export const HISTORY_KEYS = [...Object.values(KEY), "obligation_history_someone_gone"]

/** The actions an obligation's history reads. */
export const HISTORY_ACTIONS = ["UPDATE_OBLIGATION", "REVERT_OBLIGATION", "EXTEND_OBLIGATION", "ROLL_BACK"]

const APPROVED = ["APPROVED", "COMPLETED", "AWAITING_RATING"]
const record = (v: unknown): Record<string, unknown> | null => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null
const strings = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []

/** What one audit line says, or null when it's left out. */
export function historySentences(action: string, raw: unknown): HistorySentence[] | null {
    const details = record(raw)
    if (action === "EXTEND_OBLIGATION") {
        // Its deadline extended (§7.34, 34a-1): the new date, and why when said.
        if (!details || typeof details.to !== "string") return null
        const why = typeof details.reason === "string" && details.reason.trim() ? details.reason : null
        return [{ kind: "extended", to: details.to }, ...(why ? [{ kind: "reason" as const, reason: why }] : [])]
    }
    if (action === "REVERT_OBLIGATION") {
        // Reverting writes two lines: the service's, with its statuses, and the
        // route's own, with the request. Only the service's is read.
        return details && typeof details.newStatus === "string" ? [{ kind: "returned" }] : null
    }
    // A review undone from the audit log (§7.66). Ratings aren't in its history, nor is undoing one.
    if (action === "ROLL_BACK") return details?.rolledBack === "UPDATE_OBLIGATION" ? [{ kind: "reviewRolledBack" }] : null
    if (action !== "UPDATE_OBLIGATION" || !details || Object.keys(details).length === 0) return null

    const said: HistorySentence[] = []
    const status = record(details.status)
    const reason = typeof details.rejectionReason === "string" && details.rejectionReason.trim() ? details.rejectionReason : null
    if (status && typeof status.from === "string" && typeof status.to === "string") {
        const { from, to } = status as { from: string; to: string }
        if (details.onOpening === true) said.push({ kind: "opened" })
        else if (to === "PENDING_CONFIRMATION") said.push({ kind: "handedIn" })
        else if (to === "REJECTED") said.push({ kind: "rejected" })
        else if (from === "PENDING_CONFIRMATION" && APPROVED.includes(to)) said.push({ kind: "approved" })
        else if (from === "PENDING_CONFIRMATION" && to === "IN_PROGRESS" && reason) said.push({ kind: "sentBack" })
        else said.push({ kind: "moved", from, to })
    }
    const added = strings(details.assigneesAdded), removed = strings(details.assigneesRemoved)
    const filesAdded = strings(details.attachmentsAdded), filesRemoved = strings(details.attachmentsRemoved)
    if (added.length) said.push({ kind: "peopleAdded", ids: added })
    if (removed.length) said.push({ kind: "peopleRemoved", ids: removed })
    if (filesAdded.length) said.push({ kind: "filesAdded", names: filesAdded.map(shownFileName) })
    if (filesRemoved.length) said.push({ kind: "filesRemoved", names: filesRemoved.map(shownFileName) })
    if (reason) said.push({ kind: "reason", reason })
    // Kept before 33c-4: the request as sent, which doesn't say what changed.
    return said.length ? said : [{ kind: "changed" }]
}

/** The people a line names, to look their names up. */
export function namedIn(raw: unknown): string[] {
    const details = record(raw)
    return details ? [...strings(details.assigneesAdded), ...strings(details.assigneesRemoved)] : []
}

const pick = (locale: string, name: TwoNames) => {
    const en = name.en.trim(), ar = name.ar?.trim() ?? ""
    return locale === "ar" ? ar || en : en || ar
}
const list = (locale: string, items: string[]) => items.join(locale === "ar" ? "، " : ", ")

/** One sentence in the page's language. */
export function sayHistory(sentence: HistorySentence, t: (key: any) => string, locale: string, people: Record<string, TwoNames>): string {
    const words = t(KEY[sentence.kind])
    switch (sentence.kind) {
        case "moved":
            return words.replace("{from}", t(`status_${sentence.from.toLowerCase()}`)).replace("{to}", t(`status_${sentence.to.toLowerCase()}`))
        case "peopleAdded":
        case "peopleRemoved":
            return words.replace("{names}", list(locale, sentence.ids.map(id => people[id] ? pick(locale, people[id]) : t("obligation_history_someone_gone"))))
        case "filesAdded":
        case "filesRemoved":
            return words.replace("{names}", list(locale, sentence.names))
        case "reason":
            return words.replace("{reason}", sentence.reason)
        case "extended":
            // The date is drawn by the card, in the reader's format, where {date} stands.
            return words
        default:
            return words
    }
}

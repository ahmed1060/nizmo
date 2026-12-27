import { claimProblems, isDay, isOpenClaim, sentClaim, TAX_FILE_MAX_ROWS, TAX_NUMBER_MAX as CLAIM_NUMBER_MAX, toPiastre, words, type ClaimDraft } from "@/lib/tax-file"
import { seen } from "@/lib/seen-text"
import { TAX_NUMBER_MAX, taxNumberKey } from "@/lib/tax-number"

/**
 * What the office's tax server sends (TAX_SERVER_BUILD_PLAN.md, Task 6), read
 * with nothing of it trusted: a client whole, then each of its sections by
 * its own rules, so one that isn't right leaves the others to be saved.
 *
 * A field that isn't known is ignored, so a newer program can send more.
 */

export const SECTIONS = ["CLAIMS", "LETTERS", "ALERTS", "BELL"] as const
export type TaxSection = (typeof SECTIONS)[number]
/** What each is called in what's sent, and in the answer. */
export const SECTION_FIELD = { CLAIMS: "claims", LETTERS: "letters", ALERTS: "alerts", BELL: "bell" } as const satisfies Record<TaxSection, string>

/** Why the program couldn't read a section, or a client at all: codes of its own, stable. */
export const PORTAL_ERRORS = ["PASSWORD_REFUSED", "OTHER_TAXPAYER", "SUBSCRIPTION", "NO_ANSWER"] as const
export type PortalError = (typeof PORTAL_ERRORS)[number]
/** What Nizmo found wrong in a section it was sent. */
export type SectionFault = "CLAIM_AMOUNTS" | "CLAIM_TWICE" | "CLAIM_UNREADABLE" | "UNREADABLE"
/** One thing a run didn't finish of a client: a section, or all of it. */
export type RunProblem = { section: TaxSection | "ALL"; code: PortalError | SectionFault; claim?: string }

/** The most of one section taken at a time, as of a file. */
export const SENT_MAX = TAX_FILE_MAX_ROWS
const RUN_ID_MAX = 100
const NAME_MAX = 200
const TITLE_MAX = 300
const TEXT_MAX = 5_000

export type SentSection = { ok: true; items: unknown[] } | { ok: false; error: PortalError }
export type SentClient = { taxNumber: string; key: string; name: string }
export type ClientSent = SentClient & { runId: string; readOn: string; sections: Partial<Record<TaxSection, SentSection>> }
/** The most clients taken in one request, read or failed. */
export const CLIENTS_MAX = 500
/** Why none of a client is taken: the others in its request still are. */
export type ClientProblem = { problem: "unreadable" | "too_many" }
/** A run's end: the clients that failed whole. `more`: others are in the next request, and the run isn't over. */
export type RunEnd = { runId: string; failed: (SentClient & { error: PortalError })[]; more?: true }
/** A run, or a part of it: clients it read, then its end. Without `failed` the run goes on. */
export type RunSent = { runId: string; clients: (ClientSent | ClientProblem)[]; failed?: RunEnd["failed"]; more?: true }

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)
const text = (value: unknown, max: number) => (typeof value === "string" ? seen(words(value).slice(0, max)).trim() : "")
/** A code from a newer program reads as the portal not answering: the next run tries again either way. */
const portalError = (value: unknown): PortalError => PORTAL_ERRORS.find(code => code === value) ?? "NO_ANSWER"

function sentTaxpayer(sent: Record<string, unknown>): SentClient | null {
    const taxNumber = text(sent.taxNumber, TAX_NUMBER_MAX + 1)
    const key = taxNumber.length <= TAX_NUMBER_MAX ? taxNumberKey(taxNumber) : null
    return key ? { taxNumber, key, name: text(sent.name, NAME_MAX) || taxNumber } : null
}

/** One client as a run sent it, or why none of it is taken. */
export function readClientSent(body: unknown): ClientSent | ClientProblem {
    const unreadable = { problem: "unreadable" as const }
    if (!isObject(body) || !isObject(body.sections)) return unreadable
    const client = sentTaxpayer(body)
    const runId = text(body.runId, RUN_ID_MAX)
    if (!client || !runId || typeof body.readOn !== "string" || !isDay(body.readOn)) return unreadable
    const sections: ClientSent["sections"] = {}
    for (const section of SECTIONS) {
        const sent = body.sections[SECTION_FIELD[section]]
        // Left out: left alone.
        if (sent === undefined || sent === null) continue
        if (!isObject(sent)) return unreadable
        if (sent.ok === false) sections[section] = { ok: false, error: portalError(sent.error) }
        else if (sent.ok !== true || !Array.isArray(sent.items)) return unreadable
        // Counted before any of it is read.
        else if (sent.items.length > SENT_MAX) return { problem: "too_many" }
        else sections[section] = { ok: true, items: sent.items }
    }
    return { ...client, runId, readOn: body.readOn, sections }
}

/** A run as it's sent: its clients, each by its own rules, and its end where this is the last of it. */
export function readRunSent(body: unknown): RunSent | null {
    if (!isObject(body)) return null
    const { clients = [], failed } = body
    const ends = failed !== undefined && failed !== null
    const runId = text(body.runId, RUN_ID_MAX)
    if (!runId || !Array.isArray(clients) || clients.length > CLIENTS_MAX || (!ends && !clients.length)) return null
    const run: RunSent = { runId, clients: clients.map(client => readClientSent(isObject(client) ? { ...client, runId } : null)) }
    if (!ends) return run
    if (!Array.isArray(failed) || failed.length > CLIENTS_MAX) return null
    run.failed = []
    for (const sent of failed) {
        const client = isObject(sent) ? sentTaxpayer(sent) : null
        if (!client) return null
        run.failed.push({ ...client, error: portalError((sent as Record<string, unknown>).error) })
    }
    return body.more === true ? { ...run, more: true } : run
}

/**
 * A client's claims by the rules a file's are saved by, so either way in
 * keeps the same. One paid in full is left out; one that isn't right refuses
 * them all, so what clients see is never part of the truth, and it's named.
 */
export function readClaims(items: unknown[]): { claims: ClaimDraft[] } | { refused: { code: SectionFault; claim?: string } } {
    const claims: ClaimDraft[] = []
    const numbers = new Set<string>()
    for (const item of items) {
        const claim = sentClaim(item)
        const number = claim?.claimNumber || (isObject(item) ? text(item.claimNumber, CLAIM_NUMBER_MAX) : "")
        const refused = (code: SectionFault) => ({ refused: { code, ...(number ? { claim: number.slice(0, CLAIM_NUMBER_MAX) } : {}) } })
        if (!claim) return refused("CLAIM_UNREADABLE")
        // Paid, or closed: not one a client owes. Less than nothing is a mistake.
        if (!isOpenClaim(claim) && claim.remainingAmount >= 0) continue
        const problems = claimProblems(claim)
        if (problems.length) return refused(problems.includes("amounts_dont_add_up") ? "CLAIM_AMOUNTS" : "CLAIM_UNREADABLE")
        if (numbers.has(claim.claimNumber)) return refused("CLAIM_TWICE")
        numbers.add(claim.claimNumber)
        claims.push(toPiastre(claim))
    }
    return { claims }
}

/** A letter, an alert or a bell notification. An alert's type is its title. */
export type NoticeDraft = { number: string; title: string; text: string | null; importance: string | null; day: string | null; fileReady: boolean }

/** The same line sent twice is one; one number with two texts can't be told apart, so none of the section is taken. */
export function readNotices(kind: Exclude<TaxSection, "CLAIMS">, items: unknown[]): { notices: NoticeDraft[] } | { refused: "unreadable" | "repeated" } {
    const notices = new Map<string, NoticeDraft>()
    for (const item of items) {
        if (!isObject(item)) return { refused: "unreadable" }
        const number = text(item.number, CLAIM_NUMBER_MAX + 1)
        const title = text(kind === "ALERTS" ? item.type : item.title, TITLE_MAX)
        const day = item.date === undefined || item.date === null || item.date === "" ? null : item.date
        if (!number || number.length > CLAIM_NUMBER_MAX || !title || (day !== null && (typeof day !== "string" || !isDay(day)))) return { refused: "unreadable" }
        const notice = { number, title, text: text(item.text, TEXT_MAX) || null, importance: text(item.importance, NAME_MAX) || null, day, fileReady: item.fileReady === true }
        const same = notices.get(number)
        if (same && JSON.stringify(same) !== JSON.stringify(notice)) return { refused: "repeated" }
        notices.set(number, notice)
    }
    return { notices: [...notices.values()] }
}

/** The problems a row keeps, read back. */
export const problemsOf = (kept: unknown): RunProblem[] => (Array.isArray(kept) ? (kept as RunProblem[]) : [])

/** The portal took the client's password: it answered, and not by refusing it. Null where that isn't known. */
export function passwordTaken(codes: (RunProblem["code"] | "OK")[]): boolean | null {
    if (codes.includes("PASSWORD_REFUSED")) return false
    return codes.some(code => code !== "NO_ANSWER") ? true : null
}

/** A client the last run didn't finish, as its page lists it. */
export type UnfinishedClient = {
    id: string; name: string; nameAr: string | null; taxNumber: string; problems: RunProblem[]
    /** The day the claims shown are from; none where the client has none yet. */
    asOf: string | null
}
/** A client sent that no client here is. */
export type StrangerClient = { taxNumber: string; name: string; lastSentAt: string }
/** The last run, as its clients stand today. */
export type RunState = { lastRunAt: string; updated: number; unfinished: UnfinishedClient[] }

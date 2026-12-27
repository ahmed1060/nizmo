import { createHash } from "node:crypto"

/**
 * What the tax portal answers, turned into what Nizmo is sent
 * (TAX_SERVER_BUILD_PLAN.md, Task 8). The portal is another program's: a
 * field that's missing or new is met here, and nothing is guessed. A claim
 * that can't be read is sent as one that can't, so Nizmo names it and keeps
 * the client's old figures.
 */

/** Why a section, or a client, couldn't be read: Nizmo's own codes (lib/tax-server/received.ts). */
export type PortalError = "PASSWORD_REFUSED" | "OTHER_TAXPAYER" | "SUBSCRIPTION" | "NO_ANSWER"
export type SentClaim = {
    claimNumber: string; item: string; taxType: string | null; registrationType: string | null
    originalAmount: number | null; paidAmount: number | null; remainingAmount: number | null
    currency: string | null; status: string | null; periodStart: string | null; periodEnd: string | null; dueDate: string | null
}
export type SentLetter = { number: string; title: string; date: string | null; fileReady: boolean }
export type SentAlert = { number: string; type: string; importance: string | null; text: string | null; date: string | null }
export type SentBell = { number: string; title: string; text: string | null; date: string | null }
export type Section<T> = { ok: true; items: T[] } | { ok: false; error: PortalError }
export type Sections = { claims: Section<SentClaim>; letters: Section<SentLetter>; alerts: Section<SentAlert>; bell: Section<SentBell> }

export type Raw = Record<string, unknown>
export const isRaw = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value)

/** A value as its words: a list's choice comes as an object with a name. "-" is the portal's nothing. */
export function word(value: unknown): string {
    if (typeof value === "number" && Number.isFinite(value)) return String(value)
    if (isRaw(value)) return word(value.name ?? value.label ?? value.key ?? "")
    if (typeof value !== "string") return ""
    const text = value.replace(/\s+/g, " ").trim()
    return /^[-–—]$/.test(text) ? "" : text
}

/** The first of these fields that says anything. */
const first = (raw: Raw, names: readonly string[]): unknown => names.map(name => raw[name]).find(value => word(value) !== "")

const real = (day: string): string | null => {
    const date = new Date(`${day}T00:00:00Z`)
    return !Number.isNaN(+date) && date.toISOString().slice(0, 10) === day ? day : null
}
const CAIRO = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" })
/** The day in Egypt at that moment, YYYY-MM-DD. */
export const cairoDay = (at: Date): string => CAIRO.format(at)

/** A date in any way the portal writes one, as YYYY-MM-DD; null where it isn't one. */
export function toDay(value: unknown): string | null {
    const text = word(value)
    const sap = /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/.exec(text)
    // SAP keeps a day as its midnight in UTC.
    if (sap) {
        const at = new Date(Number(sap[1]))
        return Number.isNaN(+at) ? null : at.toISOString().slice(0, 10)
    }
    // A moment with its zone: the day it was in Egypt.
    if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(text)) {
        const at = new Date(text)
        return Number.isNaN(+at) ? null : cairoDay(at)
    }
    const iso = /^(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(text)
    if (iso) return real(`${iso[1]}-${iso[2]}-${iso[3]}`)
    const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?!\d)/.exec(text)
    return local ? real(`${local[3]}-${local[2].padStart(2, "0")}-${local[1].padStart(2, "0")}`) : null
}

/** An amount, "1,250.50" or 1250.5; null where it isn't one. */
export function toAmount(value: unknown): number | null {
    if (typeof value === "number") return Number.isFinite(value) ? value : null
    const text = word(value).replace(/,/g, "")
    return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : null
}

// ---------------------------------------------------------------- claims

/** The table's columns by the names the portal's own answers give them, which differ by page. */
const CLAIM = {
    taxType: ["tax_type", "payment_tax_type", "claim_tax_type"],
    item: ["payment_item", "tax_payment_item", "claim_payment_item", "core_payment_tax_payment_item"],
    registrationType: ["registration_payment_type", "registration_type", "claim_registration_type"],
    /** رقم المطالبة */
    claimNumber: ["claim_number", "payment_claim_number", "claim_id", "core_payment_claim_number"],
    /** قيمة المطالبة */
    original: ["claim_amount", "payment_claim_amount", "amount"],
    /** المبلغ المستحق: what's left to pay. */
    remaining: ["due_amount", "remaining_amount"],
    currency: ["claim_currency", "payment_claim_currency", "currency"],
    status: ["payment_status", "claim_state", "claim_status", "state", "status"],
    periodStart: ["tax_period_from", "payment_tax_period_from", "period_from", "claim_tax_period_from"],
    periodEnd: ["tax_period_to", "payment_tax_period_to", "period_to", "claim_tax_period_to"],
    /** تاريخ انتهاء المطالبة, which Nizmo keeps as the last day to pay before the penalty. */
    due: ["claim_expire_date", "payment_claim_expire_date", "expire_date"],
} as const

const CURRENCIES: Record<string, string> = { EGP: "الجنيه المصري (EGP)", USD: "دولار أمريكي (USD)", EUR: "يورو (EUR)" }
function currencyOf(value: unknown): string | null {
    const key = (isRaw(value) ? word(value.key) : word(value)).toUpperCase()
    return CURRENCIES[key] ?? (word(value) || null)
}

/** The words Nizmo knows an open claim by (lib/tax-file.ts, OPEN_STATUSES). */
export const UNPAID = "في انتظار السداد"
export const PART_PAID = "مسدد جزئيًا"
/** Spelled without what differs by hand: vowel marks, the alef and teh forms, spaces and signs. */
const plain = (text: string) => text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[\s_\-ـ]/g, "")
const known = (...texts: string[]) => new Set(texts.map(plain))
const UNPAID_WORDS = known(UNPAID, "غير مسدد", "غير مسددة", "غير مدفوع", "غير مدفوعة", "unpaid", "not paid", "pending", "pending payment", "open")
const PART_PAID_WORDS = known(PART_PAID, "مسددة جزئيًا", "مسدد جزئي", "مدفوع جزئيًا", "مدفوعة جزئيًا", "partially paid", "partial paid", "partial")
const CLOSED_WORDS = known("مسدد", "مسددة", "تم السداد", "مدفوع", "مدفوعة", "ملغي", "ملغاة", "paid", "fully paid", "cancelled", "canceled", "closed")

/**
 * A claim as Nizmo is sent it. What's paid is its value less what's left.
 *
 * `unknown` is a status that isn't one of the portal's we know, on a claim
 * with something left to pay. Nizmo would take it as paid and drop it, so it
 * goes without its amounts: Nizmo names it and keeps the old figures.
 */
export function claimOf(raw: Raw): { claim: SentClaim; unknown?: string } {
    const of = (name: keyof typeof CLAIM) => first(raw, CLAIM[name])
    const said = word(of("status"))
    const key = plain(said)
    const status = !said ? null : UNPAID_WORDS.has(key) ? UNPAID : PART_PAID_WORDS.has(key) ? PART_PAID : said
    const original = toAmount(of("original"))
    // Nothing paid yet: the portal may leave what's left empty.
    const remaining = toAmount(of("remaining")) ?? (word(of("remaining")) === "" && status === UNPAID ? original : null)
    const claim: SentClaim = {
        claimNumber: word(of("claimNumber")),
        item: word(of("item")),
        taxType: word(of("taxType")) || null,
        registrationType: word(of("registrationType")) || null,
        originalAmount: original,
        paidAmount: original === null || remaining === null ? null : (Math.round(original * 100) - Math.round(remaining * 100)) / 100,
        remainingAmount: remaining,
        currency: currencyOf(of("currency")),
        status,
        periodStart: toDay(of("periodStart")),
        periodEnd: toDay(of("periodEnd")),
        dueDate: toDay(of("due")),
    }
    const isKnown = status === null || status === UNPAID || status === PART_PAID || CLOSED_WORDS.has(key)
    if (isKnown || remaining === 0) return { claim }
    return { claim: { ...claim, originalAmount: null, paidAmount: null, remainingAmount: null }, unknown: said }
}

/**
 * One page of the claims' table: its rows, and how many pages there are.
 * Null where the answer has no list in it, which is a failure and never "no
 * claims": that would clear the client's.
 */
export function claimsPage(body: unknown): { rows: Raw[]; pages: number } | null {
    const data = isRaw(body) ? body.data : undefined
    if (Array.isArray(data)) return data.every(isRaw) ? { rows: data, pages: 1 } : null
    if (!isRaw(data) || !Array.isArray(data.items) || !data.items.every(isRaw)) return null
    const said = isRaw(data.pagination) ? word(data.pagination.total_pages_count) : ""
    if (said && !/^\d+$/.test(said)) return null
    return { rows: data.items, pages: Math.max(1, Number(said || 1)) }
}

// ------------------------------------------- letters, alerts and the bell

const hash = (...parts: (string | null)[]) => `h:${createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24)}`

/**
 * Each line once, each number one line. Where a number is missing, or two
 * lines that differ have the same one, the field isn't a number of its own:
 * the whole list's are made from what the lines say instead.
 */
const MOST_LINES = 1_000
function numbered<T extends { number: string; date: string | null }>(lines: T[], says: (line: T) => (string | null)[]): T[] {
    const by = new Map<string, string>()
    const own = lines.every(line => {
        const text = JSON.stringify(line)
        if (!line.number || line.number.length > 50 || (by.has(line.number) && by.get(line.number) !== text)) return false
        by.set(line.number, text)
        return true
    })
    const all = own ? lines : lines.map(line => ({ ...line, number: hash(...says(line)) }))
    const once = [...new Map(all.map(line => [line.number, line])).values()]
    // Nizmo takes so many at a time: the newest, as it keeps the ones it has.
    return once.length <= MOST_LINES ? once : once.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")).slice(0, MOST_LINES)
}

const cut = (text: string, max: number) => Array.from(text).slice(0, max).join("")

/** مستنداتي. Its line only: the file stays on the portal, so a listed one is there to open. */
export function lettersOf(rows: Raw[]): SentLetter[] {
    return numbered(rows.map(raw => ({
        number: word(raw.DocumentID), title: cut(word(raw.Description) || "مستند", 300), date: toDay(raw.CreatedDate), fileReady: true,
    })), line => [line.title, line.date])
}

const IMPORTANCE: Record<string, string> = { I: "معلومة", W: "تحذير", E: "هام" }

/** The first date a line has that says when it was made. */
function madeOn(raw: Raw): string | null {
    const names = Object.keys(raw).filter(name => /date|time|created/i.test(name) && !/end|due|until|to$/i.test(name))
    return names.sort((a, b) => Number(/creat/i.test(b)) - Number(/creat/i.test(a))).map(name => toDay(raw[name])).find(day => day !== null) ?? null
}

/** التنبيهات */
export function alertsOf(rows: Raw[]): SentAlert[] {
    return numbered(rows.map(raw => {
        const text = word(first(raw, ["AlertText", "Text", "Message", "Description"]))
        const severity = word(first(raw, ["AlertSeverityID", "Severity"]))
        return {
            number: word(raw.AlertID),
            type: cut(word(first(raw, ["AlertTypeDescription", "AlertType"])) || text || "تنبيه", 300),
            importance: IMPORTANCE[severity.toUpperCase()] ?? (severity || null),
            text: cut(text, 4_000) || null,
            date: madeOn(raw),
        }
    }), line => [line.type, line.importance, line.text, line.date])
}

/** إشعارات الجرس: the portal's own names for its fields aren't known, so each is found by what it's called. */
export function bellOf(rows: Raw[]): SentBell[] {
    return numbered(rows.map(raw => {
        const names = Object.keys(raw).filter(name => typeof raw[name] === "string" && word(raw[name]) !== "")
        const titled = ["title", "subject", "header", "short"].map(part => names.find(name => name.toLowerCase().includes(part))).find(name => name !== undefined)
        const texts = names.filter(name => name !== titled && !/type|id$/i.test(name) && /text|message|descr|body|content|long/i.test(name)).map(name => word(raw[name]))
        const text = texts.sort((a, b) => b.length - a.length)[0] ?? ""
        // One that names the taxpayer or a kind of thing is the same on every line.
        const numbers = names.filter(name => /(id|guid|number|no)$/i.test(name) && !/account|type|status|user|partner|valid|category/i.test(name))
        const own = numbers.sort((a, b) => Number(/notif/i.test(b)) - Number(/notif/i.test(a)))[0]
        return {
            number: own ? word(raw[own]) : "",
            title: cut((titled && word(raw[titled])) || text || "إشعار", 300),
            text: cut(text, 4_000) || null,
            date: madeOn(raw),
        }
    }), line => [line.title, line.text, line.date])
}

// --------------------------------------------------- the SAP app's answers

/** An OData list's rows, and where the rest of it is; null where there's no list in the answer. */
export function odataList(body: unknown): { rows: Raw[]; next: string | null } | null {
    const d = isRaw(body) ? body.d : undefined
    const rows = Array.isArray(d) ? d : isRaw(d) ? d.results : undefined
    if (!Array.isArray(rows) || !rows.every(isRaw)) return null
    return { rows, next: isRaw(d) && typeof d.__next === "string" ? d.__next : null }
}

/** Whether a `$batch` only reads: nothing in it but GETs. */
export const batchOnlyReads = (body: string): boolean => !/^(POST|PUT|PATCH|MERGE|DELETE)\s/im.test(body) && !/boundary=.*changeset/i.test(body)

/**
 * The bell's lines from the app's own `$batch`: what each of its reads was
 * answered, in the same order. Null where none that was answered asked for
 * notifications: not the same as there being none. `next` is where the rest
 * of each list is, where the portal sent it in parts.
 */
export function bellInBatch(asked: string, answered: string): { rows: Raw[]; next: string[] } | null {
    const reads = [...asked.matchAll(/^GET\s+(\S+)/gim)].map(match => match[1])
    const answers = answered.split(/^HTTP\/1\.[01]\s+/m).slice(1)
    let found: { rows: Raw[]; next: string[] } | null = null
    reads.forEach((path, at) => {
        const name = path.split("?")[0]
        if (!/notification/i.test(name) || !/^2\d\d/.test(answers[at] ?? "")) return
        const body = answers[at].split(/\r?\n\r?\n/).slice(1).join("\n").split(/\r?\n--/)[0].trim()
        if (/\/\$count$/.test(name)) {
            // Only a count of none says what the list is.
            if (body === "0") found ??= { rows: [], next: [] }
            return
        }
        try {
            const list = odataList(JSON.parse(body))
            if (list) found = { rows: [...(found?.rows ?? []), ...list.rows], next: [...(found?.next ?? []), ...(list.next ? [list.next] : [])] }
        } catch { /* not a list */ }
    })
    return found
}

import { calendarDateStr } from "@/lib/time"
import type { TranslationKey } from "@/lib/translations"

/**
 * The version label (LATER_CHANGES_PLAN.md §7.27; DESIGN.md §5.5): which
 * release of Nizmo is running, named "Version 1.56", with the day it was
 * built and its short code. Safe for the screen and the server alike.
 */

/**
 * The version before the dot, set by hand. Raising it starts the count after
 * the dot again: Version 2, 2.1, 2.2 (services/release.service.ts).
 */
export const VERSION_MAJOR = 1

/** A production release, counted; or a preview or a computer, which isn't. */
export type ReleaseInfo =
    | { kind: "release"; major: number; minor: number; code: string; builtAt: string }
    | { kind: "preview"; code: string | null; builtAt: string | null }

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"
const arabicDigits = (s: string) => s.replace(/\d/g, d => ARABIC_DIGITS[Number(d)])

/** "1" for a version's first release, then "1.56"; «١٫٥٦» in Arabic. */
export function versionNumber(v: { major: number; minor: number }, locale: string): string {
    const n = v.minor > 0 ? `${v.major}.${v.minor}` : `${v.major}`
    return locale === "ar" ? arabicDigits(n).replace(".", "٫") : n
}

/** "Version 1.56", «الإصدار ١٫٥٦», or "Preview". */
export function versionTitle(release: ReleaseInfo, t: (key: TranslationKey) => string, locale: string): string {
    if (release.kind === "preview") return t("version_preview")
    return t("version_title").replace("{n}", versionNumber(release, locale))
}

/** A commit's first seven characters, or nothing for one that isn't a commit. */
export function shortCode(sha: string | null | undefined): string | null {
    return typeof sha === "string" && /^[0-9a-f]{7,40}$/i.test(sha) ? sha.slice(0, 7).toLowerCase() : null
}

const isDay = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(new Date(v).getTime())
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0

/**
 * What the screen takes from `GET /api/version`, or nothing for an answer it
 * can't use: the label isn't drawn then, rather than showing a wrong number.
 */
export function releaseOf(body: unknown): ReleaseInfo | null {
    const d = (body as { data?: Record<string, unknown> | null } | null)?.data
    if (!d || typeof d !== "object") return null
    if (d.kind === "release") {
        if (!isCount(d.major) || d.major < 1 || !isCount(d.minor) || typeof d.code !== "string" || !isDay(d.builtAt)) return null
        return { kind: "release", major: d.major, minor: d.minor, code: d.code, builtAt: d.builtAt }
    }
    if (d.kind === "preview") {
        const code = typeof d.code === "string" ? d.code : null
        const builtAt = isDay(d.builtAt) ? d.builtAt : null
        return { kind: "preview", code, builtAt }
    }
    return null
}

/**
 * "30 Nov 2026", in Nizmo's own calendar (Cairo): a release is Nizmo's, not
 * a company's, and the sign-in page has no company yet. A day in What's new,
 * "2026-11-30", reads the same way.
 */
export function releaseDay(at: string, locale: string): string {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(at) ? at : calendarDateStr(new Date(at))
    const date = new Date(`${day}T00:00:00Z`)
    if (Number.isNaN(date.getTime())) return at
    return date.toLocaleDateString(locale === "ar" ? "ar-EG" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}

/**
 * Whether the dialog shows What's new, from `GET /api/version`: on unless
 * the server says it's off (System settings, §7.27). An answer without it
 * keeps it on, as the switch's own default is.
 */
export function whatsNewOn(body: unknown): boolean {
    return (body as { whatsNew?: unknown } | null)?.whatsNew !== false
}

/**
 * What's new, from the answer asked for again when the dialog opens
 * (Codex's review on PR 463): the switch's state where the answer is one the
 * label can use, and nothing otherwise, so what the label had stays.
 */
export function whatsNewFrom(body: unknown): boolean | null {
    return releaseOf(body) ? whatsNewOn(body) : null
}

/** An entry of What's new as the dialog draws it: for everyone, or the Super Admin's own (§7.44). */
export type NewsEntry = { on: string; en: string; ar: string; superAdmin: boolean; prs?: number[] }

/** Which entries the Super Admin's dialog shows: all, those for everyone, or the Super Admin's own. */
export type NewsView = "all" | "everyone" | "superAdmin"

/**
 * The Super Admin's own entries, from `GET /api/version` (§7.44). The server
 * sends them to a signed-in Super Admin only; anyone else's answer has none,
 * and so does an answer that can't be read. An entry missing a day or either
 * language is left out rather than drawn half.
 */
/** A Super Admin entry's PR numbers, whole and positive, in order; none where they can't be read. */
function prsOf(value: unknown): number[] {
    return Array.isArray(value) ? value.filter((n): n is number => Number.isInteger(n) && n > 0) : []
}

/** The PR numbers under a Super Admin entry (§7.44): "#496, #518". Latin digits, as GitHub writes them. */
export function prsText(prs: readonly number[] | undefined): string | null {
    return prs && prs.length > 0 ? prs.map(n => `#${n}`).join(", ") : null
}

export function adminNewsOf(body: unknown): NewsEntry[] | null {
    const list = (body as { adminNews?: unknown } | null)?.adminNews
    if (!Array.isArray(list)) return null
    return list.flatMap(item => {
        const e = item as Record<string, unknown> | null
        return e && isDay(e.on) && typeof e.en === "string" && typeof e.ar === "string" && e.en && e.ar
            ? [{ on: e.on, en: e.en, ar: e.ar, superAdmin: true, prs: prsOf(e.prs) }]
            : []
    })
}

/**
 * What the dialog lists, newest first (§7.44): everyone's entries alone where
 * there are no Super Admin's, and otherwise both, or one of them, as `view`
 * picks. On the same day, everyone's come first.
 */
export function newsFor(everyone: readonly { on: string; en: string; ar: string }[], admin: NewsEntry[] | null, view: NewsView = "all"): NewsEntry[] {
    const forAll = everyone.map(e => ({ ...e, superAdmin: false }))
    if (!admin) return forAll
    const picked = view === "everyone" ? forAll : view === "superAdmin" ? admin : [...forAll, ...admin]
    return picked
        .map((e, i) => ({ e, i }))
        .sort((a, b) => (a.e.on === b.e.on ? a.i - b.i : a.e.on < b.e.on ? 1 : -1))
        .map(x => x.e)
}

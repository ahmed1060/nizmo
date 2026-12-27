/**
 * English and Arabic names (LATER_CHANGES_PLAN.md §3, step 1, PR 398; DESIGN.md
 * §5.3): an employee's first and last names, a client's name and its owner's,
 * and the company's name are each kept in both languages. The column there
 * before keeps the English, and an Arabic one is beside it (`firstNameAr`,
 * `nameAr`, …).
 *
 * A name written in Arabic before is in the English column still, copied
 * into its Arabic one (prisma/migrations/20270119000000_names_in_arabic). Its
 * Arabic letters say it has no English yet, so nothing was guessed or moved.
 */

import type { Locale } from "@/lib/translations"

/**
 * Arabic letters: the Arabic block, its supplement and extended letters,
 * and the presentation forms, short of the byte order mark (U+FEFF) at
 * their end, which isn't a letter. The migration reads the same ranges.
 */
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u0870-\u08FF\uFB50-\uFDFF\uFE70-\uFEFC]/
/** The same letters, for the database to read them (lib/names/missing.ts): Postgres reads its \u escapes as JavaScript does. */
export const ARABIC_LETTERS = ARABIC.source
const ENGLISH = /[A-Za-z]/

/** Whether any of a name's letters is Arabic. */
export function hasArabic(text: string | null | undefined): boolean {
    return !!text && ARABIC.test(text)
}

/** A name for an Arabic column: in Arabic letters, with no English ones. */
export function writtenInArabic(text: string): boolean {
    return hasArabic(text) && !ENGLISH.test(text)
}

/** One name in both languages: the English column, and the Arabic beside it. */
export type TwoLanguages = { en: string; ar?: string | null }

/**
 * A name in the page's language: the Arabic on an Arabic page and the
 * English on an English one, or the one it has while it has only one.
 */
export function nameIn(locale: Locale, name: TwoLanguages): string {
    const en = name.en.trim()
    const ar = name.ar?.trim() ?? ""
    return locale === "ar" ? ar || en : en || ar
}

/** A person's names, as the User table keeps them. */
export type PersonNames = { firstName: string; lastName: string; firstNameAr?: string | null; lastNameAr?: string | null }

/** A person's first and last names, each in the page's language. */
export function personName(person: PersonNames, locale: Locale): string {
    const first = nameIn(locale, { en: person.firstName, ar: person.firstNameAr })
    const last = nameIn(locale, { en: person.lastName, ar: person.lastNameAr })
    return [first, last].filter(Boolean).join(" ")
}

/** What a session is written from of its person's names: read at sign-in, on its minute's check, and once they change (step 8o). */
export const SESSION_NAMES = { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const

/** The names a session keeps: both languages, and the whole one in English, which is what's written down as who did something. */
export function sessionNames(person: PersonNames) {
    return {
        name: `${person.firstName} ${person.lastName}`.trim(),
        firstName: person.firstName, lastName: person.lastName,
        firstNameAr: person.firstNameAr ?? null, lastNameAr: person.lastNameAr ?? null,
    }
}

/** Whoever is signed in, in the page's language: the name a client's person or an older session has whole, where that's all it has. */
export function sessionPersonName(user: Partial<PersonNames> & { name?: string | null }, locale: Locale): string {
    const { firstName, lastName, firstNameAr, lastNameAr } = user
    return personName({ firstName: firstName ?? "", lastName: lastName ?? "", firstNameAr, lastNameAr }, locale) || user.name?.trim() || ""
}

/**
 * A person's name in Arabic, each part in Arabic or as it has it, where
 * either part has Arabic; none where neither has (PR 418). Kept beside a
 * name kept whole, as a client's `nameAr` is beside its `name`.
 */
export function nameInArabic(person: PersonNames): string | null {
    return person.firstNameAr?.trim() || person.lastNameAr?.trim() ? personName(person, "ar") : null
}

/**
 * Names kept whole in each language, in the page's order (PR 418): on an
 * Arabic page, those with an Arabic name first, in Arabic order, then the
 * rest as they came. An English page keeps the order they came in.
 */
export function namedInOrder<T extends { name: string; nameAr?: string | null }>(items: readonly T[], locale: Locale): T[] {
    if (locale !== "ar") return [...items]
    const inArabic = items.filter(item => item.nameAr?.trim())
    const rest = items.filter(item => !item.nameAr?.trim())
    return [...inArabic.sort((a, b) => a.nameAr!.trim().localeCompare(b.nameAr!.trim(), "ar")), ...rest]
}

/** Found by their name in either language, any case (LATER_CHANGES_PLAN.md §3.1, step 8a, PR 412). */
export function personMatches(person: PersonNames, search: string): boolean {
    const wanted = search.trim().toLocaleLowerCase()
    return [personName(person, "en"), personName(person, "ar")].some(name => name.toLocaleLowerCase().includes(wanted))
}

/** Their name in Arabic, or nothing while they have none. */
const arabicName = (person: PersonNames) => (person.firstNameAr?.trim() ? personName(person, "ar") : "")

/**
 * Two people in the page's order (PR 412), for a list ordered by something
 * else first: on an Arabic page, one with an Arabic name before one without,
 * and two with one alphabetically in Arabic. Otherwise 0: as they came.
 */
export function byNameIn(locale: Locale): (a: PersonNames, b: PersonNames) => number {
    return (a, b) => {
        if (locale !== "ar") return 0
        const [inArabicA, inArabicB] = [arabicName(a), arabicName(b)]
        if (inArabicA && inArabicB) return inArabicA.localeCompare(inArabicB, "ar")
        return inArabicA ? -1 : inArabicB ? 1 : 0
    }
}

/**
 * People in the page's order (PR 412), as the Clients page orders clients
 * (lib/client-list.ts): on an Arabic page, the ones with an Arabic name
 * first, alphabetically in Arabic, then the rest as they came, by their
 * English. An English page keeps the order they came in.
 */
export function peopleInOrder<P extends PersonNames>(people: readonly P[], locale: Locale): P[] {
    return [...people].sort(byNameIn(locale))
}

/**
 * The languages a record's names are missing, each once, English first: the
 * English where its column is empty or holds a name written in Arabic, and
 * the Arabic where its column is empty.
 */
export function missingLanguages(names: TwoLanguages[]): ("en" | "ar")[] {
    const missing = new Set<"en" | "ar">()
    for (const name of names) {
        if (!name.en.trim() || hasArabic(name.en)) missing.add("en")
        if (!name.ar?.trim()) missing.add("ar")
    }
    return (["en", "ar"] as const).filter(language => missing.has(language))
}

/**
 * The Arabic to keep beside a name being saved: the one given, or the name
 * itself where it's written in Arabic, as a form that asks for one name only
 * sends it, so a name in Arabic always has its Arabic. Undefined leaves the
 * Arabic as it is.
 *
 * `before` is the name as it was. A name sent back unchanged with the rest of
 * a form leaves an Arabic it has as it is, so one corrected since is never
 * written over (Codex review on PR 398); one with no Arabic yet gets it.
 */
export function arabicBeside(name: string | undefined, given: string | undefined, before?: TwoLanguages): string | undefined {
    if (given !== undefined) return given
    if (name === undefined || !hasArabic(name)) return undefined
    if (before && name === before.en && before.ar?.trim()) return undefined
    return name
}

/**
 * Whether a name's English, sent, still needs its Arabic: none sent with it
 * and none kept (LATER_CHANGES_PLAN.md §3.1, PR 403, 406, 408), as a form that
 * keeps both sends them. One written in Arabic is its own Arabic
 * (arabicBeside).
 */
export function arabicMissing(en: string | undefined, sent: string | undefined, kept: string | null | undefined): boolean {
    return !!en && !hasArabic(en) && !(sent ?? kept)?.trim()
}

/**
 * A name in both languages, to show both, as a name change's details do
 * (LATER_CHANGES_PLAN.md §3.1, step 4c, PR 404): the page's language first,
 * each once, and only the ones it has.
 */
export function bothLanguages(locale: Locale, name: TwoLanguages): string[] {
    const en = name.en.trim()
    const ar = name.ar?.trim() ?? ""
    const shown = locale === "ar" ? [ar, en] : [en, ar]
    return shown.filter((one, at) => one && shown.indexOf(one) === at)
}

/** A request to change one's own name, as ProfileUpdateRequest keeps it. */
export type AskedNames = { newFirstName: string; newLastName: string; newFirstNameAr?: string | null; newLastNameAr?: string | null }

/**
 * The names a name change saves once it's approved (LATER_CHANGES_PLAN.md
 * §3.1, step 4c, PR 404): each in both languages, as it was asked. One asked
 * before, with its English only, keeps an Arabic as PR 398 did
 * (arabicBeside): the name itself where it's written in Arabic, or the one
 * it had. `before` is the person's names as they are.
 */
export function approvedNames(asked: AskedNames, before?: PersonNames | null): { firstName: string; lastName: string; firstNameAr?: string; lastNameAr?: string } {
    const firstNameAr = asked.newFirstNameAr ?? arabicBeside(asked.newFirstName, undefined, before ? { en: before.firstName, ar: before.firstNameAr } : undefined)
    const lastNameAr = asked.newLastNameAr ?? arabicBeside(asked.newLastName, undefined, before ? { en: before.lastName, ar: before.lastNameAr } : undefined)
    return {
        firstName: asked.newFirstName,
        lastName: asked.newLastName,
        ...(firstNameAr !== undefined && { firstNameAr }),
        ...(lastNameAr !== undefined && { lastNameAr }),
    }
}

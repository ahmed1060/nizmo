import { nameIn, sessionPersonName, type PersonNames } from "@/lib/names"
import type { Locale } from "@/lib/translations"

/**
 * Who decided a task or an obligation, as it's said: their name. It's saved
 * with their role's code before it ("ADMIN Hana Saad"), which isn't a word
 * anyone reads, and with their Arabic name on a line of its own under it
 * where they have one (LATER_CHANGES_PLAN.md §3.1, step 8r). The one text
 * holds both, so nothing in the database changed for it.
 */

const oneLine = (name: string) => name.replace(/\s+/g, " ").trim()

/** What's saved as who decided it: whoever is signed in, whose session keeps their names in both languages. */
export function decidedBySaved(user: Partial<PersonNames> & { role?: string | null; name?: string | null }): string {
    const en = oneLine(user.name ?? "") || oneLine(sessionPersonName(user, "en"))
    const ar = user.firstNameAr?.trim() || user.lastNameAr?.trim() ? oneLine(sessionPersonName(user, "ar")) : ""
    return `${user.role ?? ""} ${en}${ar && ar !== en ? `\n${ar}` : ""}`.trim()
}

/** Their name in the page's language, or the one that was saved. */
export function decidedByName(saved: string, locale: Locale): string {
    const [en, ar] = saved.replace(/^(SUPER_ADMIN|ADMIN|TEAM_LEADER|EMPLOYEE) /, "").split("\n")
    return nameIn(locale, { en, ar })
}

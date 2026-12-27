import { decidedByName } from "@/lib/decided-by"
import { nameIn } from "@/lib/names"
import type { Locale } from "@/lib/translations"

/**
 * Who wrote a line of a task's log, a note, a check-in or an edit, in the
 * page's language (LATER_CHANGES_PLAN.md §3.1, step 8s). A line keeps the
 * name its writer had then and, but for old edits, their id: `arabic` is the
 * Arabic names those people have now (arabicNames). An edit's has their
 * role's code before it, which isn't said.
 */
export function logAuthor(log: { author?: string | null; authorId?: string | null }, arabic: Record<string, string>, locale: Locale): string {
    return nameIn(locale, { en: decidedByName(log.author ?? "", "en"), ar: log.authorId ? arabic[log.authorId] : null })
}

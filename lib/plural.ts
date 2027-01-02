import type { NoticeParam } from '@/lib/notice'
import type { TranslationKey } from '@/lib/translations'

/**
 * A count with its word, in the page's language (DESIGN.md §7): "1 day",
 * "3 days"; يوم واحد، يومان، ٣ أيام، ١١ يومًا. The forms are in the translation
 * files as `count_<word>_<form>`, one per plural form that Intl.PluralRules
 * gives (zero, one, two, few, many, other). English only ever picks one and
 * other; Arabic uses all six, and writes one and two without the digit.
 * `days_since` is days after a word that takes them in the oblique, such as
 * منذ يومين, or متأخرة يومين; `obligations_of`, obligations the same way,
 * as in تجديد التزامين.
 * A negative count (points can go below nothing) always shows its digits.
 */
export type CountWord = 'days' | 'days_since' | 'hours' | 'pts' | 'employees' | 'owners' | 'requests' | 'task_requests' | 'records' | 'files' | 'statements' | 'clients' | 'companies' | 'locations' | 'places' | 'names' | 'times' | 'charges' | 'punches' | 'receipts' | 'entries' | 'logged' | 'tasks' | 'obligations' | 'obligations_of' | 'held' | 'permissions' | 'months' | 'months_salary' | 'installments' | 'minutes' | 'notices' | 'terminals' | 'claims' | 'rows' | 'emailed' | 'unemailed' | 'used_for' | 'one_language' | 'points' | 'people' | 'expenses' | 'payslips' | 'debts' | 'settlements' | 'task_costs' | 'items' | 'overdue' | 'completed' | 'run_kept' | 'run_updated' | 'run_unfinished' | 'new_letters' | 'new_alerts' | 'new_bell' | 'tax_notices'

/** `places`: the most decimal places shown, two unless the count is kept finer, as a deduction's days are (PR 149). */
export function countOf(t: (key: TranslationKey) => string, locale: string, n: number, word: CountWord, places = 2): string {
    const lang = locale === 'ar' ? 'ar' : 'en'
    // The form for the number as it's shown: rounded to other places, 1.0004 picked "1 day" (review on PR 149).
    const form = new Intl.PluralRules(lang, { maximumFractionDigits: places }).select(n)
    const digits = n.toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB', { maximumFractionDigits: places })
    let words = t(`count_${word}_${form}` as TranslationKey)
    // The forms that write the number out ("1 pt", نقطتان) are for 1 and 2.
    // Intl.PluralRules gives -1 and -2 the same forms, so a negative count
    // would lose its sign; it takes the form with the digits instead.
    if (n < 0 && !words.includes('{n}')) words = t(`count_${word}_other` as TranslationKey)
    return words.replace('{n}', digits)
}

/**
 * A count inside a notification, written once and read in either language
 * (lib/notice.ts). Arabic's forms are the finer: where it says one, English
 * does too, and English writes the rest of its forms alike.
 */
export const countParam = (n: number, word: CountWord): NoticeParam =>
    ({ key: `count_${word}_${new Intl.PluralRules('ar').select(n)}` as TranslationKey, params: { n } })

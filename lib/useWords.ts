import { useCallback } from "react"
import type { Locale, TranslationDict, TranslationKey } from "./translations"

/**
 * `t`: a word in the page's language, or in the page's first language until
 * that one's words are loaded.
 *
 * It's the same function for as long as the words are the same, and another
 * once they change. So `t` belongs in a memo's or an effect's dependencies,
 * and the locale can't stand in for it: the locale changes first, and its
 * words arrive after (lib/useModules.ts kept the first language's names).
 */
export function useWords(dicts: Partial<Record<Locale, TranslationDict>>, locale: Locale, initialLocale: Locale): (key: TranslationKey) => string {
    const words = dicts[locale] || dicts[initialLocale]
    const english = dicts.en
    // Falling back to the raw key here used to make every `t(key) ||
    // 'fallback'` call site in the app dead code — that `||` can never
    // fire, since a missing key returned the (truthy) key string
    // itself instead of something falsy. '' lets real fallbacks work,
    // present and future, instead of leaking a raw snake_case key to
    // the user.
    return useCallback((key: TranslationKey) => words?.[key] || english?.[key] || "", [words, english])
}

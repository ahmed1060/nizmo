import { createElement, useState } from "react"
import { renderToString } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Locale, TranslationDict } from "./translations"
import { ar } from "./translations/ar"
import { en } from "./translations/en"
import type { ResolvedModules } from "./modules"
import { useModules } from "./useModules"
import { useWords } from "./useWords"

// The provider's own parts, on what a test gives them: real words, a real memo.
const language = vi.hoisted(() => ({ now: null as unknown }))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => language.now }))
vi.mock("@/context/CompanyBrandingContext", () => ({ useCompanyBranding: () => null }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }))

type Dicts = Partial<Record<Locale, TranslationDict>>
type Seen = { modules: ResolvedModules; t: ReturnType<typeof useWords> }

/** What a screen is given at each render, one for each step of what's loaded. */
function rendered(locale: Locale, initial: Locale, steps: Dicts[]): Seen[] {
    const seen: Seen[] = []
    function Screen() {
        const [step, setStep] = useState(0)
        const t = useWords(steps[step], locale, initial)
        language.now = { t, locale }
        seen.push({ modules: useModules(), t })
        if (step < steps.length - 1) setStep(step + 1)
        return null
    }
    renderToString(createElement(Screen))
    return seen
}

const named = ({ modules }: Seen) => modules.label("tasks")

beforeEach(() => { language.now = null })

describe("the menu's names on the first page after signing in", () => {
    it("turn Arabic once the Arabic words are here, from an English browser", () => {
        const [before, after] = rendered("ar", "en", [{ en }, { en, ar }])
        expect(named(before)).toBe(en.tasks)
        expect(named(after)).toBe(ar.tasks)
    })

    it("turn English once the English words are here, from an Arabic browser", () => {
        const [before, after] = rendered("en", "ar", [{ ar }, { en, ar }])
        expect(named(before)).toBe(ar.tasks)
        expect(named(after)).toBe(en.tasks)
    })
})

describe("what stays the same between renders", () => {
    it("the names and the words are the same objects while nothing new is loaded", () => {
        // Screens put both in an effect's dependencies: a new one each render would run it each time.
        const seen = rendered("ar", "ar", [{ en, ar }, { en, ar }, { en, ar }])
        expect(new Set(seen.map(s => s.modules)).size).toBe(1)
        expect(new Set(seen.map(s => s.t)).size).toBe(1)
    })
})

describe("a word", () => {
    const word = (locale: Locale, dicts: Dicts) => rendered(locale, "ar", [dicts])[0].t

    it("missing from the page's language is English, and nothing where English hasn't it either", () => {
        const some = { ...ar, tasks: "" }
        expect(word("ar", { ar: some, en })("tasks")).toBe(en.tasks)
        expect(word("ar", { ar: some })("tasks")).toBe("")
    })
})

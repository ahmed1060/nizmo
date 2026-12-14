import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { en } from "./translations/en"
import type { RatingPage, ShownRating } from "./rating"

/**
 * The rating at the top of a task's or an obligation's page
 * (LATER_CHANGES_PLAN.md §7.6; DESIGN.md §5.5, Rating finished work): the
 * card for whoever may rate it while it's awaiting its rating, or Rate
 * later's note; and the ratings once it's rated.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => (en as Record<string, string>)[key] ?? key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))

const people = [
    { id: "e1", firstName: "Mona", lastName: "Adel", firstNameAr: null, lastNameAr: null },
    { id: "e2", firstName: "Karim", lastName: "Fouad", firstNameAr: null, lastNameAr: null },
]
const shown = (fields: Partial<ShownRating> = {}): ShownRating => ({
    userId: "e1", points: 8, tags: ["ON_TIME"], note: "Clear and early.", createdAt: "2026-11-25T10:00:00.000Z",
    ratedBy: { firstName: "Hala", lastName: "Mostafa", firstNameAr: null, lastNameAr: null }, ...fields,
})

// Rate later is offered with the card unless a test says otherwise.
async function render(given: (Omit<RatingPage, "mayDefer"> & { mayDefer?: boolean }) | null, kind: "TASK" | "OBLIGATION" = "TASK") {
    const { default: WorkRating } = await import("@/components/rating/WorkRating")
    const page: RatingPage | null = given && { mayDefer: given.mayRate, ...given }
    // Apostrophes and quotes as they're read, not as the markup escapes them.
    return renderToStaticMarkup(h(WorkRating, { kind, workId: "w1", people, page })).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
}
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

describe("the rating card", () => {
    it("is for whoever may rate it: each person by name, a scale of ten, not rated yet", async () => {
        const html = await render({ mayRate: true, later: false, ratings: [] })
        expect(html).toContain(en.rating_card_title)
        expect(html).toContain(en.rating_card_intro_task)
        for (const name of ["Mona Adel", "Karim Fouad"]) expect(html).toContain(name)
        // Ten radio buttons each, one group a person.
        expect(html.match(/type="radio"/g)).toHaveLength(20)
        expect(html.match(/name="rating-e1"/g)).toHaveLength(10)
        expect(html).toContain(en.rating_not_rated_yet)
        // No tags before points are picked.
        expect(html).not.toContain(en.rating_went_well)
        expect(html).not.toContain(en.rating_could_be_better)
    })

    it("says the obligation's own words for one", async () => {
        expect(await render({ mayRate: true, later: false, ratings: [] }, "OBLIGATION")).toContain(en.rating_card_intro_obligation)
    })

    it("waits to be sent until everyone is rated, and offers Rate later", async () => {
        const html = text(await render({ mayRate: true, later: false, ratings: [] }))
        expect(html).toContain(en.rating_progress.replace("{n}", "0").replace("{total}", "2"))
        expect(await render({ mayRate: true, later: false, ratings: [] })).toMatch(/aria-disabled="true"[^>]*>[^<]*(<[^>]+>)*\s*Send ratings/)
        expect(html).toContain(en.rating_later)
    })

    it("doesn't offer Rate later to someone it isn't for, the Super Admin (review on PR 457)", async () => {
        const html = text(await render({ mayRate: true, mayDefer: false, later: false, ratings: [] }))
        expect(html).toContain(en.rating_card_title)
        expect(html).toContain("Send ratings")
        expect(html).not.toContain(en.rating_later)
    })

    it("takes in someone added to the work while the card is open, not yet rated (review on PR 457)", async () => {
        const { draftsFor, ratingsReady } = await import("./rating")
        // Drafts made for the people it opened with; the page drawn again brings Karim too.
        const drafts = draftsFor(people, { e1: { points: 8, tags: ["ON_TIME"], note: "" } })
        expect(drafts).toEqual([{ points: 8, tags: ["ON_TIME"], note: "" }, { points: null, tags: [], note: "" }])
        expect(ratingsReady(drafts)).toBe(false)
        // The card reads each person's draft through it, never by their id alone.
        const source = readFileSync("components/rating/WorkRating.tsx", "utf8")
        expect(source).toContain("const current = draftsFor(people, drafts)")
        expect(source).not.toMatch(/drafts\[p\.id\]/)
    })

    it("folds into Rate later's note, with Rate now, once it's chosen", async () => {
        const html = await render({ mayRate: true, later: true, ratings: [] })
        expect(html).toContain(en.rating_later_note_task)
        expect(html).toContain(en.rating_rate_now)
        expect(html).not.toContain(en.rating_card_title)
    })

    it("isn't there for someone who may not rate it, nor once it's rated", async () => {
        expect(await render({ mayRate: false, later: false, ratings: [] })).toBe("")
        expect(await render(null)).toBe("")
        expect(await render({ mayRate: false, later: false, ratings: [shown()] })).not.toContain(en.rating_card_title)
    })
})

describe("one person on the card", () => {
    async function person(points: number | null, tags: string[] = [], note = "", excluded = false) {
        const { PersonRating } = await import("@/components/rating/WorkRating")
        const html = renderToStaticMarkup(h(PersonRating, { person: people[0], draft: { points, tags, note, ...(excluded && { excluded }) }, disabled: false, onPoints: () => {}, onTags: () => {}, onNote: () => {}, onExclude: () => {} }))
        return html.replace(/&#x27;/g, "'")
    }

    it("fills the scale up to the points, with the points large and their word", async () => {
        const html = await person(8)
        expect(html.match(/data-filled=""/g)).toHaveLength(8)
        expect(html).toMatch(/value="8"[^>]*checked=""|checked=""[^>]*value="8"/)
        expect(html).toContain('<span class="ui-rating-points">8</span>')
        expect(html).toContain(en.rating_word_very_good)
        expect(html).not.toContain(en.rating_not_rated_yet)
    })

    it("offers what went well for 7 or more, what could be better below it, and says which are picked", async () => {
        const good = await person(8, ["ON_TIME"])
        expect(good).toContain(en.rating_went_well)
        expect(good).toMatch(new RegExp(`aria-pressed="true"[^>]*>${en.rating_tag_ON_TIME}`))
        expect(good).toMatch(new RegExp(`aria-pressed="false"[^>]*>${en.rating_tag_ACCURATE}`))
        expect(good).not.toContain(en.rating_tag_LATE)
        const better = await person(5)
        expect(better).toContain(en.rating_could_be_better)
        expect(better).toContain(en.rating_tag_LATE)
        expect(better).not.toContain(en.rating_tag_ON_TIME)
    })

    it("needs the note for 4 points or fewer, and says so", async () => {
        const low = await person(4)
        expect(low).toContain(en.rating_note_needed)
        expect(low).toMatch(/<textarea[^>]*required=""/)
        const fine = await person(5)
        expect(fine).toContain(en.rating_note_optional)
        expect(fine).not.toMatch(/<textarea[^>]*required=""/)
        expect(await person(null)).toContain(en.rating_note_optional)
    })

    it("offers Exclude rating under each person, not pressed, with what it's for (§7.57)", async () => {
        const html = await person(null)
        expect(html).toMatch(new RegExp(`aria-pressed="false"[^>]*>(<[^>]+>)*${en.rating_exclude}<`))
        expect(html).toContain(en.rating_exclude_hint.split("{name}")[0])
        expect(html).not.toContain(en.rating_excluded_badge)
    })

    it("excluded: 0 of 0 with its badge, the scale locked, no tags or note, and Undo exclusion pressed (§7.57)", async () => {
        // Points picked before excluding don't show.
        const html = await person(8, ["ON_TIME"], "Good", true)
        expect(html).toContain('<span class="ui-rating-points">0</span>')
        expect(html).toContain(en.rating_excluded_of)
        expect(html).toContain(en.rating_excluded_badge)
        expect(html).toMatch(/<fieldset class="ui-rating-scale" disabled="" data-excluded="">/)
        expect(html).not.toContain("data-filled")
        expect(html).not.toContain(en.rating_went_well)
        expect(html).not.toContain("<textarea")
        expect(html).toMatch(new RegExp(`aria-pressed="true"[^>]*>(<[^>]+>)*${en.rating_exclude_undo}<`))
        expect(html).toContain(en.rating_excluded_hint.split("{name}")[0])
        // No reason is asked for (the owner, 14 December).
        expect(html).not.toMatch(/reason/i)
    })
})

describe("excluding on the card (§7.57)", () => {
    it("counts as done, so the card can be sent; undoing starts the person afresh", async () => {
        const { draftDone, ratingsReady, toggleExcluded } = await import("./rating")
        const excluded = toggleExcluded({ points: 3, tags: ["LATE"], note: "" })
        expect(excluded).toEqual({ points: null, tags: [], note: "", excluded: true })
        expect(draftDone(excluded)).toBe(true)
        // A 3 would need a note; excluded needs none.
        expect(ratingsReady([excluded, { points: 9, tags: [], note: "" }])).toBe(true)
        const undone = toggleExcluded(excluded)
        expect(undone).toEqual({ points: null, tags: [], note: "" })
        expect(draftDone(undone)).toBe(false)
        expect(ratingsReady([undone])).toBe(false)
    })
})

describe("the ratings, once given", () => {
    it("show each person's points, word, pill, tags and note, and who rated when", async () => {
        const html = text(await render({ mayRate: false, later: false, ratings: [shown()] }))
        expect(html).toContain(en.ratings_title)
        expect(html).toContain("Mona Adel")
        expect(html).toContain(en.rating_word_very_good)
        expect(html).toContain("+8 points")
        expect(html).toContain(en.rating_tag_ON_TIME)
        expect(html).toContain("Clear and early.")
        expect(html).toContain("Rated by Hala Mostafa")
    })

    it("say only when, for the Super Admin's, or someone deleted since", async () => {
        const html = text(await render({ mayRate: false, later: false, ratings: [shown({ ratedBy: null })] }))
        expect(html).toContain(en.rating_rated_on.split("{date}")[0].trim())
        expect(html).not.toContain("Rated by")
    })

    it("show an excluded one as 0 of 0 with its badge, that it doesn't count, and who excluded it when (§7.57)", async () => {
        const html = text(await render({ mayRate: false, later: false, ratings: [shown({ userId: "e2", points: 0, tags: [], note: null, excluded: true })] }))
        expect(html).toContain("Karim Fouad")
        expect(html).toContain(`0 ${en.rating_excluded_of}`)
        expect(html).toContain(en.rating_excluded_badge)
        expect(html).toMatch(/Doesn't count in Karim 's performance\./)
        expect(html).toContain("Excluded by Hala Mostafa")
        expect(html).not.toContain("+0")
        expect(html).not.toContain(en.rating_word_poor)
        const raw = await render({ mayRate: false, later: false, ratings: [shown({ userId: "e2", points: 0, tags: [], note: null, excluded: true, ratedBy: null })] })
        expect(raw).toContain("ui-rating-segments-excluded")
        expect(text(raw)).toContain(en.rating_excluded_on.split("{date}")[0].trim())
    })

    it("show no tags or note the company keeps from them", async () => {
        const html = await render({ mayRate: false, later: false, ratings: [shown({ tags: [], note: null })] })
        expect(html).not.toContain(en.rating_tag_ON_TIME)
        // No empty list of tags, nor an empty note.
        expect(html).not.toContain("ui-rating-tag-list")
        expect(html).not.toContain("ui-prose")
    })
})

describe("the card's wiring", () => {
    const source = readFileSync("components/rating/WorkRating.tsx", "utf8")
    it("sends everyone's at once, to the work's own rating", () => {
        expect(source).toContain("fetch(`${BASE[kind]}/${workId}/rating`")
        expect(source).toContain("ratings: people.map((p, i) => current[i].excluded")
        // Excluded is sent as that alone (§7.57); the server keeps it as 0 of 0.
        expect(source).toContain("? { userId: p.id, excluded: true }")
        expect(source).toContain(": { userId: p.id, points: current[i].points, tags: current[i].tags, note: current[i].note }")
        expect(source).toContain("fetch(`${BASE[kind]}/${workId}/rating/later`")
    })

    it("asks in place before sending, and only once it's ready", () => {
        expect(source).toContain("onClick={() => { if (ready) setConfirming(true) }}")
        expect(source).toContain("const ready = ratingsReady(current)")
        expect(source).toContain("set(p.id, pickPoints(draftOf(p.id), points))")
        // Go back gives the focus back to Send ratings.
        expect(source).toContain("onClick={() => { setConfirming(false); setBackFromAsking(true) }}")
        expect(source).toContain("autoFocus={backFromAsking}")
    })

    it("folds again on Rate later after Rate now: what Rate now opened is let go once it's saved (review on PR 457)", () => {
        expect(source).toContain("<RatingCard kind={kind} workId={workId} people={people} handedIn={handedIn} completed={page.unrated} onLater={page.mayDefer ? () => setRateNow(false) : undefined} />")
        expect(source).toMatch(/if \(!res\.ok\) \{ await refused\(res\); return \}\s*onLater\?\.\(\)\s*router\.refresh\(\)/)
    })

    it("draws the page again once sent, or refused as changed", () => {
        expect(source).toContain("if (reload) router.refresh()")
        expect(source.match(/router\.refresh\(\)/g)?.length).toBeGreaterThanOrEqual(3)
    })
})

import { describe, it, expect } from "vitest"
import { checkRatings, noteNeeded, ratingWord, tagsFor, GOOD_TAGS, BETTER_TAGS, ratingShown, statusAfterPaid, statusAfterApproval, monthOfRatings, mayRate, isApproved, holdsTypedPoints, pickPoints, ratingsReady, ratingRefused, NOTE_MAX } from "./rating"
import { withGrants } from "./permissions/test-actors"
import { encodeGrants } from "./permissions/grants"

/**
 * Rating finished work (LATER_CHANGES_PLAN.md §7.6; DESIGN.md §5.5): each
 * person on it is given 1 to 10 points for their part, with tags that go with
 * the points and a note needed for 4 or fewer.
 */

describe("the scale", () => {
    it("names each pair of points", () => {
        expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(ratingWord)).toEqual([
            "rating_word_poor", "rating_word_poor",
            "rating_word_fair", "rating_word_fair",
            "rating_word_good", "rating_word_good",
            "rating_word_very_good", "rating_word_very_good",
            "rating_word_excellent", "rating_word_excellent",
        ])
    })

    it("offers what went well for 7 or more, and what could be better below it", () => {
        expect(GOOD_TAGS).toEqual(["ON_TIME", "ACCURATE", "CLEAR_NOTES", "GOOD_WITH_CLIENT"])
        expect(BETTER_TAGS).toEqual(["LATE", "NEEDED_FIXES", "MISSING_NOTES", "UNCLEAR_TO_CLIENT"])
        expect(tagsFor(7)).toBe(GOOD_TAGS)
        expect(tagsFor(10)).toBe(GOOD_TAGS)
        expect(tagsFor(6)).toBe(BETTER_TAGS)
        expect(tagsFor(1)).toBe(BETTER_TAGS)
    })

    it("needs a note for 4 points or fewer", () => {
        expect(noteNeeded(4)).toBe(true)
        expect(noteNeeded(1)).toBe(true)
        expect(noteNeeded(5)).toBe(false)
    })
})

describe("checking the ratings sent", () => {
    const on = ["u1", "u2"]
    const good = { userId: "u1", points: 8, tags: ["ON_TIME", "ACCURATE"], note: "  Clean work.  " }
    const low = { userId: "u2", points: 3, tags: ["LATE"], note: "Send the draft a day earlier." }

    it("takes one for each person on it, the note trimmed", () => {
        expect(checkRatings(on, [good, low])).toEqual({ ok: true, ratings: [
            { userId: "u1", points: 8, tags: ["ON_TIME", "ACCURATE"], note: "Clean work." },
            { userId: "u2", points: 3, tags: ["LATE"], note: "Send the draft a day earlier." },
        ] })
        // No note written is none.
        expect(checkRatings(["u1"], [{ userId: "u1", points: 9, tags: [], note: "  " }])).toEqual({ ok: true, ratings: [{ userId: "u1", points: 9, tags: [], note: null }] })
    })

    it("keeps someone excluded from rating as 0 of 0, with no tags and no note, whatever else was sent (§7.57)", () => {
        expect(checkRatings(on, [good, { userId: "u2", excluded: true, points: 4, tags: ["LATE"], note: "x" }])).toEqual({ ok: true, ratings: [
            { userId: "u1", points: 8, tags: ["ON_TIME", "ACCURATE"], note: "Clean work." },
            { userId: "u2", points: 0, tags: [], note: null, excluded: true },
        ] })
        // Excluded or not, everyone on it still needs one.
        expect(checkRatings(on, [{ userId: "u2", excluded: true }])).toEqual({ ok: false, code: "RATINGS_NOT_EVERYONE" })
    })

    it("refuses one missing, one twice, or someone not on it", () => {
        expect(checkRatings(on, [good])).toEqual({ ok: false, code: "RATINGS_NOT_EVERYONE" })
        expect(checkRatings(on, [good, good, low])).toEqual({ ok: false, code: "RATINGS_NOT_EVERYONE" })
        expect(checkRatings(on, [good, { ...low, userId: "u9" }])).toEqual({ ok: false, code: "RATINGS_NOT_EVERYONE" })
        expect(checkRatings(on, "nope")).toEqual({ ok: false, code: "RATINGS_NOT_EVERYONE" })
    })

    it("refuses points that aren't a whole number from 1 to 10", () => {
        for (const points of [0, 11, 7.5, "8", null]) {
            expect(checkRatings(["u1"], [{ ...good, points }])).toEqual({ ok: false, code: "RATING_POINTS_INVALID" })
        }
    })

    it("refuses tags that don't go with the points, or any twice", () => {
        expect(checkRatings(["u1"], [{ ...good, tags: ["LATE"] }])).toEqual({ ok: false, code: "RATING_TAGS_INVALID" })
        expect(checkRatings(["u2"], [{ ...low, tags: ["ON_TIME"] }])).toEqual({ ok: false, code: "RATING_TAGS_INVALID" })
        expect(checkRatings(["u1"], [{ ...good, tags: ["ON_TIME", "ON_TIME"] }])).toEqual({ ok: false, code: "RATING_TAGS_INVALID" })
        expect(checkRatings(["u1"], [{ ...good, tags: "ON_TIME" }])).toEqual({ ok: false, code: "RATING_TAGS_INVALID" })
    })

    it("refuses 4 points or fewer without a note, and a note too long", () => {
        expect(checkRatings(["u2"], [{ ...low, note: "   " }])).toEqual({ ok: false, code: "RATING_NOTE_NEEDED" })
        expect(checkRatings(["u2"], [{ ...low, note: undefined }])).toEqual({ ok: false, code: "RATING_NOTE_NEEDED" })
        expect(checkRatings(["u1"], [{ ...good, note: "x".repeat(1001) }])).toEqual({ ok: false, code: "RATING_NOTE_TOO_LONG" })
        expect(checkRatings(["u1"], [{ ...good, note: "x".repeat(1000) }]).ok).toBe(true)
    })
})

describe("the card, before it's sent", () => {
    const draft = (points: number | null, tags: string[] = [], note = "") => ({ points, tags, note })

    it("keeps the tags picked while the points stay on the same side of 7, and drops them across it", () => {
        expect(pickPoints(draft(8, ["ON_TIME"]), 9)).toEqual(draft(9, ["ON_TIME"]))
        expect(pickPoints(draft(7, ["ON_TIME"]), 6)).toEqual(draft(6, []))
        expect(pickPoints(draft(3, ["LATE"]), 5)).toEqual(draft(5, ["LATE"]))
        expect(pickPoints(draft(6, ["LATE"]), 7)).toEqual(draft(7, []))
        // The note stays whatever the points.
        expect(pickPoints(draft(9, [], "Kept"), 2).note).toBe("Kept")
        // The first points picked start with none.
        expect(pickPoints(draft(null), 8)).toEqual(draft(8, []))
    })

    it("may be sent once everyone has points and each note needed is written", () => {
        expect(ratingsReady([draft(8), draft(5)])).toBe(true)
        expect(ratingsReady([draft(8), draft(null)])).toBe(false)
        expect(ratingsReady([draft(4)])).toBe(false)
        expect(ratingsReady([draft(4, [], "   ")])).toBe(false)
        expect(ratingsReady([draft(4, [], "Send it a day earlier.")])).toBe(true)
        expect(ratingsReady([draft(9, [], "x".repeat(NOTE_MAX + 1))])).toBe(false)
        expect(ratingsReady([])).toBe(false)
    })

    it("says a change in the page's language and draws the page again, and anything else as the server says it", () => {
        expect(ratingRefused(409, JSON.stringify({ code: "RATING_NOT_AWAITING" }))).toEqual({ key: "rating_changed", reload: true })
        expect(ratingRefused(400, JSON.stringify({ code: "RATING_NOTE_NEEDED" }))).toEqual({ key: "rating_note_needed", reload: false })
        expect(ratingRefused(403, JSON.stringify({ code: "RATING_NOT_ALLOWED" }))).toEqual({ key: null, reload: false })
        expect(ratingRefused(500, "not json")).toEqual({ key: null, reload: false })
    })
})

describe("the steps", () => {
    it("takes a task approved with no cost to Awaiting rating, and one with a cost to Approved", () => {
        expect(statusAfterApproval(true)).toBe("AWAITING_RATING")
        expect(statusAfterApproval(false)).toBe("APPROVED")
    })

    it("takes a task paid to Awaiting rating if it's rated work, and to Completed if it was approved before or is rated already", () => {
        expect(statusAfterPaid(true, false)).toBe("AWAITING_RATING")
        expect(statusAfterPaid(false, false)).toBe("COMPLETED")
        expect(statusAfterPaid(true, true)).toBe("COMPLETED")
    })

    it("counts Awaiting rating as approved", () => {
        expect(["APPROVED", "AWAITING_RATING", "COMPLETED"].every(isApproved)).toBe(true)
        expect(["PENDING_CONFIRMATION", "REJECTED", "IN_PROGRESS"].some(isApproved)).toBe(false)
    })

    it("holds typed points only for work approved before ratings came in", () => {
        expect(holdsTypedPoints("APPROVED", false)).toBe(true)
        expect(holdsTypedPoints("COMPLETED", false)).toBe(true)
        expect(holdsTypedPoints("COMPLETED", true)).toBe(false)
        expect(holdsTypedPoints("AWAITING_RATING", true)).toBe(false)
        expect(holdsTypedPoints("REJECTED", false)).toBe(false)
    })
})

describe("what someone sees of a rating", () => {
    const rating = { userId: "u1", points: 8, tags: ["ON_TIME"], note: "Clean work." }

    it("shows everyone's to whoever may rate it, in full", () => {
        expect(ratingShown(rating, { viewerId: "a1", mayRate: true, detailsShown: false })).toEqual(rating)
    })

    it("shows the person their own, the tags and the note as the company has it", () => {
        expect(ratingShown(rating, { viewerId: "u1", mayRate: false, detailsShown: true })).toEqual(rating)
        expect(ratingShown(rating, { viewerId: "u1", mayRate: false, detailsShown: false })).toEqual({ userId: "u1", points: 8, tags: [], note: null })
    })

    it("shows nobody else anyone's", () => {
        expect(ratingShown(rating, { viewerId: "u2", mayRate: false, detailsShown: true })).toBeNull()
    })
})

describe("a month of someone's ratings", () => {
    it("adds up the month's points, the most recent first", () => {
        const at = (d: string) => new Date(`2026-${d}T10:00:00Z`)
        const month = monthOfRatings([
            { points: 8, createdAt: at("11-25"), title: "Q3 VAT return" },
            { points: 10, createdAt: at("11-03"), title: "Payroll" },
            { points: 6, createdAt: at("10-30"), title: "Last month's" },
            { points: 7, createdAt: at("11-12"), title: "New branch" },
        ], 2026, 11, "Africa/Cairo")
        expect(month.points).toBe(25)
        expect(month.count).toBe(3)
        expect(month.recent.map(r => r.title)).toEqual(["Q3 VAT return", "New branch", "Payroll"])
    })

    it("takes a rating by the company's day, not the server's", () => {
        // 30 November 23:30 in Cairo is 21:30 UTC: still November there.
        const late = monthOfRatings([{ points: 5, createdAt: new Date("2026-11-30T21:30:00Z"), title: "Late" }], 2026, 11, "Africa/Cairo")
        expect(late.count).toBe(1)
        // 1 December 00:30 in Cairo is 30 November 22:30 UTC: December there.
        const early = monthOfRatings([{ points: 5, createdAt: new Date("2026-11-30T22:30:00Z"), title: "Early" }], 2026, 11, "Africa/Cairo")
        expect(early.count).toBe(0)
    })
})

describe("who may rate", () => {
    const work = { companyId: "c1", assignees: [{ id: "e1", teamLeaderId: "tl" }, { id: "e2", teamLeaderId: "tl" }] }
    const admin = withGrants({ id: "a", role: "ADMIN", companyId: "c1" })
    const leader = withGrants({ id: "tl", role: "TEAM_LEADER", companyId: "c1" })

    it("lets whoever holds Rate tasks for the company rate its work", () => {
        expect(mayRate(admin, "tasks.rate", work)).toBe(true)
        expect(mayRate(admin, "obligations.rate", work)).toBe(true)
        expect(mayRate({ id: "sa", role: "SUPER_ADMIN", companyId: null }, "tasks.rate", work)).toBe(true)
        expect(mayRate(admin, "tasks.rate", { ...work, companyId: "c2" })).toBe(false)
    })

    it("lets whoever holds it for the team rate work everyone on is in their team", () => {
        expect(mayRate(leader, "tasks.rate", work)).toBe(true)
        expect(mayRate(leader, "tasks.rate", { ...work, assignees: [...work.assignees, { id: "e3", teamLeaderId: null }] })).toBe(false)
    })

    it("lets nobody rate work they're on, nor without the permission", () => {
        expect(mayRate(admin, "tasks.rate", { ...work, assignees: [...work.assignees, { id: "a", teamLeaderId: null }] })).toBe(false)
        expect(mayRate({ id: "x", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants({ "tasks.view": "COMPANY" }) }, "tasks.rate", work)).toBe(false)
        // Nobody on it, nobody to rate.
        expect(mayRate(admin, "tasks.rate", { ...work, assignees: [] })).toBe(false)
    })
})

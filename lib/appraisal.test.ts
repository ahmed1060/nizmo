import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { appraisalOrder, appraisalScore } from "@/lib/appraisal"
import { countOf } from "@/lib/plural"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"

/**
 * Employee appraisal's score and words (LATER_CHANGES_PLAN.md §7.38), with
 * the fixes from reviewing PR 494: the period picked with radio buttons, and
 * points counted in the right form in both languages.
 */
const tr = (dict: Record<string, string>) => (key: string) => dict[key] ?? key

describe("employee appraisal", () => {
    it("scores the points given over ten for each rated piece of work, as a whole percent", () => {
        expect(appraisalScore(70, 9)).toEqual({ points: 70, count: 9, percent: 78 })
        expect(appraisalScore(0, 0).percent).toBeNull()
        // 90% first, then the two at 80%, whoever has more rated first.
        expect([appraisalScore(16, 2), appraisalScore(40, 5), appraisalScore(9, 1)].sort(appraisalOrder).map(s => s.count)).toEqual([1, 5, 2])
    })

    it("picks the card's period with radio buttons, not a dropdown, as a choice between two (review on PR 494)", () => {
        const card = readFileSync("components/appraisal/AppraisalCard.tsx", "utf8")
        expect(card).toMatch(/<Choice\b/)
        expect(card).not.toMatch(/<Select\b/)
    })

    it("counts points in the right form in English and Arabic (review on PR 494)", () => {
        const t = tr(en as Record<string, string>) as Parameters<typeof countOf>[0]
        const tAr = tr(ar as Record<string, string>) as Parameters<typeof countOf>[0]
        expect(en.appraisal_points_count.replace("{points}", countOf(t, "en", 1, "points")).replace("{count}", "1")).toBe("1 point from 1 rated")
        expect(en.appraisal_score_detail).not.toMatch(/\{points\} points/)
        expect(ar.appraisal_points_count.replace("{points}", countOf(tAr, "ar", 3, "points"))).toContain("٣ نقاط")
        expect(ar.appraisal_score_detail).not.toMatch(/\{points\} نقطة/)
        // Each piece of work's own points, counted too.
        for (const file of ["components/appraisal/AppraisalCard.tsx", "app/(dashboard)/dashboard/page.tsx"]) {
            expect(readFileSync(file, "utf8")).not.toMatch(/replace\('\{points\}', num\(/)
        }
    })

    it("quotes the work's title in the notice that it was completed without a rating, as other task notices do (review on PR 495)", () => {
        expect(en.notice_task_completed_unrated).toContain('"{title}"')
        expect(en.notice_obligation_completed_unrated).toContain('"{title}"')
    })
})

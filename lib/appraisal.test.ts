import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { appraisalOrder, appraisalScore, byPlace, latestWork } from "@/lib/appraisal"
import { countOf } from "@/lib/plural"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"

/**
 * Employee appraisal's score and words (LATER_CHANGES_PLAN.md §7.38), with
 * points counted in the right form in both languages, as PR 494's review
 * found. Its period is lib/appraisal-period.test.ts's.
 */
const tr = (dict: Record<string, string>) => (key: string) => dict[key] ?? key

describe("employee appraisal", () => {
    it("scores the points given over ten for each rated piece of work, as a whole percent", () => {
        expect(appraisalScore(70, 9)).toEqual({ points: 70, count: 9, percent: 78 })
        expect(appraisalScore(0, 0).percent).toBeNull()
        // 90% first, then the two at 80%, whoever has more rated first.
        expect([appraisalScore(16, 2), appraisalScore(40, 5), appraisalScore(9, 1)].sort(appraisalOrder).map(s => s.count)).toEqual([1, 5, 2])
    })

    it("lists those with a place by it, then the rest best first, however few they were rated for (§7.72)", () => {
        const score = (id: string, points: number, count: number) => ({ id, ...appraisalScore(points, count) })
        const scores = [score("once", 10, 1), score("good", 27, 3), score("twice", 18, 2), score("best", 38, 4)]
        expect(byPlace(scores, new Map([["best", 1], ["good", 2]])).map(s => s.id)).toEqual(["best", "good", "once", "twice"])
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

    describe("as the approved mockup draws it (§7.38, the mockup review of 11 December)", () => {
        const CARD = readFileSync("components/appraisal/AppraisalCard.tsx", "utf8")
        const HOME = readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8")

        it("shows the overall score large, then tasks and obligations, each on its own tile with a bar", () => {
            expect(CARD).toContain("{tile(t('appraisal_overall'), detail.overall, true, 0)}")
            expect(CARD).toContain("{tile(t('tasks'), detail.tasks, false, detail.unratedTasks)}")
            expect(CARD).toContain("{tile(t('obligations'), detail.obligations, false, detail.unratedObligations)}")
            expect(CARD).toContain("<meter value={value.percent} min={0} max={100} aria-label={label} />")
            expect(en.appraisal_overall).toBe("Overall")
            expect(ar.appraisal_overall).toBe("الإجمالي")
        })

        it("marks work not rated yet as a badge on its own tile, and says what the score means", () => {
            expect(CARD).toContain("<StatusBadge tone=\"waiting\">{t('appraisal_unrated')")
            expect(CARD).toContain("<p className=\"ui-hint\">{t('appraisal_explain')}</p>")
            expect(en.appraisal_unrated.replace("{count}", "1")).toBe("1 not rated yet, not counted")
            expect(en.appraisal_explain).toContain("up to 10 points")
            expect(ar.appraisal_explain).toContain("حتى ١٠ نقاط")
        })

        it("lists the latest work out of ten, with work not rated yet among it", () => {
            expect(CARD).toContain("t('appraisal_out_of_ten').replace('{score}', num(row.points)).replace('{max}', num(10))")
            expect(CARD).toContain("{t('appraisal_not_rated')}")
            const day = (d: number) => new Date(Date.UTC(2026, 11, d))
            const rows = latestWork(
                [{ id: "r1", title: "VAT filing", points: 9, at: day(3) }, { id: "r2", title: "Payroll review", points: 7, at: day(1) }],
                [{ id: "u1", title: "Site visit", at: day(2) }],
            )
            expect(rows).toEqual([
                { id: "r1", title: "VAT filing", points: 9 },
                { id: "u1", title: "Site visit", points: null },
                { id: "r2", title: "Payroll review", points: 7 },
            ])
            const many = Array.from({ length: 8 }, (_, i) => ({ id: `r${i}`, title: "x", points: 5, at: day(i + 1) }))
            expect(latestWork(many, [])).toHaveLength(5)
            // Excluded from rating (§7.57) shows as such, not as 0 out of 10.
            expect(latestWork([{ id: "r9", title: "Audit", points: 0, at: day(4), excluded: true }], [])).toEqual([{ id: "r9", title: "Audit", points: 0, excluded: true }])
        })

        it("numbers Home's top performers, links to everyone's scores, and says who is ranked", () => {
            expect(HOME).toContain("<span className=\"ui-appraisal-rank\" aria-label={t('appraisal_rank').replace('{rank}', num(i + 1))}>{num(i + 1)}</span>")
            expect(readFileSync("components/appraisal/TopPerformers.tsx", "utf8")).toContain("<SectionLink href={withPeriod('/dashboard/employees?sort=performance_desc', picked)}>{t('appraisal_all_employees')}</SectionLink>")
            expect(HOME).toContain("<p className=\"ui-hint\">{t('appraisal_top_note')}</p>")
            expect(en.appraisal_top_note).toContain("at least 3 rated in the period picked")
            // The link lands on Employees already sorted by performance.
            const EMPLOYEES = readFileSync("app/(dashboard)/dashboard/employees/page.tsx", "utf8")
            expect(EMPLOYEES).toContain("useAddressState<SortKey | ''>('sort', '', raw => raw in SORTS)")
        })
    })
})

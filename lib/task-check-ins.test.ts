import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { en } from "./translations/en"
import { ar } from "./translations/ar"
import { stripComments } from "./strip-comments"
import { settingsTab } from "./company-settings-tabs"
import { updateCompanySchema } from "./validations/company.schema"
import { localAt, stampedEntries } from "./services/task-check-in"

/**
 * A task's check-in as attendance (LATER_CHANGES_PLAN.md §7.24, 24a;
 * DESIGN.md, A task's check-in as attendance): the Attendance tab's switch,
 * which entries may count, and the punch list's Task check-in. What happens
 * in the database is lib/task-check-ins.db.test.ts; the day's reading is
 * lib/task-check-in-engine.test.ts.
 */

vi.setConfig({ testTimeout: 60_000 })

const state = { locale: "en" as "en" | "ar" }
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: state.locale, t: (key: string) => ((state.locale === "ar" ? ar : en) as Record<string, string>)[key] ?? key }),
}))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))

const read = (path: string) => stripComments(readFileSync(path, "utf8"))

describe("which locations may count", () => {
    const entry = (over: Record<string, unknown>) => ({ type: "LOCATION_ADDED", date: "2026-12-05T07:30:00.000Z", authorId: "e1", attendance: true, verificationStatus: "CORRECT", ...over })

    it("only one stamped as it was sent, each with whether it's Correct now", () => {
        expect(stampedEntries([entry({}), entry({ date: "2026-12-05T15:00:00.000Z", verificationStatus: "WRONG" }), entry({ date: "2026-12-05T16:00:00.000Z", verificationStatus: "UNVERIFIED" })])).toEqual([
            { date: "2026-12-05T07:30:00.000Z", userId: "e1", correct: true },
            { date: "2026-12-05T15:00:00.000Z", userId: "e1", correct: false },
            { date: "2026-12-05T16:00:00.000Z", userId: "e1", correct: false },
        ])
        expect(stampedEntries([entry({ attendance: undefined }), entry({ attendance: "yes" })])).toEqual([])
    })

    it("never another kind of entry, one with no sender or time, or none at all", () => {
        expect(stampedEntries([entry({ type: "COST_ADDITION" }), entry({ authorId: undefined }), entry({ date: "not a time" }), null])).toEqual([])
        expect(stampedEntries(null)).toEqual([])
        expect(stampedEntries("[]")).toEqual([])
    })

    it("at its own time on the company's clock", () => {
        // 07:30 UTC is 09:30 in Cairo in winter, and 10:30 in summer.
        expect(localAt(new Date("2026-12-05T07:30:00.000Z"), "Africa/Cairo")).toBe("2026-12-05T09:30:00")
        expect(localAt(new Date("2026-07-05T07:30:00.000Z"), "Africa/Cairo")).toBe("2026-07-05T10:30:00")
        expect(localAt(new Date("2026-12-05T23:30:00.000Z"), "Africa/Cairo")).toBe("2026-12-06T01:30:00")
    })
})

describe("kept in step wherever a task's locations change", () => {
    const service = read("lib/services/task.service.ts")

    it("sent, marked by hand, measured again from a new place, taken off, and the task deleted", () => {
        expect(service).toContain("if (await countsAsAttendance(tx, currentTask.companyId, userId, new Date(locationComment.date))) locationComment.attendance = true")
        expect(service.match(/checkInDays = await syncTaskCheckIns\(/g)).toHaveLength(5)
        expect(service).toContain("checkInDays = await syncTaskCheckIns(tx, { id, companyId: task.companyId, comments: null }, userId, { gone: true })")
        expect(service.match(/await recomputeCheckInDays\(checkInDays\)/g)).toHaveLength(5)
    })

    it("in transactions that wait for a month's lock as long as an import may hold it", () => {
        expect(service.match(/\}, LOCK_WAIT\)/g)?.length ?? 0).toBeGreaterThanOrEqual(5)
    })
})

describe("the switch", () => {
    it("is saved with the Attendance tab's settings, by whoever may change them", () => {
        const tab = settingsTab("attendance")!
        expect(tab.fields).toContain("taskCheckInsCount")
        expect(tab.superAdminOnly ?? []).not.toContain("taskCheckInsCount")
        expect(updateCompanySchema.safeParse({ id: "c1", taskCheckInsCount: true }).success).toBe(true)
        expect(updateCompanySchema.safeParse({ id: "c1", taskCheckInsCount: "yes" }).success).toBe(false)
    })

    it("is off unless turned on, saved, and read back from both places the settings page reads a company", () => {
        const sql = readFileSync("prisma/migrations/20270225000000_task_check_ins/migration.sql", "utf8").replace(/\s+/g, " ")
        expect(sql).toContain(`ALTER TABLE "Company" ADD COLUMN "taskCheckInsCount" BOOLEAN NOT NULL DEFAULT false;`)
        expect(sql).toContain(`ALTER TYPE "PunchSource" ADD VALUE IF NOT EXISTS 'TASK';`)
        expect(readFileSync("prisma/schema.prisma", "utf8")).toMatch(/taskCheckInsCount\s+Boolean\s+@default\(false\)/)
        expect(read("lib/services/company.service.ts")).toContain("...(taskCheckInsCount !== undefined && { taskCheckInsCount }),")
        expect(read("app/api/company-settings/route.ts")).toContain("taskCheckInsCount: true,")
        expect(read("app/api/companies/route.ts")).toContain("taskCheckInsCount: true,")
    })

    it("is in the audit log in both languages", () => {
        expect(en.audit_field_taskCheckInsCount).toBe("Count task check-ins as attendance")
        expect(ar.audit_field_taskCheckInsCount).toBeTruthy()
        expect(read("lib/services/company.service.ts")).toContain("changes.taskCheckInsCount = { old: existing.taskCheckInsCount, new: taskCheckInsCount }")
    })

    const card = async (on: boolean, { readOnly = false, locale = "en" as "en" | "ar" } = {}) => {
        state.locale = locale
        const { default: TaskCheckInsCard } = await import("@/components/TaskCheckInsCard")
        return renderToStaticMarkup(h(TaskCheckInsCard, { companyId: "c1", on, readOnly, onSaved: () => {} }))
    }
    const has = (html: string, text: string) => html.includes(text.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;"))

    it("is a card of one row: on, saying what counts, and Turn off", async () => {
        const html = await card(true)
        expect(has(html, en.task_check_ins_title)).toBe(true)
        expect(has(html, en.task_check_ins_label)).toBe(true)
        expect(has(html, en.task_check_ins_on_hint)).toBe(true)
        expect(html).toContain(`>${en.task_check_ins_on_badge}<`)
        expect(html).toContain(`>${en.settings_turn_off}</button>`)
        expect(html).not.toContain(`>${en.settings_turn_on}</button>`)
    })

    it("off, says they don't count and that those sent once it's on do, with Turn on", async () => {
        const html = await card(false)
        expect(has(html, en.task_check_ins_off_hint)).toBe(true)
        expect(html).toContain(`>${en.task_check_ins_off_badge}<`)
        expect(html).toContain(`>${en.settings_turn_on}</button>`)
    })

    it("saves the switch on the Attendance tab", () => {
        expect(read("components/TaskCheckInsCard.tsx")).toContain("body: JSON.stringify({ companyId, tab: 'attendance', taskCheckInsCount: next }),")
    })

    it("for whoever may only look: the badge and no button", async () => {
        const html = await card(true, { readOnly: true })
        expect(html).toContain(`>${en.task_check_ins_on_badge}<`)
        expect(html).not.toContain("<button")
    })

    it("in Arabic, in Arabic", async () => {
        const html = await card(false, { locale: "ar" })
        expect(html).toContain(ar.task_check_ins_title)
        expect(html).toContain(ar.task_check_ins_label)
        expect(html).toContain(ar.task_check_ins_off_hint)
    })

    it("sits on the Attendance tab under Permission hours left, off unless the company turned it on", () => {
        const attendance = read("components/CompanyAttendanceCard.tsx")
        expect(attendance.indexOf("{taskCheckIns}")).toBe(attendance.indexOf("{permissionLeft}") + "{permissionLeft}".length + "\n            ".length)
        const tabs = read("components/CompanySettingsTabs.tsx")
        expect(tabs).toContain("taskCheckIns={<TaskCheckInsCard companyId={companyId} on={company.taskCheckInsCount === true} readOnly={readOnly} onSaved={onSaved} />}")
    })
})

describe("the Payroll page finds the check-ins still waiting without reading every task (after #487)", () => {
    it("through an index on a task's comments, and only among tasks holding a stamped location", () => {
        const sql = readFileSync("prisma/migrations/20270225000001_task_comments_index/migration.sql", "utf8")
        expect(sql).toContain(`CREATE INDEX IF NOT EXISTS "Task_comments_idx" ON "Task" USING GIN ("comments" jsonb_path_ops);`)
        expect(readFileSync("prisma/schema.prisma", "utf8")).toContain("@@index([comments(ops: JsonbPathOps)], type: Gin)")
        expect(read("lib/services/attendance-payroll.ts")).toContain(`AND t.comments @> '[{"type":"LOCATION_ADDED","attendance":true}]'::jsonb`)
    })
})

describe("in the punch list", () => {
    it("says Task check-in and the task's title, a link to the task", () => {
        expect(en.punch_source_task).toBe("Task check-in: {title}")
        expect(ar.punch_source_task).toContain("{title}")
        const page = read("app/(dashboard)/dashboard/attendance/page.tsx")
        expect(page).toContain("x.source === 'TASK' ? taskSource(x)")
        expect(page).toContain('<Link className="ui-row-link" href={`/dashboard/tasks/${x.taskId}`}>{title}</Link>')
        const service = read("lib/services/attendance-punch.service.ts")
        expect(service).toContain("task: { select: { id: true, title: true } },")
        expect(service).toContain("taskTitle: task?.title ?? null,")
    })

    it("while it doesn't count, says it counts only while its location is Correct", () => {
        expect(en.punch_status_TASK_REJECTED).toBe("Counts only while the task's location is marked Correct.")
        expect(ar.punch_status_TASK_REJECTED).toBeTruthy()
        expect(read("app/(dashboard)/dashboard/attendance/page.tsx")).toContain("x.source === 'TASK' && x.status === 'REJECTED' ? 'punch_status_TASK_REJECTED' : `punch_status_${x.status}`")
    })
})

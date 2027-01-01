import { describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import { deviceKindsFor } from "./device-kinds"
import { DEVICE_RULES } from "./device-notice"
import type { Permission } from "./permissions/catalogue"
import { bellAskedFor, openBell } from "./open-bell"

vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => key }) }))

/**
 * Notifications on devices in the browser (LATER_CHANGES_PLAN.md §7.76): who
 * can take them, what the site's service worker shows and opens, and the
 * kinds each person is offered.
 */

describe("whether a browser can take them", () => {
    const windows = { userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36", touchPoints: 0, standalone: false, nativeApp: false, capable: true, permission: "default" as const }
    const iphone = { ...windows, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1", touchPoints: 5, capable: false, permission: null }
    it("is told apart from what each needs first", async () => {
        const { supportOf } = await import("./device-notices-client")
        expect(supportOf(windows)).toBe("ok")
        expect(supportOf({ ...windows, permission: "granted" })).toBe("ok")
        expect(supportOf({ ...windows, permission: "denied" })).toBe("blocked")
        expect(supportOf({ ...windows, capable: false, permission: null })).toBe("unsupported")
        expect(supportOf({ ...windows, nativeApp: true })).toBe("app")
        // An iPhone's browser can't until Nizmo is on the home screen, and then can.
        expect(supportOf(iphone)).toBe("add-to-home")
        expect(supportOf({ ...iphone, standalone: true, capable: true, permission: "default" })).toBe("ok")
        // One too old to, even from the home screen.
        expect(supportOf({ ...iphone, standalone: true })).toBe("unsupported")
        // An iPad says it's a Mac, with a screen that takes fingers.
        const mac = { ...iphone, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15" }
        expect(supportOf(mac)).toBe("add-to-home")
        expect(supportOf({ ...mac, touchPoints: 0 })).toBe("unsupported")
    })

    it("reads the server's key as the browser takes it", async () => {
        const { keyBytes } = await import("./device-notices-client")
        expect([...keyBytes("-_8A")]).toEqual([251, 255, 0])
    })
})

describe("the site's service worker", () => {
    const worker = (tabs: { url: string }[] = []) => {
        const on: Record<string, (event: any) => void> = {}
        const shown: [string, any][] = [], opened: string[] = [], focused: string[] = [], asked: [string, any][] = []
        const self = {
            addEventListener: (type: string, handler: (event: any) => void) => { on[type] = handler },
            skipWaiting: () => {},
            location: { origin: "https://nizmo.example" },
            registration: { showNotification: async (title: string, options: any) => { shown.push([title, options]) } },
            clients: { claim: async () => {}, matchAll: async () => tabs.map(t => ({ ...t, focus: async () => { focused.push(t.url) } })), openWindow: async (url: string) => { opened.push(url) } },
        }
        vm.runInNewContext(readFileSync("public/sw.js", "utf8"), { self, URL, encodeURIComponent, fetch: async (url: string, init: any) => { asked.push([url, init]) } })
        const send = async (type: string, event: any) => { let done: unknown; on[type]({ ...event, waitUntil: (p: unknown) => { done = p } }); await done }
        return { on, send, shown, opened, focused, asked }
    }
    const tapped = (data: any) => ({ notification: { close: () => {}, data } })

    it("shows what it's sent, in its language's direction", async () => {
        const w = worker()
        await w.send("push", { data: { json: () => ({ title: "Nizmo", body: "أُسندت إليك مهمة جديدة.", language: "ar", page: "/dashboard/tasks/t1", read: "/api/notifications", notices: ["n1"] }) } })
        expect(w.shown).toHaveLength(1)
        const [title, options] = w.shown[0]
        expect(title).toBe("Nizmo")
        expect(options).toMatchObject({ body: "أُسندت إليك مهمة جديدة.", lang: "ar", dir: "rtl" })
        expect(options.data.page).toBe("/dashboard/tasks/t1")
        for (const icon of [options.icon, options.badge]) expect(readFileSync(`public${icon}`).toString("latin1", 1, 4)).toBe("PNG")
    })

    it("shows something even for a message it can't read, or the browser takes the permission back", async () => {
        const w = worker()
        await w.send("push", { data: null })
        expect(w.shown.map(([title]) => title)).toEqual(["Nizmo"])
    })

    it("opens the page and reads the one it's about", async () => {
        const w = worker([{ url: "https://nizmo.example/dashboard/expenses" }])
        await w.send("notificationclick", tapped({ page: "/dashboard/tasks/t1", read: "/api/notifications", notices: ["n/1"] }))
        // A new tab: the one open may hold something being written.
        expect(w.opened).toEqual(["https://nizmo.example/dashboard/tasks/t1"])
        expect(w.focused).toEqual([])
        expect(w.asked.map(([url, init]) => [url, init.method])).toEqual([["/api/notifications/n%2F1", "PATCH"]])
    })

    it("goes to the tab already on the page, and reads none of several", async () => {
        const w = worker([{ url: "https://nizmo.example/dashboard/tasks/t1" }])
        await w.send("notificationclick", tapped({ page: "/dashboard/tasks/t1", read: null, notices: ["n1", "n2"] }))
        expect(w.focused).toEqual(["https://nizmo.example/dashboard/tasks/t1"])
        expect([...w.opened, ...w.asked]).toEqual([])
    })

    it("opens no other site", async () => {
        const w = worker()
        await w.send("notificationclick", tapped({ page: "//elsewhere.example/x", read: null, notices: [] }))
        expect(w.opened).toEqual(["https://nizmo.example"])
    })

    it("answers no page's requests", () => {
        expect(Object.keys(worker().on).sort()).toEqual(["activate", "install", "notificationclick", "push"])
    })
})

describe("the bell, opened from a device", () => {
    it("is asked for in the address, and taken out of it", () => {
        expect(bellAskedFor(`https://nizmo.example${openBell("/dashboard")}`)).toBe("/dashboard")
        expect(bellAskedFor("https://nizmo.example/dashboard?company=Delta&notices=open")).toBe("/dashboard?company=Delta")
        expect(bellAskedFor("https://nizmo.example/dashboard?company=Delta")).toBeNull()
    })
})

describe("the kinds on somebody's settings", () => {
    const all = { superAdmin: false, payslips: false, reports: false, can: () => true, has: () => true }
    it("are the ones they can get", () => {
        expect(deviceKindsFor(all)).toEqual(["ASSIGNED_WORK", "DECISIONS", "RESULTS", "ATTENDANCE", "SYSTEM"])
        expect(deviceKindsFor({ ...all, can: () => false })).toEqual(["ASSIGNED_WORK", "RESULTS", "ATTENDANCE"])
        expect(deviceKindsFor({ ...all, can: () => false, has: m => m === "TASKS" })).toEqual(["ASSIGNED_WORK", "RESULTS"])
        expect(deviceKindsFor({ ...all, can: p => p === "expenses.approve", has: () => false })).toEqual(["DECISIONS", "RESULTS"])
        expect(deviceKindsFor({ ...all, superAdmin: true })).toEqual(["DECISIONS", "SYSTEM"])
        // For whoever the company reports go to.
        // Their payslips, where the company shows them and has Payroll (§7.85).
        expect(deviceKindsFor({ ...all, can: () => false, payslips: true })).toEqual(["ASSIGNED_WORK", "RESULTS", "ATTENDANCE", "PAYROLL"])
        expect(deviceKindsFor({ ...all, can: () => false, payslips: true, has: () => false })).toEqual(["RESULTS"])
        expect(deviceKindsFor({ ...all, superAdmin: true, payslips: true })).toEqual(["DECISIONS", "SYSTEM"])
        expect(deviceKindsFor({ ...all, reports: true })).toEqual(["ASSIGNED_WORK", "DECISIONS", "RESULTS", "ATTENDANCE", "REPORTS", "SYSTEM"])
    })

    it("list what waits for them for everybody told of it", () => {
        // Whose notice each one is, as the service that makes it asks. A new
        // one is added here, and to lib/device-kinds.ts where it isn't there.
        const told: Record<string, Permission[]> = {
            notice_task_submitted: ["tasks.review", "tasks.create"],
            notice_task_all_handed_in: ["tasks.review", "tasks.create"],
            notice_part_submitted: ["tasks.review", "tasks.create"],
            notice_obligation_handed_in: ["obligations.approve"],
            notice_obligation_all_handed_in: ["obligations.approve"],
            // Paying expenses comes with approving them (the catalogue's implies).
            notice_expense_sent: ["expenses.approve"],
            notice_dayoff_requested: ["dayoff.approve"],
            notice_task_request_new: ["task_requests.approve"],
            notice_salary_advance_requested: ["salary_advances.approve"],
            notice_request_new: ["requests.review"],
            notice_more_time_asked: ["tasks.extend", "obligations.extend"],
            notice_att_phone_requested: ["attendance.approve_devices"],
            notice_face_review: ["attendance.approve_face"],
            notice_att_permission_requested: ["attendance.approve_permissions"],
            notice_att_mission_requested: ["attendance.approve_missions"],
            notice_att_missing_reported: ["attendance.correct"],
            notice_att_overtime_waiting: ["attendance.approve_overtime"],
            notice_att_overtime_waiting_many: ["attendance.approve_overtime"],
            notice_acting_held: ["employees.assign_role"],
        }
        const decided = Object.entries(DEVICE_RULES).filter(([, rule]) => typeof rule === "object" && "kind" in rule && rule.kind === "DECISIONS").map(([key]) => key)
        expect(Object.keys(told).sort()).toEqual(decided.sort())
        for (const permission of Object.values(told).flat()) {
            expect(deviceKindsFor({ ...all, can: p => p === permission }), permission).toContain("DECISIONS")
        }
    })
})

describe("the quiet hours", () => {
    it("are on the hour, never ending as they start", async () => {
        const { hoursFor, timeOfDay } = await import("@/components/notifications/DeviceNoticeSettings")
        expect(hoursFor(1320, 480)).toHaveLength(23)
        expect(hoursFor(1320, 480)).not.toContain(480)
        // One kept off the hour stays, in its place.
        expect(hoursFor(1350, 480).slice(-3)).toEqual([1320, 1350, 1380])
        expect(timeOfDay(1320, "ar")).toMatch(/^١٠:٠٠/)
        expect(timeOfDay(0, "en")).toMatch(/^12:00/)
    })
})

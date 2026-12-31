import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import type { Session } from "next-auth"
import { INSTALL_COOKIE, INSTALL_COOKIE_MAX_AGE, installCookie, readInstallCookie } from "./install-offer"
import { keepInstallChoice } from "./install-offer-routes"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * The offer to install the site (THIRD_CHANGES_PLAN.md §1.4): above the first
 * page, then in the bell once Not now moved it there, and nowhere again in
 * that browser once it's installed.
 */

const DAY = 24 * 60 * 60 * 1000
const source = (path: string) => readFileSync(path, "utf8")

describe("the cookie that keeps the choice", () => {
    it("reads back what was chosen, and nothing not written here", () => {
        const now = 20_000 * DAY + 5
        for (const choice of ["bell", "done"] as const) expect(readInstallCookie(installCookie(choice, now), now)).toEqual({ choice, old: false })
        for (const value of [undefined, "", "done", "done.", "done.x", "later.20000", "bell.9999999"]) expect(readInstallCookie(value, now), String(value)).toBeNull()
    })

    it("is due to be set again after thirty days, so it lasts while the site is used", () => {
        const value = installCookie("done", 0)
        expect(readInstallCookie(value, 29 * DAY)?.old).toBe(false)
        expect(readInstallCookie(value, 30 * DAY)?.old).toBe(true)
    })

    it("is set by the server, out of the page's reach, as Safari clears what a page writes", async () => {
        const session = {} as Session
        const res = await keepInstallChoice(new Request("https://nizmo.test/api/install-offer"), session, { choice: "bell" })
        const cookie = res.cookies.get(INSTALL_COOKIE)
        expect(readInstallCookie(cookie?.value)).toEqual({ choice: "bell", old: false })
        expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: INSTALL_COOKIE_MAX_AGE })
        for (const wrong of [null, {}, { choice: "no" }, { choice: ["done"] }]) {
            const refused = await keepInstallChoice(new Request("https://nizmo.test/api/install-offer"), session, wrong)
            expect(refused.status).toBe(400)
            expect(refused.cookies.get(INSTALL_COOKIE)).toBeUndefined()
        }
    })

    it("is asked for by each area at its own route", () => {
        expect(source("app/api/install-offer/route.ts")).toContain("withStandardHandler(keepInstallChoice)")
        expect(source("app/api/portal/install-offer/route.ts")).toContain("withStandardHandler(keepInstallChoice, { clientArea: true })")
        expect(source("app/(dashboard)/layout.tsx")).toContain('api="/api/install-offer"')
        expect(source("app/(portal)/layout.tsx")).toContain('api="/api/portal/install-offer"')
    })
})

describe("how the browser installs it", () => {
    let page: EventTarget
    beforeEach(() => {
        vi.resetModules()
        page = new EventTarget()
        vi.stubGlobal("window", page)
    })
    afterEach(() => vi.unstubAllGlobals())
    const offered = (outcome: "accepted" | "dismissed") => {
        const event = new Event("beforeinstallprompt", { cancelable: true })
        const prompt = vi.fn(async () => undefined)
        Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome }) })
        page.dispatchEvent(event)
        return { event, prompt }
    }

    it("asks the browser's own question once, in place of its own strip", async () => {
        const { askToInstall } = await import("./install-offer-client")
        await askToInstall()
        const { event, prompt } = offered("dismissed")
        expect(event.defaultPrevented).toBe(true)
        await askToInstall()
        await askToInstall()
        expect(prompt).toHaveBeenCalledTimes(1)
    })

    it("says so once the browser has installed it, from its own menu too", async () => {
        const { onInstalled } = await import("./install-offer-client")
        const done = vi.fn()
        const stop = onInstalled(done)
        page.dispatchEvent(new Event("appinstalled"))
        expect(done).toHaveBeenCalledTimes(1)
        stop()
        page.dispatchEvent(new Event("appinstalled"))
        expect(done).toHaveBeenCalledTimes(1)
    })
})

describe("where it's offered", () => {
    const offer = source("components/install/InstallOffer.tsx")

    it("is above the first page alone until something is chosen, then in the bell alone until it's done", () => {
        expect(offer).toContain("if (!offer?.way || offer.choice || pathname !== page) return null")
        expect(offer).toContain("if (!offer?.way || offer.choice !== 'bell') return null")
        expect(source("components/DashboardShell.tsx")).toContain('<InstallBar page="/dashboard" />')
        expect(source("app/(portal)/layout.tsx")).toContain('<InstallBar page="/portal" />')
        expect(source("components/NotificationBell.tsx")).toContain("<InstallAsk onDone=")
    })

    it("names what is installed: the company's, and Nizmo's for the Super Admin", () => {
        expect(source("app/(dashboard)/layout.tsx")).toContain("company={keepsNizmoName(user) ? null : {")
        expect(offer).toContain("company ? companyNameIn(locale, company) : t('app_name')")
        for (const words of [ar, en]) for (const key of ["install_offer", "install_offer_steps"] as const) expect(words[key]).toContain("{name}")
    })

    it("offers nothing to an office looking at the client's area", () => {
        expect(source("app/(portal)/layout.tsx")).toContain("{preview || !frame ? area : <InstallOfferProvider")
    })

    it("says an iPhone's steps once: not for notifications too, once they're in the bell or done", () => {
        const ask = source("components/notifications/DeviceAsk.tsx")
        expect(ask).toContain("const steps = !useInstallOffer()?.choice")
        expect(ask).toContain("(here.support === 'add-to-home' && steps)")
    })

    it("moves nothing where less motion is asked for", () => {
        expect(offer).toContain("if (!note?.animate || !bell || still()) return")
    })
})

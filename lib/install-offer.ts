/**
 * What someone chose about installing the site, in this browser
 * (THIRD_CHANGES_PLAN.md §1.4): Not now moves the offer from above the page
 * to the bell, and Installed ends it. Kept in a cookie the server sets
 * (lib/install-offer-routes.ts), as Safari clears what a page writes itself
 * after seven days, and with nothing of whose it is: it's the browser's.
 */
export const INSTALL_COOKIE = "nizmo-install"
/** As long as a browser keeps any cookie. */
export const INSTALL_COOKIE_MAX_AGE = 400 * 24 * 60 * 60

export type InstallChoice = "bell" | "done"

const DAY = 24 * 60 * 60 * 1000
/** Set again once it's this old, so it lasts as long as the site is used. */
const RENEW_DAYS = 30

export const isInstallChoice = (value: unknown): value is InstallChoice => value === "bell" || value === "done"

/** The cookie: the choice, and the day it was set. */
export const installCookie = (choice: InstallChoice, now = Date.now()) => `${choice}.${Math.floor(now / DAY)}`

/** The choice in a cookie, and whether it's time to set it again. Null for none, or for anything not written here. */
export function readInstallCookie(value: string | undefined, now = Date.now()): { choice: InstallChoice; old: boolean } | null {
    const [choice, day] = (value ?? "").split(".")
    if (!isInstallChoice(choice) || !/^\d{1,6}$/.test(day ?? "")) return null
    return { choice, old: Math.floor(now / DAY) - Number(day) >= RENEW_DAYS }
}

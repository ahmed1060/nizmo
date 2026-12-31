import type { CapacitorConfig } from "@capacitor/cli"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

/**
 * The app opens the website's check-in page (ATTENDANCE_PLAN.md §9.1): the
 * site is the app, and the native plugin (NizmoCheckIn) does what a web page
 * can't. Which site is set when the app is built, never at run time, so a
 * build can only ever talk to the server it was made for:
 *
 *   NIZMO_URL=https://your-nizmo-domain npm run sync
 */
const site = process.env.NIZMO_URL
const origin = site && URL.canParse(site) ? new URL(site) : null
if (!origin || origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("Set NIZMO_URL to the site's HTTPS origin without credentials, a path, query or fragment.")
}

const appStartPath = "dashboard/check-in"
const checkIn = new URL(appStartPath, origin).href
// Capacitor iOS checks for a bundled file at appStartPath even when the
// WebView loads the remote URL. This file is only for that existence check.
const startFile = join(process.cwd(), "www", appStartPath)
mkdirSync(dirname(startFile), { recursive: true })
writeFileSync(startFile, "")
// Keep the offline Retry address identical to the native launch URL.
writeFileSync(join(process.cwd(), "www", "site.js"), `window.NIZMO_SITE = ${JSON.stringify(checkIn)}\n`)

const config: CapacitorConfig = {
    appId: "com.shsd.nizmo",
    appName: "Nizmo",
    // The offline page (www/index.html), shown when the site can't be reached, instead of the web view's own error.
    webDir: "www",
    server: {
        // iOS uses this as a navigation prefix. Keep the trailing slash so
        // login and other routes stay inside the app, on this origin only.
        url: origin.href,
        appStartPath,
        cleartext: false,
        errorPath: "index.html",
    },
    android: { allowMixedContent: false },
    plugins: {
        // Nizmo's pages reach the screen's edges (README, The whole screen). Known from the start, the
        // first page isn't drawn between the phone's bars and then moved.
        SystemBars: { initialViewportFitValueHint: "cover" },
        // Play Integrity (§9.4): the Google Cloud project the server decodes tokens with,
        // NIZMO_CLOUD_PROJECT_NUMBER. A build installed from Play can do without it.
        NizmoCheckIn: { cloudProjectNumber: process.env.NIZMO_CLOUD_PROJECT_NUMBER ?? "" },
    },
}

export default config

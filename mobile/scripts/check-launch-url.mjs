import { readFile } from "node:fs/promises"

async function verifyLaunch() {
    const site = new URL(process.env.NIZMO_URL)
    if (site.protocol !== "https:" || site.username || site.password || site.pathname !== "/" || site.search || site.hash) {
        throw new Error("NIZMO_URL must be an HTTPS origin without credentials, a path, query or fragment.")
    }
    const launch = new URL("/dashboard/check-in", site)
    const config = JSON.parse(await readFile(process.argv[2], "utf8"))
    // Android concatenates these fields. iOS uses server.url as the
    // in-app navigation prefix, so it must be the origin, not the launch URL.
    if (config.server?.url !== site.href || config.server.appStartPath !== "dashboard/check-in" ||
        config.server.url + config.server.appStartPath !== launch.href) {
        throw new Error("The native config must use the site's HTTPS origin and the separate check-in start path.")
    }
    console.log(`App launch URL: ${launch.href}`)

    if (process.env.NIZMO_CHECK_REACHABILITY !== "true") return
    const signal = AbortSignal.timeout(30000)
    let url = launch
    for (let redirects = 0; redirects <= 8; redirects++) {
        const response = await fetch(url, { redirect: "manual", signal })
        await response.body?.cancel()
        if (response.ok) return
        const location = response.headers.get("location")
        if (response.status < 300 || response.status >= 400 || !location) {
            throw new Error(`The launch site returned HTTP ${response.status}. Use a site that opens without Vercel authentication.`)
        }
        url = new URL(location, url)
        if (url.origin !== launch.origin || url.username || url.password) {
            throw new Error("The launch site redirects to a different origin or to a URL with credentials. Build with the final HTTPS origin.")
        }
    }
    throw new Error("The launch site exceeded the redirect limit.")
}

try {
    await verifyLaunch()
} catch (error) {
    const cause = error.cause?.code ? ` (${error.cause.code})` : ""
    console.error(`Mobile launch check failed: ${error.message}${cause}`)
    process.exitCode = 1
}

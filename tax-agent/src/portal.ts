import type { APIResponse, Browser, BrowserContext, Page } from "playwright-core"
import { taxNumberKey } from "../../lib/tax-number"
import { alertsOf, batchOnlyReads, bellInBatch, bellOf, claimOf, claimsPage, isRaw, lettersOf, odataList, word, type PortalError, type Raw, type Section, type Sections } from "./sections"
import type { Login } from "./vault"

/**
 * One client, read on the tax portal as that client's own login shows it
 * (TAX_SERVER_BUILD_PLAN.md, Task 8). It only reads: apart from signing in,
 * nothing here changes anything, and what the portal's app itself would
 * change is stopped.
 *
 * 1. Signs in through the portal's sign-in page, in a real browser.
 * 2. Checks it opened the taxpayer asked for, before anything is read.
 * 3. Claims: the answer behind the payments page's own table.
 * 4. Letters, alerts and the bell: the SAP app's lists, with the same sign-in.
 */

export type Addresses = {
    /** Where one signs in and claims are. */
    workspace: string
    /** The only place a password is typed. */
    signIn: string
    sapApp: string
    odata: string
}
export const PORTAL: Addresses = {
    workspace: "https://workspace.eta.gov.eg",
    signIn: "https://auth.eta.gov.eg",
    sapApp: "https://fpascs.eta.gov.eg:44300/sap/bc/ui5_ui5/sap/ZETA_MCFAPP/index.html?sap-client=300&sap-language=ar#/home",
    odata: "https://fpascs.eta.gov.eg:44300/sap/opu/odata/sap/ERP_FMCA_MC_SRV/",
}

export type ClientRead = { taxNumber: string; name: string; sections: Sections }
type Log = (message: string) => void

/** What stopped a client, or a section of it, with the code Nizmo is told. What it says is safe to keep in the log. */
export class PortalProblem extends Error {
    constructor(readonly code: PortalError, message: string) { super(message) }
}

/** As many pages of claims as one client may have; more is taken for a wrong answer. */
const MOST_PAGES = 200

/**
 * The first line of what went wrong, without the login in it. What drives
 * the browser puts what it was typing into its own errors.
 */
export function said(error: unknown, login: Pick<Login, "username" | "password">): string {
    let text = (error instanceof Error ? error.message : String(error)).split("\n")[0]
    for (const secret of [login.password, login.username]) if (secret) text = text.split(secret).join("***")
    return text.slice(0, 300)
}

export class Portal {
    constructor(private readonly browser: Browser, private readonly at: Addresses = PORTAL, private readonly options: { timeoutMs?: number; waitMs?: number; log?: Log } = {}) {}

    private get timeout() { return this.options.timeoutMs ?? 90_000 }
    /** How long before something is asked again. */
    private get wait() { return this.options.waitMs ?? 5_000 }

    /** Throws PortalProblem where nothing of the client could be read. */
    async readClient(login: Login): Promise<ClientRead> {
        const context = await this.browser.newContext({ locale: "ar-EG", acceptDownloads: false })
        try {
            await context.route(url => url.pathname.includes("/sap/opu/odata/"), async route => {
                // The SAP app may only read: marking a notification read, or anything else, is stopped.
                const request = route.request()
                const reads = ["GET", "HEAD", "OPTIONS"].includes(request.method()) || (new URL(request.url()).pathname.endsWith("/$batch") && batchOnlyReads(request.postData() ?? ""))
                await (reads ? route.continue() : route.abort("blockedbyclient"))
            })
            const page = await context.newPage()
            page.setDefaultTimeout(this.timeout)
            const taxpayers = new Map<string, string>()
            page.on("response", response => {
                if (!response.url().startsWith(this.at.workspace) || !response.url().includes("/api/company-listing") || !response.ok()) return
                response.json().then(body => noteTaxpayers(body, taxpayers), () => { /* the page went on */ })
            })
            await this.signIn(page, login)
            const name = await this.checkTaxpayer(page, taxpayers, login)
            const claims = await this.section(login, "claims", () => this.claims(page))
            return { taxNumber: login.taxNumber, name, sections: { claims, ...await this.sap(context, page, login) } }
        } catch (e) {
            throw e instanceof PortalProblem ? e : new PortalProblem("NO_ANSWER", said(e, login))
        } finally {
            await context.close().catch(() => { /* gone with the browser */ })
        }
    }

    private log(message: string) { this.options.log?.(message) }

    /** A section by itself: one that fails leaves the others to be read. */
    private async section<T>(login: Login, name: string, read: () => Promise<T[]>): Promise<Section<T>> {
        try {
            return { ok: true, items: await read() }
        } catch (e) {
            // The browser itself is gone: the client is tried again, whole.
            if (!this.browser.isConnected()) throw e
            this.log(`${login.taxNumber}: the ${name} weren't read. ${said(e, login)}`)
            return { ok: false, error: e instanceof PortalProblem ? e.code : "NO_ANSWER" }
        }
    }

    // ------------------------------------------------------------- signing in

    private inWorkspace = (url: URL) => url.origin === this.at.workspace && url.pathname.startsWith("/workspace")

    private async signIn(page: Page, login: Login): Promise<void> {
        await page.goto(`${this.at.workspace}/`, { waitUntil: "domcontentloaded" })
        await page.locator("#username").waitFor()
        // Typed nowhere but on the portal's own sign-in page.
        if (new URL(page.url()).origin !== this.at.signIn) throw new PortalProblem("NO_ANSWER", "The sign-in page isn't the tax portal's own.")
        const refusal = page.locator("#input-error, .kc-feedback-text, .alert-error, #password-new").first()
        // There before anything was typed: not about this password.
        if (await refusal.isVisible()) throw new PortalProblem("NO_ANSWER", "The portal's sign-in page shows an error of its own.")
        await page.fill("#username", login.username)
        await page.fill("#password", login.password)
        await page.click("#kc-login")

        const landed = page.waitForURL(this.inWorkspace, { waitUntil: "domcontentloaded" }).then(() => "in" as const)
        const answer = await Promise.race([landed, refusal.waitFor().then(() => "refused" as const)]).catch(() => "nothing" as const)
        landed.catch(() => { /* the other came first */ })
        if (answer === "in") return
        if (answer === "nothing") throw new PortalProblem("NO_ANSWER", "The portal didn't answer after signing in.")
        if (await page.locator("#password-new").count()) throw new PortalProblem("PASSWORD_REFUSED", "The portal asks for this password to be changed.")
        const words = word(await refusal.innerText().catch(() => ""))
        // Refused is said on the form itself. A session that ran out, or the page's own failure, isn't the password's fault.
        const form = await page.locator("#password").waitFor({ timeout: Math.min(5_000, this.timeout) }).then(() => true, () => false)
        if (!form || /time[d]?\s*out|expired|انتهت|انتهاء|unexpected|غير متوقع/i.test(words)) throw new PortalProblem("NO_ANSWER", `The portal's sign-in page failed: ${said(words, login)}`)
        throw new PortalProblem("PASSWORD_REFUSED", "The portal refused this username and password.")
    }

    /** The taxpayer's name, where the login opened the one asked for. Checked before anything is read. */
    private async checkTaxpayer(page: Page, taxpayers: Map<string, string>, login: Login): Promise<string> {
        if (!taxpayers.size && !page.url().includes("/workspace/dashboard")) await page.goto(`${this.at.workspace}/workspace/dashboard`, { waitUntil: "domcontentloaded" })
        for (const until = Date.now() + this.timeout / 3; !taxpayers.size && Date.now() < until;) await page.waitForTimeout(250)
        if (!taxpayers.size) throw new PortalProblem("NO_ANSWER", "The portal didn't say which taxpayer this login opens.")
        const key = taxNumberKey(login.taxNumber)
        const own = key ? taxpayers.get(key) : undefined
        if (own === undefined) throw new PortalProblem("OTHER_TAXPAYER", `This login opens another taxpayer: ${[...taxpayers.keys()].join(", ")}.`)
        if (taxpayers.size > 1) {
            // Several numbers named, but one company to open is that one. With more, nothing says whose the lists are.
            const links = page.locator("a[href*='/workspace/company/']")
            await links.first().waitFor().catch(() => { /* none, said when claims are read */ })
            const companies = new Set(await links.evaluateAll(all => all.map(link => /\/workspace\/company\/(\d+)/.exec(link.getAttribute("href") ?? "")?.[1]).filter(Boolean)))
            if (companies.size > 1) throw new PortalProblem("OTHER_TAXPAYER", `This login opens ${companies.size} companies. Use one that opens only ${login.taxNumber}.`)
        }
        return own
    }

    // ----------------------------------------------------------------- claims

    /** The payments page's table, every page of it, by the page's own request. */
    private async claims(page: Page) {
        const link = page.locator("a[href*='/workspace/company/']").first()
        const renew = page.locator("a[href*='subscription']").first()
        if (!page.url().includes("/workspace/dashboard")) await page.goto(`${this.at.workspace}/workspace/dashboard`, { waitUntil: "domcontentloaded" })
        await link.or(renew).first().waitFor()
        // The renewal's link can be drawn a moment before the company's own.
        if (!await link.count() && !await link.waitFor({ timeout: Math.min(10_000, this.timeout) }).then(() => true, () => false)) {
            throw new PortalProblem("SUBSCRIPTION", "The portal asks for the subscription to be renewed.")
        }
        const id = /\/workspace\/company\/(\d+)/.exec(await link.getAttribute("href") ?? "")?.[1]
        if (!id) throw new PortalProblem("NO_ANSWER", "The company's page wasn't found.")

        const asks = (url: URL) => url.origin === this.at.workspace && new RegExp(`/api/company/${id}/payment$`).test(url.pathname)
        let got: { rows: Raw[] } | { failed: string } | null = null
        await page.route(asks, async route => {
            try {
                const answer = await route.fetch({ timeout: this.timeout })
                const read = answer.ok() ? claimsPage(await answer.json().catch(() => null)) : null
                got = read ? await this.morePages(read, route.request().url(), url => route.fetch({ url, timeout: this.timeout })) : { failed: `The claims' answer has no list in it (${answer.status()}).` }
                await route.fulfill({ response: answer })
            } catch {
                got = { failed: "The portal didn't answer with the claims." }
                await route.abort().catch(() => { /* answered already */ })
            }
        })
        try {
            let failed = "The portal didn't answer with the claims."
            for (let attempt = 1; attempt <= 3; attempt++) {
                got = null
                if (attempt > 1) await page.waitForTimeout(this.wait * attempt)
                await page.goto(`${this.at.workspace}/workspace/company/${id}/payments`, { waitUntil: "domcontentloaded" }).catch(() => null)
                for (const until = Date.now() + this.timeout / 2; !got && Date.now() < until;) await page.waitForTimeout(100)
                const answer = got as { rows: Raw[] } | { failed: string } | null
                if (answer && "rows" in answer) {
                    return answer.rows.map(row => {
                        const { claim, unknown } = claimOf(row)
                        if (unknown) this.log(`Claim ${claim.claimNumber} has a status the agent doesn't know: ${unknown}`)
                        return claim
                    })
                }
                if (answer) failed = answer.failed
            }
            throw new PortalProblem("NO_ANSWER", failed)
        } finally {
            await page.unroute(asks).catch(() => { /* gone with the page */ })
        }
    }

    /** The rest of the table: all of it, or none. */
    private async morePages(first: { rows: Raw[]; pages: number }, url: string, ask: (url: string) => Promise<APIResponse>): Promise<{ rows: Raw[] } | { failed: string }> {
        if (first.pages > MOST_PAGES) return { failed: `The claims' answer says it has ${first.pages} pages.` }
        const rows = [...first.rows]
        for (let number = 2; number <= first.pages; number++) {
            const next = new URL(url)
            next.searchParams.set("page", String(number))
            const answer = await ask(next.href)
            const read = answer.ok() ? claimsPage(await answer.json().catch(() => null)) : null
            if (!read) return { failed: `Page ${number} of ${first.pages} of the claims wasn't answered (${answer.status()}).` }
            rows.push(...read.rows)
        }
        return { rows }
    }

    // ---------------------------------------------- letters, alerts, the bell

    private async sap(context: BrowserContext, page: Page, login: Login): Promise<Omit<Sections, "claims">> {
        let bell: { rows: Raw[]; next: string[] } | null = null
        const reading: Promise<void>[] = []
        const note = (got: typeof bell) => { if (got) bell = { rows: [...(bell?.rows ?? []), ...got.rows], next: [...(bell?.next ?? []), ...got.next] } }
        page.on("response", response => {
            const path = new URL(response.url()).pathname
            if (!path.includes("/sap/opu/odata/") || !response.ok()) return
            if (path.endsWith("/$batch")) reading.push(response.text().then(text => note(bellInBatch(response.request().postData() ?? "", text)), () => { /* gone */ }))
            else if (/notification[^/]*$/i.test(path)) reading.push(response.json().then(body => {
                const list = odataList(body)
                note(list && { rows: list.rows, next: list.next ? [list.next] : [] })
            }, () => { /* gone */ }))
        })
        let accounts: string[]
        try {
            const answered = page.waitForResponse(response => response.url().includes("/sap/opu/odata/") && response.ok(), { timeout: this.timeout })
            answered.catch(() => { /* said by the one that waits */ })
            await page.goto(this.at.sapApp, { waitUntil: "domcontentloaded" })
            await answered
            // The home screen's own calls, the bell's among them.
            await page.waitForLoadState("networkidle", { timeout: this.timeout / 3 }).catch(() => { /* it keeps asking */ })
            const rows = await this.list(context, "Accounts")
            accounts = rows.map(row => word(row.AccountID)).filter(Boolean)
            if (!accounts.length) throw new PortalProblem("NO_ANSWER", "The portal's app didn't say which account this is.")
        } catch (e) {
            if (!this.browser.isConnected()) throw e
            this.log(`${login.taxNumber}: the portal's app didn't open. ${said(e, login)}`)
            const failed = { ok: false, error: "NO_ANSWER" } as const
            return { letters: failed, alerts: failed, bell: failed }
        }
        const each = async (list: string) => {
            const rows: Raw[] = []
            for (const account of accounts) rows.push(...await this.list(context, `Accounts('${encodeURIComponent(account.replace(/'/g, "''"))}')/${list}`))
            return rows
        }
        return {
            letters: await this.section(login, "letters", async () => lettersOf(await each("Correspondences?$select=DocumentID,AccountID,CreatedDate,MimeType,Description"))),
            alerts: await this.section(login, "alerts", async () => alertsOf(await each("AccountAlerts"))),
            bell: await this.section(login, "bell notifications", async () => {
                await Promise.all(reading)
                if (!bell) {
                    // Some screens load it only once it's opened.
                    const button = page.locator("[id*='otification'], [title*='Notification'], [title*='إشعار']").first()
                    if (await button.count()) {
                        await button.click({ timeout: 5_000 }).catch(() => { /* covered */ })
                        await page.waitForTimeout(Math.min(4_000, this.timeout / 10))
                        await Promise.all(reading)
                    }
                }
                if (!bell) throw new PortalProblem("NO_ANSWER", "The portal's app didn't load the bell.")
                // The app loads the first part of a long one: the rest is asked for here.
                const { rows, next } = bell as NonNullable<typeof bell>
                const rest: Raw[] = []
                for (const url of new Set(next)) rest.push(...await this.pages(context, url, "The bell"))
                return bellOf([...rows, ...rest])
            }),
        }
    }

    /** A list of the app's, whole: the service sends a long one in parts. */
    private async list(context: BrowserContext, path: string): Promise<Raw[]> {
        return this.pages(context, `${this.at.odata}${path}${path.includes("?") ? "&" : "?"}$format=json&sap-language=ar`, path.split("?")[0], true)
    }

    /** A list from this part of it to its end. `whole`: from its start, where having nothing is an answer. */
    private async pages(context: BrowserContext, from: string, name: string, whole = false): Promise<Raw[]> {
        const rows: Raw[] = []
        const origin = new URL(this.at.odata).origin
        let url: string | null = from
        for (let part = 0; url; part++) {
            const at: URL = new URL(url, this.at.odata)
            if (part >= MOST_PAGES || at.origin !== origin) throw new PortalProblem("NO_ANSWER", `${name} doesn't end.`)
            // Without it the service answers in XML, and what it says of the next part may leave it out.
            if (!at.searchParams.has("$format")) at.search += `${at.search ? "&" : "?"}$format=json`
            const answer = await this.get(context, at.href)
            if (!answer.ok()) {
                // SAP's own "no data found": no tax account yet.
                if (whole && part === 0 && answer.status() === 400 && (await answer.text()).includes("TRM_ESOA/040")) return rows
                throw new PortalProblem("NO_ANSWER", `The portal answered ${answer.status()}.`)
            }
            const read = odataList(await answer.json().catch(() => null))
            if (!read) throw new PortalProblem("NO_ANSWER", "The portal's answer has no list in it.")
            rows.push(...read.rows)
            url = read.next
        }
        return rows
    }

    /** Asked again where the connection dropped or the portal was busy. */
    private async get(context: BrowserContext, url: string): Promise<APIResponse> {
        for (let attempt = 1; ; attempt++) {
            try {
                const answer = await context.request.get(url, { timeout: this.timeout })
                if (attempt === 3 || (answer.status() < 500 && answer.status() !== 429)) return answer
            } catch (e) {
                if (attempt === 3 || !this.browser.isConnected()) throw e
            }
            await new Promise(resolve => setTimeout(resolve, this.wait * attempt))
        }
    }
}

/** Every taxpayer the portal's own answer names, by the number Nizmo matches by, with its name. */
function noteTaxpayers(value: unknown, found: Map<string, string>): void {
    if (Array.isArray(value)) { value.forEach(item => noteTaxpayers(item, found)); return }
    if (!isRaw(value)) return
    const key = taxNumberKey(word(value.tax_id))
    if (key) {
        const name = Object.entries(value).filter(([field, text]) => /name/i.test(field) && typeof text === "string").map(([, text]) => word(text)).find(Boolean) ?? ""
        if (name || !found.has(key)) found.set(key, name)
    }
    Object.values(value).forEach(item => noteTaxpayers(item, found))
}

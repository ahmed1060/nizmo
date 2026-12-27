import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import type { Addresses } from "../src/portal"

/**
 * A stand-in for the tax portal: its sign-in page, its payments page and the
 * SAP app, answering as the real ones do, with made-up clients. It remembers
 * every request, so a test can see that nothing was changed.
 */

export type FakeClient = {
    username: string; password: string; taxNumber: string; name: string
    claims?: unknown[]
    /** Rows on each page of the claims. */
    perPage?: number
    letters?: unknown[]; alerts?: unknown[]; bell?: unknown[]
    odd?: {
        /** Another taxpayer than its number; several companies; no answer at all to who it is. */
        opens?: string; companies?: number; silent?: boolean
        renew?: boolean; mustChange?: boolean; signInFails?: boolean
        /** What's answered in place of the claims, for so many requests. */
        claims?: { body: unknown; status?: number; times?: number }
        claimsPage2?: unknown
        letters?: { body: unknown; status?: number; times?: number }
        /** The bell loads once it's opened, and marks what it shows as read; or never. */
        bell?: "opened" | "never"
        /** The app asks for the bell in a request of its own, and not among others; how many lines each part of it has; and its second part failing. */
        bellAlone?: boolean; bellPerPart?: number; bellPart2?: number
        sapDown?: boolean
    }
}

const read = async (req: IncomingMessage) => { let body = ""; for await (const chunk of req) body += chunk; return body }
const send = (res: ServerResponse, status: number, type: string, body: string, headers: Record<string, string> = {}) => res.writeHead(status, { "Content-Type": `${type}; charset=utf-8`, ...headers }).end(body)
const json = (res: ServerResponse, body: unknown, status = 200) => send(res, status, "application/json", JSON.stringify(body))
const html = (body: string, script = "") => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><link rel="icon" href="data:,"></head><body>${body}<script>${script}</script></body></html>`

const COMPANY = 4100

export async function fakePortal(clients: FakeClient[]) {
    const requests: { method: string; path: string; body: string }[] = []
    /** What changed something: signing in aside, there should be none. */
    const changes: string[] = []
    const asked = new Map<string, number>()
    const oddly = (key: string, odd?: { body: unknown; status?: number; times?: number }) => {
        const times = asked.get(key) ?? 0
        asked.set(key, times + 1)
        return odd && times < (odd.times ?? Infinity) ? odd : null
    }

    // Two servers, as the portal's sign-in page is a place of its own.
    const auth = createServer(async (req, res) => {
        const body = await read(req)
        requests.push({ method: req.method!, path: `auth${req.url}`, body: req.method === "POST" ? "(login)" : "" })
        const form = (error = "") => html(`<form method="post" action="/login"><input id="username" name="username">${error}<input id="password" name="password" type="password"><button id="kc-login">دخول</button></form>`)
        if (req.method !== "POST") return send(res, 200, "text/html", form())
        const typed = new URLSearchParams(body)
        const client = clients.find(one => one.username === typed.get("username"))
        if (client?.odd?.signInFails) return send(res, 200, "text/html", html(`<span class="alert-error">Unexpected error</span>`))
        if (!client || client.password !== typed.get("password")) return send(res, 200, "text/html", form(`<span id="input-error">Invalid username or password.</span>`))
        if (client.odd?.mustChange) return send(res, 200, "text/html", html(`<form><input id="password-new" type="password"></form>`))
        res.writeHead(302, { Location: `${at.workspace}/enter?as=${clients.indexOf(client)}` }).end()
    })
    const site = createServer(async (req, res) => {
        const url = new URL(req.url!, at.workspace)
        const body = await read(req)
        const path = decodeURIComponent(url.pathname)
        requests.push({ method: req.method!, path: path + decodeURIComponent(url.search), body })
        const who = /who=(\d+)/.exec(req.headers.cookie ?? "")?.[1]
        const client = who === undefined ? undefined : clients[Number(who)]
        if (path === "/enter") return res.writeHead(302, { Location: "/workspace/dashboard", "Set-Cookie": `who=${url.searchParams.get("as")}; Path=/; HttpOnly` }).end()
        if (!client) return res.writeHead(302, { Location: `${at.signIn}/login` }).end()
        const odd = client.odd ?? {}
        const id = COMPANY + clients.indexOf(client)

        if (path === "/workspace/dashboard") {
            const links = odd.renew ? `<a href="https://subscription.example/subscription">تجديد</a>` : Array.from({ length: odd.companies ?? 1 }, (_, n) => `<a href="/workspace/company/${id + n * 1000}">الشركة</a>`).join("")
            return send(res, 200, "text/html", html(links, odd.silent ? "" : `fetch('/api/company-listing?page=1')`))
        }
        if (path === "/api/company-listing") {
            const others = Array.from({ length: (odd.companies ?? 1) - 1 }, (_, n) => ({ tax_id: String(900_000_000 + n), company_name: "أخرى" }))
            return json(res, { data: { items: [{ tax_id: odd.opens ?? client.taxNumber, company_name: client.name }, ...others] } })
        }
        // The page itself asks with a header of its own, which a request made outside it wouldn't have.
        if (path === `/workspace/company/${id}/payments`) return send(res, 200, "text/html", html("المدفوعات", `fetch('/api/company/${id}/payment?page=1&per_page=10', { headers: { 'X-From': 'page' } })`))
        if (path === `/api/company/${id}/payment`) {
            if (req.headers["x-from"] !== "page") return json(res, { status: { message: "unauthorised" } }, 401)
            const page = Number(url.searchParams.get("page")), per = client.perPage ?? 10, claims = client.claims ?? []
            const instead = page === 1 ? oddly(`claims${id}`, odd.claims) : page === 2 && odd.claimsPage2 !== undefined ? { body: odd.claimsPage2, status: 200 } : null
            if (instead) return json(res, instead.body, instead.status ?? 200)
            return json(res, { data: { pagination: { total_pages_count: String(Math.max(1, Math.ceil(claims.length / per))) }, items: claims.slice((page - 1) * per, page * per) } })
        }

        if (path === "/sap/app/index.html") {
            const bell = `fetch('/sap/opu/odata/SRV/$batch', { method: 'POST', body: '--b\\r\\n\\r\\nGET Accounts HTTP/1.1\\r\\n\\r\\n--b\\r\\n\\r\\nGET Notifications?$top=50 HTTP/1.1\\r\\n\\r\\n--b--' })`
            // What the real app might do as the bell is opened: it must never arrive.
            const marks = `fetch('/sap/opu/odata/SRV/$batch', { method: 'POST', body: '--b\\r\\nContent-Type: multipart/mixed; boundary=changeset_1\\r\\n\\r\\nMERGE Notifications(1) HTTP/1.1\\r\\n--b--' }); fetch('/sap/opu/odata/SRV/Notifications(1)', { method: 'PUT', body: '{}' })`
            const start = odd.bellAlone ? `fetch('/sap/opu/odata/SRV/Notifications')` : odd.bell === undefined ? bell : `fetch('/sap/opu/odata/SRV/$metadata')`
            return send(res, 200, "text/html", html(`<button id="shellNotificationButton" onclick="${odd.bell === "opened" ? `${bell};${marks}`.replace(/"/g, "&quot;") : ""}">الجرس</button>`, start))
        }
        if (path.startsWith("/sap/opu/odata/SRV/")) {
            if (odd.sapDown) return json(res, { error: {} }, 503)
            const what = path.slice("/sap/opu/odata/SRV/".length)
            if (what === "$metadata") return send(res, 200, "application/xml", "<edmx/>")
            if (req.method !== "GET" && (what !== "$batch" || /MERGE/.test(body))) { changes.push(`${req.method} ${what}`); return json(res, {}, 204) }
            const part = (inside: unknown) => `--r\r\nContent-Type: application/http\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(inside)}\r\n`
            const list = (rows: unknown[] = []) => ({ d: { results: rows } })
            const bellPart = (skip: number) => {
                const all = client.bell ?? [], per = odd.bellPerPart ?? all.length
                return { d: { results: all.slice(skip, skip + per), ...(all.length > skip + per ? { __next: `${at.odata}Notifications?$skiptoken=${skip + per}` } : {}) } }
            }
            if (what === "$batch") return send(res, 202, "multipart/mixed", `${part(list([{ AccountID: "70001" }]))}${part(bellPart(0))}--r--`)
            if (what === "Notifications") {
                const skip = Number(url.searchParams.get("$skiptoken") ?? 0)
                if (skip && odd.bellPart2) return json(res, { error: {} }, odd.bellPart2)
                // Asked for by the app with a header of its own; without that or $format, the service answers in XML.
                return skip && url.searchParams.get("$format") !== "json" ? send(res, 200, "application/atom+xml", "<feed/>") : json(res, bellPart(skip))
            }
            if (what === "Accounts") return json(res, list([{ AccountID: "70001" }]))
            if (what === "Accounts('70001')/Correspondences") {
                const instead = oddly(`letters${id}`, odd.letters)
                if (instead) return json(res, instead.body, instead.status ?? 200)
                // A long list comes in parts.
                const all = client.letters ?? [], skip = Number(url.searchParams.get("$skiptoken") ?? 0)
                return json(res, { d: { results: all.slice(skip, skip + 2), ...(all.length > skip + 2 ? { __next: `${at.odata}Accounts('70001')/Correspondences?$format=json&$skiptoken=${skip + 2}` } : {}) } })
            }
            if (what === "Accounts('70001')/AccountAlerts") return client.alerts ? json(res, list(client.alerts)) : json(res, { error: { code: "TRM_ESOA/040" } }, 400)
        }
        return json(res, {}, 404)
    })
    const listen = (server: typeof site) => new Promise<string>(resolve => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)))
    const at = {} as Addresses
    at.signIn = await listen(auth)
    at.workspace = await listen(site)
    at.sapApp = `${at.workspace}/sap/app/index.html#/home`
    at.odata = `${at.workspace}/sap/opu/odata/SRV/`
    return {
        at, requests, changes,
        signIns: () => requests.filter(request => request.path.startsWith("auth") && request.method === "POST").length,
        close: () => Promise.all([auth, site].map(server => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }))),
    }
}

export const claim = (over: Record<string, unknown> = {}) => ({
    tax_type: "ضريبة القيمة المضافة", payment_item: "أصل الضريبة", claim_number: "0012", claim_amount: "1250.50", due_amount: "250.50",
    claim_currency: "EGP", payment_status: "مسدد جزئيًا", tax_period_from: "2026-01-01", tax_period_to: "2026-01-31", claim_expire_date: "2027-02-28", ...over,
})
export const DELTA: FakeClient = {
    username: "delta.tax", password: " Pass<&\"1 ", taxNumber: "100200301", name: "شركة الدلتا للتوريدات",
    claims: [claim(), claim({ claim_number: "0013", payment_status: "غير مسدد", due_amount: "1250.50" })],
    letters: [{ DocumentID: "1", Description: "إخطار", CreatedDate: "/Date(1766448000000)/" }, { DocumentID: "2", Description: "إخطار ٢" }, { DocumentID: "3", Description: "إخطار ٣" }],
    alerts: [{ AlertID: "7", AlertTypeDescription: "إقرار متأخر", AlertSeverityID: "E", AlertText: "يرجى التقديم" }],
    bell: [{ NotificationID: "55", Title: "تم القبول", Text: "تم قبول الإقرار" }],
}

import { afterEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { networkOf } from "./network-lookup"
import { stripComments } from "./strip-comments"

/**
 * Whether a task's location came over a VPN (LATER_CHANGES_PLAN.md §7.83), as
 * proxycheck.io says: what it's sent, what's read of its answer, and that
 * neither the key nor an employee's network address is written down on the way.
 */
const tracker = vi.hoisted(() => ({ hidden: 0 }))
vi.mock("@sentry/nextjs", () => ({ suppressTracing: (run: () => unknown) => { tracker.hidden++; return run() } }))

describe("the lookup of a network", () => {
    const IP = "203.0.113.7"
    /** As proxycheck.io's own documents show a VPN's answer, cut to what's read. */
    const answer = (over: Record<string, any> = {}) => ({
        status: "ok",
        [IP]: {
            network: { asn: "AS60068", provider: "Datacamp Limited", type: "Hosting" },
            location: { country_name: "United Kingdom", country_code: "GB" },
            detections: { proxy: false, vpn: true, tor: false, hosting: true, anonymous: true, risk: 100 },
            operator: { name: "IVPN", url: "https://www.ivpn.net/" },
            ...over,
        },
        query_time: 5,
    })
    const ask = async (reply: () => Response | Promise<Response>, ip: string | null = IP) => {
        const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => reply())
        const logged = vi.spyOn(console, "error").mockImplementation(() => {})
        vi.stubGlobal("fetch", fetched)
        try {
            return { found: await networkOf(ip), fetched, log: JSON.stringify(logged.mock.calls) }
        } finally {
            vi.unstubAllGlobals()
            logged.mockRestore()
        }
    }
    afterEach(() => { vi.unstubAllEnvs() })

    it("sends no address to anyone until its key is set", async () => {
        for (const none of [undefined, "", "  "]) {
            vi.stubEnv("PROXYCHECK_API_KEY", none)
            const { found, fetched } = await ask(() => Response.json(answer()))
            expect(found).toBeNull()
            expect(fetched).not.toHaveBeenCalled()
        }
    })

    it("sends proxycheck.io the address and the key, and nothing else, out of the error tracker's sight", async () => {
        vi.stubEnv("PROXYCHECK_API_KEY", " made-up-key ")
        tracker.hidden = 0
        const { found, fetched } = await ask(() => Response.json(answer()))
        expect(found).toEqual({ vpn: true, provider: "Datacamp Limited", country: "GB", service: "IVPN" })
        expect(fetched).toHaveBeenCalledOnce()
        const [url, init] = fetched.mock.calls[0]
        expect(url).toBe(`https://proxycheck.io/v3/${IP}?key=made-up-key&tag=0`)
        expect(Object.keys(init).sort()).toEqual(["cache", "redirect", "signal"])
        expect(tracker.hidden).toBe(1)
        expect((await ask(() => Response.json(answer()), null)).fetched).not.toHaveBeenCalled()
    })

    it("reads an ordinary connection, one the service knows little of, and an IPv6 address written otherwise", async () => {
        vi.stubEnv("PROXYCHECK_API_KEY", "made-up-key")
        const plain = { network: { provider: "TE Data" }, location: { country_code: "EG" }, detections: { vpn: false }, operator: null }
        expect((await ask(() => Response.json(answer(plain)))).found).toEqual({ vpn: false, provider: "TE Data", country: "EG", service: null })
        const little = { network: { provider: "Unknown" }, location: null, detections: { vpn: true }, operator: null }
        expect((await ask(() => Response.json(answer(little)))).found).toEqual({ vpn: true, provider: null, country: null, service: null })
        expect((await ask(() => Response.json({ status: "warning", message: "Near the limit", "2001:db8::1": answer(plain)[IP] }), "2001:DB8:0::1")).found).toMatchObject({ vpn: false })
    })

    it("says it couldn't be checked when refused, unanswered or unreached, and writes down neither the key nor the address", async () => {
        vi.stubEnv("PROXYCHECK_API_KEY", "made-up-key")
        const wrong: [() => Response | Promise<Response>, string][] = [
            [() => Response.json({ status: "denied", message: `1,000 free queries exhausted by ${IP}` }, { status: 429 }), "PROXYCHECK_429"],
            [() => Response.json({ status: "error", message: "No valid IP" }), "PROXYCHECK_NO_ANSWER"],
            [() => Response.json(answer({ detections: { vpn: null } })), "PROXYCHECK_NO_ANSWER"],
            [() => Response.json(null), "PROXYCHECK_NO_ANSWER"],
            [() => new Response("<html>"), "SyntaxError"],
            [() => { throw new TypeError(`fetch failed: https://proxycheck.io/v3/${IP}?key=made-up-key`) }, "TypeError"],
        ]
        for (const [reply, name] of wrong) {
            const { found, log } = await ask(reply)
            expect(found, name).toEqual({ failed: true })
            expect(log).toContain(name)
            expect(log).not.toMatch(/made-up-key|203\.0\.113\.7/)
        }
    })

    it("has its key read on the server alone, and named on the privacy page", () => {
        const src = stripComments(readFileSync("lib/network-lookup.ts", "utf8"))
        expect(src).toContain("process.env.PROXYCHECK_API_KEY")
        // In the browser there'd be no keeping it: what reads the findings there takes only the types.
        expect(readFileSync("lib/task-location-flags.ts", "utf8")).toMatch(/^import type \{ NetworkFound \} from "\.\/network-lookup"$/m)
        const policy = readFileSync("app/(legal)/privacy/page.tsx", "utf8")
        expect(policy).toContain('<dt translate="no">proxycheck.io</dt>')
        expect(policy.replace(/\s+/g, " ")).toContain('We send the network address, and nothing else about you, to <span translate="no">proxycheck.io</span>')
    })
})

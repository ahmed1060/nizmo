import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { whyClosed } from "../src/edge"
import { PRIVATE, READABLE, SERVICE_SID } from "../src/protect"

const xml = readFileSync(join(__dirname, "..", "service", "nizmo-tax-agent-service.xml"), "utf8")
const inside = (tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1]

describe("the Windows service", () => {
    it("has an account of its own: Edge refuses to open for Local System", () => {
        expect(inside("domain")).toBe("NT SERVICE")
        expect(inside("user")).toBe(inside("id"))
    })

    it("is let into the agent's folders by the number Windows makes from its name", () => {
        const hash = createHash("sha1").update(Buffer.from(inside("id")!.toUpperCase(), "utf16le")).digest()
        expect(SERVICE_SID).toBe(`S-1-5-80-${[0, 4, 8, 12, 16].map(at => hash.readUInt32LE(at)).join("-")}`)
    })

    it("shares the agent's folders with administrators and Windows itself, and nobody else", () => {
        expect(PRIVATE).toBe(`D:P(A;OICI;FA;;;S-1-5-32-544)(A;OICI;FA;;;S-1-5-18)(A;OICI;FA;;;${SERVICE_SID})`)
    })

    it("lets anyone signed in read when it runs, and change nothing", () => {
        expect(READABLE).toBe(`${PRIVATE}(A;OICI;0x1200a9;;;S-1-5-11)`)
    })

    it("writes its own log where that account may", () => {
        expect(inside("logpath")).toBe("%BASE%\\logs")
    })
})

describe("why Edge closed", () => {
    it("keeps the number Edge closed with", () => {
        expect(whyClosed("browserType.launch: Target page, context or browser has been closed\nCall log:\n  - [pid=4120] <process did exit: exitCode=1002, signal=null>\n"))
            .toBe("browserType.launch: Target page, context or browser has been closed (Edge closed with 1002)")
    })

    it("is the first line when Edge never opened", () => {
        expect(whyClosed("browserType.launch: Chromium distribution 'msedge' is not found\nRun \"npx playwright install msedge\"")).toBe("browserType.launch: Chromium distribution 'msedge' is not found")
    })
})

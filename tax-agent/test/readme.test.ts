import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { COMMANDS } from "../src/main"

describe("the README", () => {
    it("types only commands the program has", () => {
        const readme = readFileSync("tax-agent/README.md", "utf8")
        // Windows may end its lines with \r\n.
        const typed = [...readme.matchAll(/nizmo-tax-agent\.exe ([^\r\n`|]+)/g)].map(match => match[1])
        expect(typed.length).toBeGreaterThan(8)
        for (const line of typed) expect(COMMANDS.some(command => line === command || line.startsWith(`${command} `)), line).toBe(true)
    })
})

import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import ts from "typescript"
import { AUDIT_ENTITY_TYPES } from "./audit-codes"
import { COMPANY_OF, companyOfEntry, onlyOne } from "./services/audit-company"

/**
 * Every audit entry names the company it's about, whoever did it
 * (LATER_CHANGES_PLAN.md §7.66, PR 4), so the audit log's company filter
 * finds a Super Admin's acts, and the system's, too. Read from the source,
 * as lib/audit-labels.test.ts reads the actions.
 */

/** No company's: Nizmo's own, set by a Super Admin for everyone. */
const PLATFORM = ["PACKAGE", "POLICY_TEMPLATE", "PUBLIC_HOLIDAY", "ROLE_TEMPLATE", "SUPER_ADMIN", "SYSTEM", "TERMINAL_BRAND"]
/** Written no more, and labelled for older entries. */
const RETIRED = ["ACCESS_REVIEW", "ROLE_CHANGE_REQUEST", "ROLE_REQUEST"]

function files(dir: string): string[] {
    return readdirSync(dir).flatMap(f => {
        const path = join(dir, f)
        if (statSync(path).isDirectory()) return f === "node_modules" || f === ".next" ? [] : files(path)
        return path.endsWith(".ts") && !path.includes(".test.") ? [path] : []
    })
}

type Call = { at: string; action: string; entity: string; options: string }
const logged: Call[] = [], created: { at: string; data: string }[] = []
for (const file of [...files("lib"), ...files("app")]) {
    const text = readFileSync(file, "utf8")
    if (!/\.log\(|auditLog\.create/.test(text)) continue
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node)) {
            const callee = node.expression.getText(source)
            const at = `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
            const arg = (i: number) => node.arguments[i]?.getText(source) ?? ""
            if (/(AuditLogService|this)\.log$/.test(callee) && node.arguments.length >= 3) logged.push({ at, action: arg(0), entity: arg(1), options: arg(3) })
            if (/auditLog\.create$/.test(callee) && !file.endsWith("audit-log.service.ts")) created.push({ at, data: arg(0) })
        }
        ts.forEachChild(node, visit)
    }
    visit(source)
}
const NAMES_IT = /\bcompanyId\b/
const typesIn = (code: string) => [...code.matchAll(/["']([A-Z][A-Z_]+)["']/g)].map(m => m[1])

describe("an audit entry's company", () => {
    it("is read from every place that writes one", () => {
        // A floor, so a change to how the code is read that finds nothing fails here.
        expect(logged.length).toBeGreaterThan(200)
        expect(created.length).toBeGreaterThan(15)
    })

    it("is named by every entry written straight to the table", () => {
        expect(created.filter(c => !NAMES_IT.test(c.data)).map(c => c.at)).toEqual([])
    })

    it("is named by the act, or found by what it's on, for every other", () => {
        const unknown = logged.filter(c => !NAMES_IT.test(c.options) && typesIn(c.entity).some(type => !COMPANY_OF[type] && !PLATFORM.includes(type)))
        expect(unknown.map(c => `${c.at} ${c.entity}`)).toEqual([])
    })

    it("is named by the act where it deletes the item, which is gone by the time it's looked for", () => {
        const deletes = logged.filter(c => /DELETE_/.test(c.action) && typesIn(c.entity).some(type => type !== "COMPANY" && !PLATFORM.includes(type)))
        expect(deletes.length).toBeGreaterThan(8)
        expect(deletes.filter(c => !NAMES_IT.test(c.options)).map(c => `${c.at} ${c.action}`)).toEqual([])
    })

    it("has a rule for every kind of item: found, always named, no company's, or written no more", () => {
        const named = new Set(logged.filter(c => NAMES_IT.test(c.options)).flatMap(c => typesIn(c.entity)))
        for (const c of created) for (const type of typesIn(c.data)) named.add(type)
        const without = AUDIT_ENTITY_TYPES.filter(type => !COMPANY_OF[type] && !PLATFORM.includes(type) && !RETIRED.includes(type) && !named.has(type))
        expect(without).toEqual([])
    })
})

describe("companyOfEntry", () => {
    const asked: string[] = []
    const found = (model: string, rows: Record<string, unknown>) => ({ findUnique: async ({ where }: { where: { id: string } }) => { asked.push(`${model} ${where.id}`); return rows[where.id] ?? null } })
    const db = {
        user: found("user", { e1: { companyId: "c1" }, lone: { companyId: null } }),
        task: found("task", { t2: { companyId: "c2" } }),
        dayOffRequest: found("dayOffRequest", { d2: { user: { companyId: "c2" } } }),
        clientRecord: found("clientRecord", { n2: { section: { client: { companyId: "c2" } } } }),
    } as unknown as Parameters<typeof companyOfEntry>[0]

    it("takes the one the act names, asking nothing", async () => {
        asked.length = 0
        expect(await companyOfEntry(db, { entityType: "TASK", entityId: "t2", details: { companyId: "c9" } })).toBe("c9")
        expect(asked).toEqual([])
    })

    it("finds the item's own, so a Super Admin's act is its company's", async () => {
        expect(await companyOfEntry(db, { entityType: "TASK", entityId: "t2" })).toBe("c2")
        expect(await companyOfEntry(db, { entityType: "DAY_OFF_REQUEST", entityId: "d2" })).toBe("c2")
        expect(await companyOfEntry(db, { entityType: "NOTE", entityId: "n2" })).toBe("c2")
        expect(await companyOfEntry(db, { entityType: "COMPANY", entityId: "gone" })).toBe("gone")
    })

    it("then that of whoever did it, and none where there's neither", async () => {
        expect(await companyOfEntry(db, { entityType: "TASK", entityId: "BULK", userId: "e1" })).toBe("c1")
        expect(await companyOfEntry(db, { entityType: "SYSTEM", entityId: "9F3A", userId: "e1" })).toBe("c1")
        expect(await companyOfEntry(db, { entityType: "SYSTEM", entityId: "default" })).toBeNull()
        expect(await companyOfEntry(db, { entityType: "USER", entityId: "lone" })).toBeNull()
        // A company changed on the item is a pair, not a company to name.
        expect(await companyOfEntry(db, { entityType: "USER", entityId: "e1", details: { companyId: { old: "c1", new: "c2" } } })).toBe("c1")
    })

    it("names an act on several items only where they're all one company's", () => {
        expect(onlyOne(["c1", "c1"])).toBe("c1")
        expect(onlyOne(["c1", "c2"])).toBeNull()
        expect(onlyOne([null])).toBeNull()
        expect(onlyOne([])).toBeNull()
    })
})

import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { basename, join } from "node:path"
import ts from "typescript"

/**
 * Every act that changes what Nizmo keeps writes an entry in the audit log
 * (LATER_CHANGES_PLAN.md §7.66, PR 6), so a new one can't be added without:
 * its entry, or a line below saying why it needs none.
 *
 * Read from the source. Each function in lib/ and app/ that writes to the
 * database writes an entry too, or only ever runs inside others that do: a
 * helper is its callers' act, and is followed up to each of them, so one
 * called from a new place with no entry fails here. A function with an entry
 * for one thing it does and none for another isn't caught: that's still for
 * its review.
 */

/** What no one does: Nizmo's own working tables, and what it works out again or sends. */
const WORKING_TABLES = [
    // Signing in, and asking too often.
    "rateLimit", "verificationCode", "openTab",
    // Its jobs, and what it tells people.
    "jobHeartbeat", "lockedModuleAttempt", "notification", "documentReminderEmail", "ratingLater", "companyReportCopy",
    // Terminals and phones talking to it.
    "attendanceAgentPendingToken", "attendanceChallenge", "terminalFirstContact", "attendanceRefusedScan", "checkInRefusal", "faceFrame", "taskLocationSign",
    // Worked out from punches and names, and worked out again as they change.
    "attendanceDay", "attendanceDiscrepancy", "nameSpelling",
    // Files waiting to be removed from storage.
    "removedRecordFile",
]

/** The functions that write something and need no entry, each with why. */
const NO_ENTRY: Record<string, string> = {
    // Its own record of who, when and what already.
    "AttendanceCheckInService.checkIn": "The punch is the record: whose, when, where and from which phone.",
    "attendance-ingest.service:store": "Punches as a terminal or an agent sent them, each kept as it came.",
    "app/(dashboard)/dashboard/tasks/[id]/page.tsx openAssignedTask": "A task opened by one of its people is in progress, as its status says.",
    // What a terminal, an agent or a phone says of itself as it calls.
    // What the office's tax server sent, whatever became of it: a client's claims changing is its own entry.
    "tax-server-receive.service:sentRow": "A number the tax server sent.",
    "tax-server-receive.service:noted": "What a run made of a client, which the next one writes over.",
    "tax-server-receive.service:keepTold": "What a run told staff of a client, which the next one writes over.",
    "tax-server-receive.service:finishRun": "When a run ended, and what it left.",
    "tax-notice.service:saveNotices": "What the Tax Authority sent, each line with the day it first came.",
    "tax-notice.service:forgetNotices": "Goes with a client's tax number, whose change is its own entry.",
    "TaxServerAlerts.heard": "Marks a tax server that called again.",
    "TaxServerAlerts.check": "Marks a silent tax server as told about.",
    "TaxServerService.authenticate": "When a tax server last called.",
    "AttendanceAgentService.authenticate": "When an agent last called, and the token it now uses.",
    "AttendanceDeviceService.heartbeat": "When an agent last called, and how it is.",
    "AttendanceIngestService.punches": "When an agent last sent punches, and how many wait on it.",
    "AttendanceIngestService.fromTerminal": "When a terminal last sent punches.",
    "AttendanceTerminalPushService.calledFromElsewhere": "Where a terminal last called from.",
    "AttendanceTerminalPushService.gotTo": "How far a terminal's punches were read.",
    "AttendanceTerminalPushService.receive": "When a terminal last called.",
    "TerminalFirstContactService.keep": "A terminal's first call to its new address.",
    "TerminalAlerts.raise": "Marks a silent terminal as told about.",
    "TerminalAlerts.clear": "Marks a terminal that called again.",
    "app/api/attendance/phone/push-token/route.ts POST": "Where a phone takes its notifications.",
    "PushService.flush": "Forgets a phone's address for notifications that no longer works.",
    "DeviceNoticeService.flush": "Forgets a browser nobody has opened Nizmo on for 30 days.",
    "DeviceNoticeService.forget": "Forgets a browser that gave up its notifications, or whose session was ended.",
    // One's own devices and what reaches them; the settings page lists them.
    "NoticeDeviceService.turnOn": "A browser its person turned notifications on in.",
    "NoticeDeviceService.seen": "When a browser with notifications on last opened Nizmo.",
    "NoticeDeviceService.remove": "A browser its person turned notifications off in.",
    "NoticeDeviceService.signedOut": "Stops notifications in a browser signed out of.",
    "NoticeDeviceService.choose": "Which of their notifications reach somebody's devices, and when.",
    // A face check's keys, made and given up by the phone; destroying them is the act of whoever withdrew or purged.
    "FaceKeyService.fetch": "A phone's key, made as it asks for one.",
    "FaceKeyService.acknowledgeDeletion": "A phone saying it deleted what it held.",
    "FaceKeyService.destroyForUser": "Nothing calls it.",
    // One's own screen.
    "client-notifications.service:setClientEmailPreference": "Which emails one of a client's people takes.",
    "CompanyReportService.setEmails": "Whether one's own company reports are emailed to them.",
    "UserService.updateLanguage": "One's own language.",
    "app/api/user/language/route.ts POST": "One's own language.",
    "app/api/portal/language/route.ts POST": "One's own language.",
    "app/api/user/theme/route.ts POST": "One's own theme.",
    "UserService.tabSeen": "When one was last seen.",
    // Marked as told, by the jobs that remind.
    "CheckInReminderService.remindCompany": "The day's reminder to check in, sent once.",
    "CompanyService.checkSubscriptionLifecycle": "Which subscription notices a company was sent.",
    "CompanyService.checkSubscriptions": "Which expiry reminders a payment was sent.",
    "ObligationService.remindDue": "An obligation's reminder, sent once.",
    "RecordService.checkExpiriesOn": "A record's reminders, each sent once.",
    // Worked out from what was decided elsewhere, with its entry there.
    "SalaryService.ensureRecordExists": "A month's salary record, opened at the salary in force.",
    "SalaryService.ensureRecordsThrough": "The same, for the months up to one.",
    "RoleService.forToken": "Reads what a person may do now. Only a company with no role at all, from before they were kept, gets its built-in ones on the way.",
    "SalaryHistoryService.recordFromChoice": "Nothing calls it.",
    "release.service:recordRelease": "Which version is live, for What's new.",
}

/** The functions that only write another's entry. */
const ENTRY_WRITERS = ["ChargeService.audit", "mfa.service:logged"]

const WRITE = /^(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)$/
/** A raw statement that writes, by its first words; one that only locks or reads isn't one. */
const RAW_WRITE = /\b(INSERT\s+INTO|DELETE\s+FROM|UPDATE\s+"?\w+"?(\s+(AS\s+)?\w+)?\s+SET)\b/i
const MODELS = new Set([...readFileSync("prisma/schema.prisma", "utf8").matchAll(/^model (\w+)/gm)].map(([, name]) => name[0].toLowerCase() + name.slice(1)))

type Unit = { key: string; writes: Set<string>; logs: boolean; byRoute?: boolean; uses: Set<string> }
const units = new Map<string, Unit>()

function files(dir: string): string[] {
    return readdirSync(dir).flatMap(f => {
        const path = join(dir, f)
        if (statSync(path).isDirectory()) return f === "node_modules" || f === ".next" ? [] : files(path)
        return /\.tsx?$/.test(path) && !path.includes(".test.") ? [path] : []
    })
}

/** What's written on, without a cast or brackets around it. */
const bare = (n: ts.Expression): ts.Expression => ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) ? bare(n.expression) : n
const moduleName = (path: string) => basename(path).replace(/\.tsx?$/, "")

/** Reads a file's functions: a class's by `Class.method`, a route's by its path, any other by `file:name`. */
function read(file: string) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    // Where each imported name is from, imported at the top or as it's needed.
    const imported = new Map<string, { module: string; name: string }>()
    const findImports = (node: ts.Node) => {
        if (ts.isImportDeclaration(node) && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) {
            const from = moduleName((node.moduleSpecifier as ts.StringLiteral).text)
            for (const e of node.importClause.namedBindings.elements) imported.set(e.name.text, { module: from, name: (e.propertyName ?? e.name).text })
        }
        if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer) {
            const from = /import\(["']([^"']+)["']\)/.exec(node.initializer.getText(source))
            if (from) for (const e of node.name.elements) if (ts.isIdentifier(e.name)) imported.set(e.name.text, { module: moduleName(from[1]), name: (e.propertyName ?? e.name).getText(source) })
        }
        ts.forEachChild(node, findImports)
    }
    findImports(source)

    const add = (key: string, node: ts.Node, inClass?: string) => {
        const unit = units.get(key) ?? { key, writes: new Set<string>(), logs: false, uses: new Set<string>() }
        units.set(key, unit)
        const visit = (n: ts.Node) => {
            if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
                const on = bare(n.expression.expression), method = n.expression.name.text
                const model = ts.isPropertyAccessExpression(on) ? on.name.text : ""
                if (model === "auditLog" ? method.startsWith("create") : /(AuditLogService|this)\.log$/.test(n.expression.getText(source))) unit.logs = true
                else if (WRITE.test(method) && MODELS.has(model) && !WORKING_TABLES.includes(model)) unit.writes.add(model)
                if (/RawUnsafe$/.test(method) && RAW_WRITE.test(n.getText(source))) unit.writes.add("raw")
            }
            if (ts.isTaggedTemplateExpression(n) && /Raw$/.test(n.tag.getText(source)) && RAW_WRITE.test(n.template.getText(source))) unit.writes.add("raw")
            // A route's own entry, which withStandardHandler writes.
            if (ts.isPropertyAssignment(n) && n.name.getText(source) === "audit" && file.endsWith("route.ts")) unit.logs = unit.byRoute = true
            if (ts.isPropertyAccessExpression(n)) {
                const on = n.expression.getText(source)
                if (on === "this" && inClass) unit.uses.add(`${inClass}.${n.name.text}`)
                else if (/^[A-Z]\w*$/.test(on)) unit.uses.add(`${imported.get(on)?.name ?? on}.${n.name.text}`)
            }
            if (ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) {
                const from = imported.get(n.text)
                unit.uses.add(from ? `${from.module}:${from.name}` : `${moduleName(file)}:${n.text}`)
            }
            ts.forEachChild(n, visit)
        }
        visit(node)
    }
    const named = (name: string) => /(route|page|layout)\.tsx?$/.test(file) ? `${file} ${name}` : `${moduleName(file)}:${name}`
    for (const statement of source.statements) {
        if (ts.isClassDeclaration(statement)) for (const member of statement.members) { if (member.name) add(`${statement.name!.text}.${member.name.getText(source)}`, member, statement.name!.text) }
        else if (ts.isFunctionDeclaration(statement)) add(named(statement.name?.text ?? "default"), statement)
        else if (ts.isVariableStatement(statement)) for (const declared of statement.declarationList.declarations) add(named(declared.name.getText(source)), declared)
    }
}
for (const file of [...files("lib"), ...files("app"), ...files("components")]) read(file)
// A page's own functions are used by the name of its file.
for (const unit of units.values()) unit.uses = new Set([...unit.uses].flatMap(use => {
    const file = / /.test(unit.key) ? unit.key.slice(0, unit.key.lastIndexOf(" ")) : null
    const [from, name] = use.split(":")
    return file && name && from === moduleName(file) ? [use, `${file} ${name}`] : [use]
}))

const callers = new Map<string, string[]>()
for (const unit of units.values()) for (const use of unit.uses) if (use !== unit.key && units.has(use)) callers.set(use, [...(callers.get(use) ?? []), unit.key])

/** Writes its entry, or has one of ENTRY_WRITERS write it. */
const logs = (key: string) => units.get(key)!.logs || ENTRY_WRITERS.some(writer => units.get(key)!.uses.has(writer))

/** Its own entry, or that of every function it runs in; an excused one's helpers are excused with it. */
function covered(key: string, seen: readonly string[] = []): boolean {
    if (key in NO_ENTRY || logs(key)) return true
    if (seen.includes(key)) return true
    const from = callers.get(key) ?? []
    return from.length > 0 && from.every(caller => covered(caller, [...seen, key]))
}

describe("the audit log's entries", () => {
    const writing = [...units.values()].filter(unit => unit.writes.size > 0)

    it("are looked for in everything that writes", () => {
        // A floor, so a change to how the code is read that finds nothing fails here.
        expect(units.size).toBeGreaterThan(3000)
        expect(writing.length).toBeGreaterThan(250)
        expect(writing.filter(unit => unit.logs).length).toBeGreaterThan(180)
        expect(units.get("TaskService.delete")?.logs).toBe(true)
        expect([...callers.get("obligation.service:makeRepeat")!].sort()).toEqual(["ObligationService.processRecurrentObligations", "OwnerService.set"])
        expect(WORKING_TABLES.filter(table => !MODELS.has(table))).toEqual([])
    })

    it("are written by every function that changes something, or by all that it runs in", () => {
        // Not one of these? Give the act its entry (AuditLogService.log), or say above why it needs none.
        expect(writing.filter(unit => !covered(unit.key)).map(unit => `${unit.key} writes ${[...unit.writes].join(", ")}`)).toEqual([])
    })

    it("are one for each act: a route adds none where its service writes it", () => {
        const twice = [...units.values()].filter(unit => unit.byRoute)
            .flatMap(route => [...route.uses].filter(use => use !== route.key && !use.startsWith("AuditLogService.") && use !== "api-utils:withStandardHandler" && units.get(use)?.logs).map(use => `${route.key} and ${use}`))
        expect(twice).toEqual([])
    })

    it("would be missed for a new act, or a helper called from a new place", () => {
        const act = (key: string, logs: boolean, uses: string[] = []): [string, Unit] => [key, { key, logs, writes: new Set(["task"]), uses: new Set(uses) }]
        for (const [key, unit] of [act("New.act", false), act("New.logged", true), act("New.helper", false)]) units.set(key, unit)
        expect(covered("New.act")).toBe(false)
        expect(covered("New.logged")).toBe(true)
        callers.set("New.helper", ["New.logged"])
        expect(covered("New.helper")).toBe(true)
        callers.set("New.helper", ["New.logged", "New.act"])
        expect(covered("New.helper")).toBe(false)
    })

    it("are excused only where one would be missing", () => {
        expect(Object.keys(NO_ENTRY).filter(key => !units.has(key) || units.get(key)!.logs)).toEqual([])
        expect(ENTRY_WRITERS.filter(key => !units.get(key)?.logs || units.get(key)!.writes.size > 0)).toEqual([])
    })
})

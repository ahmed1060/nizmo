import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { knownRefusal } from "@/lib/api-errors"
import { calendarDateStr } from "@/lib/time"
import { can, type Actor } from "@/lib/permissions/can"
import { taxNumberKey } from "@/lib/tax-number"
import { clientShown, refuseTakenTaxNumber, savingTaxNumber } from "@/lib/services/client.service"
import { passwordTaken, problemsOf, readClaims, readNotices, SECTION_FIELD, SECTIONS, type ClientSent, type RunEnd, type RunProblem, type RunSent, type SentClient } from "@/lib/tax-server/received"
import { changesOf } from "@/lib/audit-changes"
import type { AuthenticatedTaxServer } from "@/lib/services/tax-server.service"
import { dateOf, heldSource, replaceClaims } from "@/lib/services/tax-claim.service"
import { sendTaxUpdateEmails, TAX_EMAILS_WITHIN_MS, taxEmailPlan, type TaxEmailPlan } from "@/lib/services/tax-update-email.service"
import { tellPositionUpdated } from "@/lib/services/client-notifications.service"
import { saveNotices, tellClient, type ShownNotice } from "@/lib/services/tax-notice.service"
import { AUTOMATIC_COLUMNS, automaticOf } from "@/lib/tax-notice-settings"
import type { NoticeKind } from "@/lib/tax-notices"
import { TaxServerAlerts, toldInRun } from "@/lib/services/tax-server-alerts"
import { AuditLogService } from "@/lib/services/audit-log.service"
import { seesClient } from "@/lib/services/client-visibility"

/**
 * What the office's tax server sends, saved (TAX_SERVER_BUILD_PLAN.md, Tasks
 * 6 and 7): a run's clients, then its end. The company
 * is the server's own, and a client is found by its tax number alone.
 *
 * Whatever wasn't read whole leaves what was there before: a client's people
 * see yesterday's figures, never half of today's.
 */

type Tx = Prisma.TransactionClient
type Server = Pick<AuthenticatedTaxServer, "id" | "companyId" | "timeZone">
/** saved: it's the client's now. refused: something in it isn't right. kept: left as it was, on purpose or for want of an answer. */
export type SectionResult = "saved" | "refused" | "kept"
type SectionResults = Partial<Record<(typeof SECTION_FIELD)[keyof typeof SECTION_FIELD], SectionResult>>

/** Whoever the update email is from: no one to reply to, as from the Super Admin's own upload. */
const NOBODY: Actor = { role: null }

const LIMITS = { maxWait: 10_000, timeout: 30_000 }

/** The number as the server last sent it, held until the save is made; and as it was before. */
async function sentRow(tx: Tx, companyId: string, sent: SentClient, runId: string, now: Date) {
    await tx.$executeRaw`INSERT INTO "TaxServerClient"("companyId", "taxNumberKey", "taxNumber", name, "lastRunId", "lastSentAt")
        VALUES (${companyId}, ${sent.key}, ${sent.taxNumber}, ${sent.name}, '', ${now}) ON CONFLICT DO NOTHING`
    await tx.$queryRaw`SELECT 1 FROM "TaxServerClient" WHERE "companyId" = ${companyId} AND "taxNumberKey" = ${sent.key} FOR UPDATE`
    const where = { companyId_taxNumberKey: { companyId, taxNumberKey: sent.key } }
    const was = await tx.taxServerClient.findUniqueOrThrow({ where })
    return { where, was }
}

/**
 * What a run made of a client: its problems, whether the portal takes its
 * password, and the claim staff are told of. What was wrong with a section
 * that `unsent` names still stands. Returns it as it was.
 */
async function noted(tx: Tx, companyId: string, sent: SentClient, runId: string, found: RunProblem[], codes: (RunProblem["code"] | "OK")[], client: { id: string; name: string } | null, now: Date, { unsent = [], claimTold }: { unsent?: RunProblem["section"][]; claimTold?: string | null } = {}) {
    const { where, was } = await sentRow(tx, companyId, sent, runId, now)
    const problems = [...problemsOf(was.problems).filter(problem => unsent.includes(problem.section)), ...found]
    const taken = passwordTaken(codes)
    const passwordRefusedAt = taken === null ? was.passwordRefusedAt : taken ? null : was.passwordRefusedAt ?? now
    await tx.taxServerClient.update({ where, data: { taxNumber: sent.taxNumber, name: sent.name, lastRunId: runId, lastSentAt: now, problems, passwordRefusedAt, claimTold } })
    if (client && taken === true) await TaxServerAlerts.passwordOver(tx, [client.id])
    // Raised once: whoever has it isn't told again.
    if (client && taken === false) await TaxServerAlerts.passwordRefused(tx, { ...client, companyId })
    return was
}

/** Nothing is taken where the company's claims come from uploaded files. Held, so a change of it waits. */
async function fromServer(tx: Tx, companyId: string) {
    if (await heldSource(tx, companyId) !== "OFFICE_SERVER") throw new Error("TAX_FROM_BOOKMARK")
}

/** Nor from a server revoked since its token was checked: what it raised would have no one to clear it. */
const stillPaired = (rows: { revokedAt: Date | null }[]) => { if (!rows.length || rows[0].revokedAt) throw new Error("TAX_SERVER_REVOKED") }

export async function receiveClient(server: Server, sent: ClientSent, now: Date, origin: string, sendBy = Date.now() + TAX_EMAILS_WITHIN_MS): Promise<{ matched: boolean; sections: SectionResults }> {
    const { companyId } = server
    const today = calendarDateStr(now, server.timeZone)
    // Figures from a day that hasn't come: the computer's clock is wrong, or it isn't this taxpayer's.
    if (sent.readOn > today) throw new Error("TAX_DAY_AHEAD")

    const { result, email } = await prisma.$transaction(async tx => {
        // Held first, as an upload and archiving hold it. One query after another: a transaction has one connection.
        const [client] = await tx.$queryRaw<{ id: string; name: string; archivedAt: Date | null }[]>`
            SELECT id, name, "archivedAt" FROM "Client" WHERE "companyId" = ${companyId} AND "taxNumberKey" = ${sent.key} FOR UPDATE`
        await fromServer(tx, companyId)
        stillPaired(await tx.$queryRaw`SELECT "revokedAt" FROM "TaxServer" WHERE id = ${server.id} FOR SHARE`)

        const sections: SectionResults = {}
        const problems: RunProblem[] = []
        const codes: (RunProblem["code"] | "OK")[] = []
        const inUse = !!client && !client.archivedAt
        let email: { plan: TaxEmailPlan; clientId: string } | null = null
        // New since the last run, of each kind, for whoever looks after the client.
        const news: Partial<Record<NoticeKind, number>> = {}
        // And what the client's people start to see. The company is held, so a change of its choices waits.
        const automatic = automaticOf(await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: AUTOMATIC_COLUMNS }))
        const shown: ShownNotice[] = []
        // Undefined where the claims weren't read, null where they were.
        let badClaim: RunProblem | null | undefined
        for (const section of SECTIONS) {
            const part = sent.sections[section]
            if (!part) continue
            if (!part.ok) {
                problems.push({ section, code: part.error })
                codes.push(part.error)
                sections[SECTION_FIELD[section]] = "kept"
                continue
            }
            // The portal answered, so it took the password, whatever is wrong in what it said.
            codes.push("OK")
            sections[SECTION_FIELD[section]] = "kept"
            if (section === "CLAIMS") {
                const read = readClaims(part.items)
                if ("refused" in read) {
                    badClaim = { section, ...read.refused }
                    problems.push(badClaim)
                    sections[SECTION_FIELD[section]] = "refused"
                    continue
                }
                badClaim = null
                if (inUse) {
                    const saved = await saveClaims(tx, server, client, sent, read.claims, now, today)
                    if (saved) {
                        sections[SECTION_FIELD[section]] = "saved"
                        email = saved.email && { plan: saved.email, clientId: client.id }
                    }
                }
                continue
            }
            const read = readNotices(section, part.items)
            if ("refused" in read) {
                problems.push({ section, code: "UNREADABLE" })
                sections[SECTION_FIELD[section]] = "refused"
            } else if (inUse) {
                const saved = await saveNotices(tx, { id: client.id, companyId }, section, read.notices, sent.readOn, now, automatic[section])
                if (saved) shown.push(...saved.shown)
                if (saved) sections[SECTION_FIELD[section]] = "saved"
                // A client's first list can be years old: none of it is news.
                if (saved?.added && !saved.first) news[section] = saved.added
            }
        }
        // The same claim fails every day until someone puts it right: told once.
        const told = badClaim && `${badClaim.code} ${badClaim.claim ?? ""}`
        const unsent = SECTIONS.filter(section => !sent.sections[section])
        const was = await noted(tx, companyId, sent, sent.runId, problems, codes, inUse ? client : null, now, { unsent, claimTold: inUse ? told : undefined })
        if (inUse) {
            const runTold = await TaxServerAlerts.fromRun(tx, { id: client.id, name: client.name, companyId }, sent.runId, { news, badClaim: badClaim && told !== was.claimTold ? badClaim : null }, was.runTold)
            const toClient = await tellClient(tx, { id: client.id, companyId }, shown, toldInRun(was.runTold, sent.runId)?.client)
            if (runTold) await keepTold(tx, companyId, sent.key, { ...runTold, ...(toClient ? { client: toClient } : {}) })
        }
        return { result: { matched: !!client, sections }, email }
    }, LIMITS)

    // Saved, and only then sent: an email never tells of claims that weren't kept.
    if (email?.plan.state === "send") await sendTaxUpdateEmails(email.plan, NOBODY, email.clientId, origin, sendBy)
    return result
}

/** What became of a client in a run. An error is of it alone: SERVER_ERROR may be sent again, the others are as wrong the next time. */
export type ClientAnswer = { matched: boolean; sections: SectionResults } | { error: "INVALID_BODY" | "TOO_MANY_ITEMS" | "SERVER_ERROR" }
/** How long clients are begun for: the route stops at a minute, and the last one's emails have until TAX_EMAILS_WITHIN_MS. */
export const CLIENTS_WITHIN_MS = 25_000

/**
 * A run's clients, one after another, then its end where it's sent with
 * them. As many as there's time for: `clients` answers them in order, and the
 * ones past its last are sent again. Nothing ends until each is answered for.
 */
export async function receiveRun(server: Server, run: RunSent, origin: string, began = Date.now()): Promise<{ clients: ClientAnswer[]; ended: boolean; unfinished: number; notMatched: number }> {
    // Before any is saved, as one is refused: the computer's clock is wrong for all of them.
    const today = calendarDateStr(new Date(), server.timeZone)
    if (run.clients.some(client => "readOn" in client && client.readOn > today)) throw new Error("TAX_DAY_AHEAD")

    const clients: ClientAnswer[] = []
    for (const client of run.clients) {
        if (clients.length && Date.now() - began >= CLIENTS_WITHIN_MS) break
        if ("problem" in client) {
            clients.push({ error: client.problem === "too_many" ? "TOO_MANY_ITEMS" : "INVALID_BODY" })
            continue
        }
        try {
            clients.push(await receiveClient(server, client, new Date(), origin, began + TAX_EMAILS_WITHIN_MS))
        } catch (error) {
            // Of the server or its company, so of every client.
            if (knownRefusal(error)) throw error
            console.error("Tax server client error:", error)
            await AuditLogService.logSystemError({ error, route: "/api/tax-server/runs", method: "POST", extra: { taxServerId: server.id } })
            clients.push({ error: "SERVER_ERROR" })
        }
    }
    const answered = clients.length === run.clients.length && !clients.some(client => "error" in client)
    if (!run.failed || !answered) return { clients, ended: false, unfinished: 0, notMatched: 0 }
    const end = await finishRun(server, { runId: run.runId, failed: run.failed, ...(run.more ? { more: true } : {}) }, new Date())
    return { clients, ended: !run.more, ...end }
}

/** What a run has told of a client, for its next request to add to. */
const keepTold = (tx: Tx, companyId: string, taxNumberKey: string, runTold: Prisma.InputJsonValue) =>
    tx.taxServerClient.update({ where: { companyId_taxNumberKey: { companyId, taxNumberKey } }, data: { runTold } })

/** The client's claims, all of them, as an upload saves them. Null where what's there is newer. */
async function saveClaims(tx: Tx, server: Server, client: { id: string; name: string }, sent: ClientSent, claims: Parameters<typeof replaceClaims>[2], now: Date, today: string): Promise<{ email: TaxEmailPlan | null } | null> {
    const of = { id: client.id, companyId: server.companyId }
    const was = await tx.clientTaxPosition.findUnique({ where: { clientId: client.id }, select: { asOf: true, emailedOn: true, fromServer: true } })
    const readOn = dateOf(sent.readOn)
    if (was && was.asOf > readOn) return null
    const section = { clientId_kind: { clientId: client.id, kind: "CLAIMS" as const } }
    // The first time a client's figures arrive from the server is quiet: they aren't news.
    const first = !await tx.clientTaxSection.findUnique({ where: section, select: { kind: true } })
    const counts = await replaceClaims(tx, of, claims)
    const changed = counts.added + counts.changed + counts.gone > 0

    // The same request again, its answer lost on the way: nothing moves.
    const before = await tx.taxServerClient.findUnique({ where: { companyId_taxNumberKey: { companyId: server.companyId, taxNumberKey: sent.key } }, select: { lastRunId: true } })
    if (!changed && was?.fromServer && before?.lastRunId === sent.runId && +was.asOf === +readOn) return { email: null }

    const news = changed && !first
    const email = news ? await taxEmailPlan(tx, { ...of, name: client.name }, was?.emailedOn ?? null, today, sent.readOn) : null
    const kept = {
        asOf: readOn, uploadedById: null, uploadedByName: null, uploadedAt: now, fromServer: true,
        // The day they were last emailed, the company's: one email a day however many times it's sent.
        ...(email?.state === "send" ? { emailedOn: dateOf(today) } : {}),
    }
    await tx.clientTaxPosition.upsert({
        where: { clientId: client.id },
        create: { clientId: client.id, companyId: server.companyId, ...kept },
        // Counted, so a file being checked as the source is changed back is checked against these.
        update: { ...kept, uploads: { increment: 1 } },
    })
    await tx.clientTaxSection.upsert({ where: section, create: { clientId: client.id, companyId: server.companyId, kind: "CLAIMS", readOn }, update: { readOn } })
    if (news) await tellPositionUpdated(tx, { clientId: client.id, companyId: server.companyId }, today, now, changed)
    // Every day's run would be an entry for each client: only what changed is one.
    if (changed || first) {
        await AuditLogService.log("UPDATE_TAX_POSITION", "VENDOR", client.id, {
            tx, companyId: server.companyId,
            details: {
                name: client.name, taxClaimsSource: "OFFICE_SERVER", asOf: sent.readOn,
                added: counts.added, changed: counts.changed, removed: counts.gone, claims: claims.length,
                ...(email?.state === "send" ? { emailed: email.people.length } : {}),
            },
        })
    }
    return { email }
}

/**
 * A run's end. A run is every client on the server: each was sent, or is in
 * `failed` for having failed whole. What an earlier run said of one that was
 * neither no longer stands, since the office took it off the server. With
 * more of `failed` still to come, these are noted and nothing is ended.
 */
export async function finishRun(server: Server, run: RunEnd, now: Date): Promise<{ unfinished: number; notMatched: number }> {
    const { companyId } = server
    return prisma.$transaction(async tx => {
        // Held first, as for one client: archiving one or changing its number clears its alert, so either waits or is seen here.
        const clients = await tx.$queryRaw<{ id: string; name: string; taxNumberKey: string; archivedAt: Date | null }[]>`
            SELECT id, name, "taxNumberKey", "archivedAt" FROM "Client" WHERE "companyId" = ${companyId} AND "taxNumberKey" IS NOT NULL ORDER BY id FOR SHARE`
        await fromServer(tx, companyId)
        stillPaired(await tx.$queryRaw`SELECT "revokedAt" FROM "TaxServer" WHERE id = ${server.id} FOR NO KEY UPDATE`)
        const byKey = new Map(clients.map(client => [client.taxNumberKey, client]))
        const inUse = (key: string) => { const client = byKey.get(key); return client && !client.archivedAt ? client : null }

        // In one order, so two runs' ends can't wait on each other.
        for (const failed of [...run.failed].sort((a, b) => (a.key < b.key ? -1 : 1))) {
            await noted(tx, companyId, failed, run.runId, [{ section: "ALL", code: failed.error }], [failed.error], inUse(failed.key), now)
        }
        if (run.more) return { unfinished: 0, notMatched: 0 }

        const gone = { companyId, lastRunId: { not: run.runId } }
        const refused = await tx.taxServerClient.findMany({ where: { ...gone, passwordRefusedAt: { not: null } }, select: { taxNumberKey: true } })
        await tx.taxServerClient.updateMany({ where: gone, data: { problems: [], passwordRefusedAt: null, claimTold: null } })
        await TaxServerAlerts.passwordOver(tx, refused.flatMap(row => byKey.get(row.taxNumberKey)?.id ?? []))

        const rows = await tx.taxServerClient.findMany({ where: { companyId, lastRunId: run.runId } })
        const strangers = rows.filter(row => !byKey.has(row.taxNumberKey))
        const untold = strangers.filter(row => !row.notMatchedToldAt)
        if (untold.length) {
            await TaxServerAlerts.notMatched(tx, companyId, untold.length)
            await tx.taxServerClient.updateMany({ where: { companyId, taxNumberKey: { in: untold.map(row => row.taxNumberKey) } }, data: { notMatchedToldAt: now } })
        }
        const unfinished = rows.filter(row => inUse(row.taxNumberKey) && problemsOf(row.problems).length).length
        await tx.taxServer.updateMany({ where: { id: server.id }, data: { lastRunId: run.runId, lastRunAt: now, lastRunFailed: unfinished } })
        return { unfinished, notMatched: strangers.length }
    }, LIMITS)
}

/** Which client a number is: saved on the client, and the next run brings its figures. */
export async function matchClient(user: Actor, companyId: string, body: { taxNumber: string; clientId: string }): Promise<{ client: { id: string; name: string } }> {
    if (!can(user, "tax.manage", { companyId })) throw new Error("TAX_MANAGE_REQUIRED")
    const key = taxNumberKey(body.taxNumber)
    const sent = key ? await prisma.taxServerClient.findUnique({ where: { companyId_taxNumberKey: { companyId, taxNumberKey: key } }, select: { taxNumber: true } }) : null
    if (!sent) throw new Error("TAX_NUMBER_NOT_SENT")
    return savingTaxNumber(() => prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "Client" WHERE id = ${body.clientId} FOR NO KEY UPDATE`
        const was = await tx.client.findUnique({ where: { id: body.clientId } })
        if (!was || was.companyId !== companyId || !await seesClient(user, { clientId: was.id, companyId: was.companyId }, tx)) throw new Error("CLIENT_NOT_FOUND")
        if (was.archivedAt) throw new Error("CLIENT_ARCHIVED")
        // Its own number is changed on the client, by whoever may edit it.
        if (was.taxNumberKey && was.taxNumberKey !== key) throw new Error("CLIENT_HAS_TAX_NUMBER")
        await refuseTakenTaxNumber(tx, user, companyId, sent.taxNumber, was.id)
        if (!was.taxNumberKey) {
            const saved = await tx.client.update({ where: { id: was.id }, data: { taxNumber: sent.taxNumber, taxNumberKey: key } })
            const superAdmin = user.role === "SUPER_ADMIN"
            await AuditLogService.log("UPDATE_VENDOR", "VENDOR", was.id, {
                tx, userId: superAdmin ? null : user.id ?? null, superAdminId: superAdmin ? user.id ?? null : null, ...changesOf(clientShown(was), clientShown(saved)),
            })
        }
        return { client: { id: was.id, name: was.name } }
    }), user, companyId, sent.taxNumber, body.clientId)
}

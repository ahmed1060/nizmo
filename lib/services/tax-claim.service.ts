import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { can, type Actor } from "@/lib/permissions/can"
import { filterTimeZone } from "@/lib/services/filter-zone"
import { calendarDateStr } from "@/lib/time"
import { resolveTimeZone } from "@/lib/timezone"
import { cents } from "@/lib/task-costs"
import type { Paging } from "@/lib/pagination"
import { daysLate, figuresAge, type TaxPosition } from "@/lib/tax-claims"
import { summarise, type PortalTaxPosition } from "@/lib/portal-tax"
import type { StaffTaxStatement } from "@/lib/tax-statement"
import { compareClaims, fileNamesClient, namedCompany, sentUpload, type ClaimDraft, type TaxClaimsNow, type TaxUploadSaved } from "@/lib/tax-file"
import { sendTaxUpdateEmails, taxEmailPlan, TAX_EMAILS_WITHIN_MS } from "@/lib/services/tax-update-email.service"
import { tellPositionUpdated } from "@/lib/services/client-notifications.service"
import { PRODUCTION_ORIGIN } from "@/lib/app-origin"
import { seesClient } from "@/lib/services/client-visibility"

/** A date column's day, as it was written. */
const dayOf = (date: Date) => date.toISOString().slice(0, 10)
/** A day as a date column keeps it. */
export const dateOf = (day: string) => new Date(`${day}T00:00:00Z`)

/** What's kept of a claim (CLIENT_PORTAL_PLAN.md §3.1). */
const KEPT = {
    claimNumber: true, item: true, taxType: true, registrationType: true, originalAmount: true, paidAmount: true, remainingAmount: true,
    currency: true, status: true, periodStart: true, periodEnd: true, dueDate: true,
} as const
type KeptRow = {
    claimNumber: string; item: string; taxType: string | null; registrationType: string | null
    originalAmount: unknown; paidAmount: unknown; remainingAmount: unknown
    currency: string | null; status: string | null; periodStart: Date | null; periodEnd: Date | null; dueDate: Date
}

/** A claim's row as a file would give the claim: its amounts numbers, its days days. */
const draftOf = (row: KeptRow): ClaimDraft => ({
    claimNumber: row.claimNumber,
    item: row.item,
    taxType: row.taxType,
    registrationType: row.registrationType,
    originalAmount: Number(row.originalAmount),
    paidAmount: Number(row.paidAmount),
    remainingAmount: Number(row.remainingAmount),
    currency: row.currency,
    status: row.status,
    periodStart: row.periodStart && dayOf(row.periodStart),
    periodEnd: row.periodEnd && dayOf(row.periodEnd),
    dueDate: dayOf(row.dueDate),
})

/**
 * A client's tax position, for the company's people (CLIENT_PORTAL_PLAN.md
 * §3.5): the day its figures are from and who uploaded the portal's file,
 * what all its open claims come to, and a page of them, the longest overdue
 * first.
 *
 * Late is counted here, in the days of the client's own company (§3.4), so
 * every screen agrees, wherever its reader is. Read from the client's own
 * company, so a Super Admin gets any client's; another company's, and one
 * they don't see, reads as not there, whatever the address says.
 */
export async function taxPositionOf(user: Actor, clientId: string | null | undefined, paging: Paging, now: Date = new Date()): Promise<TaxPosition> {
    if (!clientId) throw new Error("TAX_CLIENT_REQUIRED")
    if (!can(user, "tax.view")) throw new Error("TAX_VIEW_REQUIRED")
    const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, name: true, companyId: true, archivedAt: true, taxNumberKey: true, company: { select: { taxClaimsSource: true } } } })
    if (!client || (user.role !== "SUPER_ADMIN" && client.companyId !== user.companyId) || !await seesClient(user, { clientId: client.id, companyId: client.companyId })) throw new Error("CLIENT_NOT_FOUND")
    const refused = client.taxNumberKey && !client.archivedAt && client.company.taxClaimsSource === "OFFICE_SERVER"
        ? await prisma.taxServerClient.findUnique({ where: { companyId_taxNumberKey: { companyId: client.companyId, taxNumberKey: client.taxNumberKey } }, select: { passwordRefusedAt: true } })
        : null

    const timeZone = await filterTimeZone(client.companyId)
    const today = calendarDateStr(now, timeZone)
    const its = { clientId: client.id }
    // Its last day to pay has passed. Every claim kept has something left to pay (§3.2).
    const late = { ...its, dueDate: { lt: new Date(`${today}T00:00:00Z`) } }

    const [position, rows, sums, lateCount, notices] = await Promise.all([
        prisma.clientTaxPosition.findUnique({ where: { clientId: client.id }, select: { asOf: true, uploadedAt: true, uploadedByName: true, fromServer: true } }),
        prisma.taxClaim.findMany({
            where: its,
            select: { id: true, ...KEPT },
            orderBy: [{ dueDate: "asc" }, { claimNumber: "asc" }, { id: "asc" }],
            skip: paging.skip,
            take: paging.limit,
        }),
        prisma.taxClaim.aggregate({ where: its, _sum: { originalAmount: true, paidAmount: true, remainingAmount: true }, _count: true }),
        prisma.taxClaim.count({ where: late }),
        prisma.taxNotice.findFirst({ where: its, select: { id: true } }),
    ])
    const total = sums._count
    const sum = (amount: unknown) => cents(Number(amount ?? 0))

    return {
        client: { id: client.id, name: client.name, archived: !!client.archivedAt },
        today,
        source: client.company.taxClaimsSource,
        passwordRefusedAt: refused?.passwordRefusedAt?.toISOString() ?? null,
        fromAuthority: !!notices || (!client.archivedAt && client.company.taxClaimsSource === "OFFICE_SERVER"),
        position: position && {
            asOf: dayOf(position.asOf), uploadedOn: calendarDateStr(position.uploadedAt, timeZone), uploadedBy: position.uploadedByName,
            sentAt: position.fromServer ? position.uploadedAt.toISOString() : null,
        },
        totals: { original: sum(sums._sum.originalAmount), paid: sum(sums._sum.paidAmount), remaining: sum(sums._sum.remainingAmount), open: total, late: lateCount },
        claims: rows.map(row => {
            const claim = draftOf(row)
            return { id: row.id, ...claim, daysLate: daysLate(claim.dueDate, today) }
        }),
        total,
        totalPages: Math.ceil(total / paging.limit),
    }
}

/**
 * A client's tax position, for one of its people in the client's area
 * (CLIENT_PORTAL_PLAN.md §6, §12 step 8a; PR 336): the day its figures are
 * from, and every claim, by item and by how late (lib/portal-tax.ts). Late
 * is counted in the company's own days, as on the client's page.
 *
 * The client is the session's, never the address's: read only where it's
 * the company's, so anything else reads as not there. Whether the office's
 * portal is open to it is the session's check (lib/client-sign-in.ts).
 */
export async function portalTaxPosition(account: { companyId: string; clientId: string }, now: Date = new Date()): Promise<PortalTaxPosition> {
    const client = await prisma.client.findFirst({ where: { id: account.clientId, companyId: account.companyId }, select: { id: true, companyId: true } })
    if (!client) throw new Error("CLIENT_NOT_FOUND")
    return positionOf(client, now)
}

/**
 * A client's tax position as its statement draws it, for the company's
 * people (CLIENT_PORTAL_PLAN.md §8, §12 step 12b; PR 353): the client's
 * figures read as the client's area reads them, so both statements agree,
 * with the client's name and its company's name and logo. For whoever may
 * see tax positions; read from the client's own company, so a Super Admin
 * gets any client's and another company's reads as not there, as on the
 * client's Tax position.
 */
export async function taxStatementOf(user: Actor, clientId: string | null | undefined, now: Date = new Date()): Promise<StaffTaxStatement> {
    if (!clientId) throw new Error("TAX_CLIENT_REQUIRED")
    if (!can(user, "tax.view")) throw new Error("TAX_VIEW_REQUIRED")
    const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, name: true, nameAr: true, companyId: true, company: { select: { name: true, nameAr: true, logoUrl: true } } } })
    if (!client || (user.role !== "SUPER_ADMIN" && client.companyId !== user.companyId) || !await seesClient(user, { clientId: client.id, companyId: client.companyId })) throw new Error("CLIENT_NOT_FOUND")
    // Its name in Arabic too, shown in the page's language (PR 418).
    return { client: client.name, clientAr: client.nameAr, company: client.company, position: await positionOf(client, now) }
}

/** A client's every claim, by item and by how late, late counted in its company's own days. */
async function positionOf(client: { id: string; companyId: string }, now: Date): Promise<PortalTaxPosition> {
    const timeZone = await filterTimeZone(client.companyId)
    const today = calendarDateStr(now, timeZone)
    const [position, rows] = await Promise.all([
        prisma.clientTaxPosition.findUnique({ where: { clientId: client.id }, select: { asOf: true } }),
        // The oldest due first: each item lists its claims in this order.
        prisma.taxClaim.findMany({
            where: { clientId: client.id },
            select: { id: true, ...KEPT },
            orderBy: [{ dueDate: "asc" }, { claimNumber: "asc" }, { id: "asc" }],
        }),
    ])
    const claims = rows.map(row => {
        const claim = draftOf(row)
        return { id: row.id, ...claim, daysLate: daysLate(claim.dueDate, today) }
    })
    return summarise(claims, today, position && dayOf(position.asOf))
}

/** A client as the Clients list reads it, with the day its figures are from. */
type ListedClient = { id: string; companyId: string; archivedAt: Date | null; taxPosition: { asOf: Date } | null }

/**
 * How old each client's figures are, where that's worth saying (§4.3, step 5,
 * PR 321): the days since the day they're from, for the clients whose tax
 * position is 30 days old or more. Each company's clients are counted to
 * that company's own today, the today late is counted to (§3.4), so a Super
 * Admin's list of every company agrees with each company's own.
 *
 * An archived client isn't among them: its figures stay as they were, and no
 * file is due for it. Nothing is read where no client has a file.
 */
export async function taxFiguresOld(clients: ListedClient[], now: Date = new Date()): Promise<Map<string, number>> {
    const old = new Map<string, number>()
    const dated = clients.filter(client => client.taxPosition && !client.archivedAt)
    if (dated.length === 0) return old
    const [companies, settings] = await Promise.all([
        prisma.company.findMany({ where: { id: { in: [...new Set(dated.map(client => client.companyId))] } }, select: { id: true, timezone: true } }),
        prisma.systemSettings.findUnique({ where: { id: "default" }, select: { defaultTimezone: true } }),
    ])
    const today = new Map(companies.map(company => [company.id, calendarDateStr(now, resolveTimeZone(company.timezone, settings?.defaultTimezone))]))
    for (const client of dated) {
        const day = today.get(client.companyId)
        const age = day && client.taxPosition ? figuresAge(dayOf(client.taxPosition.asOf), day) : null
        if (age !== null) old.set(client.id, age)
    }
    return old
}

/** Who's asking, with the name an upload keeps. */
type Uploader = Actor & { name?: string | null }

/** An id as Nizmo makes them. Anything else is nobody's, and isn't asked of the database. */
const ID = /^[\w-]{1,64}$/

/**
 * The client a file is uploaded for (§4.1): by whoever may upload, in the
 * client's own company, so another company's reads as not there whatever
 * the address says; and one in use, as an archived client's figures stay as
 * they were. The Super Admin uploads for any company's. None where the
 * office's tax server sends the company's claims (TAX_SERVER_PLAN.md).
 */
async function clientToUpload(user: Actor, clientId: string | null | undefined) {
    if (!clientId) throw new Error("TAX_CLIENT_REQUIRED")
    if (!can(user, "tax.manage")) throw new Error("TAX_MANAGE_REQUIRED")
    const client = ID.test(clientId) ? await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, name: true, companyId: true, archivedAt: true, company: { select: { taxClaimsSource: true } } } }) : null
    if (!client || (user.role !== "SUPER_ADMIN" && client.companyId !== user.companyId) || !await seesClient(user, { clientId: client.id, companyId: client.companyId })) throw new Error("CLIENT_NOT_FOUND")
    if (client.archivedAt) throw new Error("CLIENT_ARCHIVED")
    if (client.company.taxClaimsSource !== "BOOKMARK") throw new Error("TAX_FROM_OFFICE_SERVER")
    return client
}

/**
 * What a file is checked against before it's saved (§4.1): every claim the
 * client has now, as a file would give them, the company its last file
 * named, today where the company is, and how many files have been uploaded
 * for it, which the save sends back.
 */
export async function taxClaimsNow(user: Actor, clientId: string | null | undefined, now: Date = new Date()): Promise<TaxClaimsNow> {
    const client = await clientToUpload(user, clientId)
    const today = calendarDateStr(now, await filterTimeZone(client.companyId))
    // The count first: the claims read after it are that file's or a later
    // one's, and a later one's has the save refused, never let through.
    const position = await prisma.clientTaxPosition.findUnique({ where: { clientId: client.id }, select: { uploads: true, fileCompany: true } })
    const rows = await prisma.taxClaim.findMany({ where: { clientId: client.id }, select: KEPT, orderBy: [{ dueDate: "asc" }, { claimNumber: "asc" }, { id: "asc" }] })
    return { client: { id: client.id, name: client.name }, today, uploads: position?.uploads ?? 0, fileCompany: position?.fileCompany ?? null, claims: rows.map(draftOf) }
}

/**
 * Where the company's claims come from, held until the save is made: a
 * change of it waits for the save, or the save finds it changed. Read after
 * the client's row is held.
 */
export async function heldSource(tx: Prisma.TransactionClient, companyId: string) {
    const [row] = await tx.$queryRaw<{ source: "BOOKMARK" | "OFFICE_SERVER" }[]>`SELECT "taxClaimsSource"::text AS source FROM "Company" WHERE id = ${companyId} FOR SHARE`
    return row?.source
}

/** How many claims are written at a time. */
const WRITTEN_AT_ONCE = 500

/**
 * Makes these the client's claims, whichever way they came: what isn't among
 * them goes, and what changed is written again. A claim that didn't change
 * keeps its row. The client's row is held by whoever calls it.
 */
export async function replaceClaims(tx: Prisma.TransactionClient, client: { id: string; companyId: string }, claims: ClaimDraft[]): Promise<{ added: number; changed: number; gone: number }> {
    const rows = await tx.taxClaim.findMany({ where: { clientId: client.id }, select: { id: true, ...KEPT } })
    const idOf = new Map(rows.map(row => [row.claimNumber, row.id] as const))
    const { added, changed, gone } = compareClaims(rows.map(draftOf), claims)
    const going = [...gone, ...changed.map(change => change.before)].map(claim => idOf.get(claim.claimNumber)!)
    if (going.length) await tx.taxClaim.deleteMany({ where: { id: { in: going } } })
    const coming = [...added, ...changed.map(change => change.after)]
    for (let from = 0; from < coming.length; from += WRITTEN_AT_ONCE) {
        await tx.taxClaim.createMany({
            data: coming.slice(from, from + WRITTEN_AT_ONCE).map(claim => ({
                companyId: client.companyId,
                clientId: client.id,
                claimNumber: claim.claimNumber,
                item: claim.item,
                taxType: claim.taxType,
                registrationType: claim.registrationType,
                // To the piastre, as they were checked.
                originalAmount: claim.originalAmount.toFixed(2),
                paidAmount: claim.paidAmount.toFixed(2),
                remainingAmount: claim.remainingAmount.toFixed(2),
                currency: claim.currency,
                status: claim.status,
                periodStart: claim.periodStart ? dateOf(claim.periodStart) : null,
                periodEnd: claim.periodEnd ? dateOf(claim.periodEnd) : null,
                dueDate: dateOf(claim.dueDate),
            })),
        })
    }
    return { added: added.length, changed: changed.length, gone: gone.length }
}

/**
 * Saves the claims read from the portal's file as the client's (§4.1): each
 * upload replaces the last, in one go, so the client's page never shows part
 * of one file and part of another.
 *
 * Nothing sent is trusted. Every claim is checked again by the rules the
 * check screen used (lib/tax-file.ts), and one thing wrong refuses the whole
 * save, as saving the rest would delete that claim. The save is refused too
 * where another file was saved since its check screen read the claims, and,
 * until it's sent as confirmed, where the file's company isn't the client's.
 *
 * The client's people are told in their bell, in the save (§3 of round 2's
 * plan). Once it's saved, they're emailed where the company has
 * turned that on (§4.4, PR 351): who, worked out in the save; the emails
 * sent after it, until `sendBy`, so the route answers within its minute,
 * which say what they did.
 */
export async function saveTaxFile(user: Uploader, body: unknown, now: Date = new Date(), origin: string = PRODUCTION_ORIGIN, sendBy: number = Date.now() + TAX_EMAILS_WITHIN_MS): Promise<TaxUploadSaved> {
    if (!can(user, "tax.manage")) throw new Error("TAX_MANAGE_REQUIRED")
    const sent = sentUpload(body)
    if ("problem" in sent) throw new Error(sent.problem === "too_many" ? "TAX_TOO_MANY_CLAIMS" : "TAX_UPLOAD_INVALID")
    const { upload } = sent
    const client = await clientToUpload(user, upload.clientId)
    const today = calendarDateStr(now, await filterTimeZone(client.companyId))
    if (upload.asOf > today) throw new Error("TAX_DAY_AFTER_TODAY")

    const superAdmin = user.role === "SUPER_ADMIN"
    const { AuditLogService } = await import("./audit-log.service")
    const done = await prisma.$transaction(async tx => {
        // The client's row is held first, as archiving and deleting it hold
        // it: two saves go one after the other, and a client archived
        // meanwhile is refused. One query after another from here: a
        // transaction has one connection.
        const held = await tx.$queryRaw<{ name: string; archivedAt: Date | null }[]>`SELECT name, "archivedAt" FROM "Client" WHERE id = ${client.id} FOR UPDATE`
        if (!held.length) throw new Error("CLIENT_NOT_FOUND")
        if (held[0].archivedAt) throw new Error("CLIENT_ARCHIVED")
        if (await heldSource(tx, client.companyId) !== "BOOKMARK") throw new Error("TAX_FROM_OFFICE_SERVER")

        const position = await tx.clientTaxPosition.findUnique({ where: { clientId: client.id }, select: { uploads: true, fileCompany: true, emailedOn: true } })
        // Still as the check screen read them: no file saved since.
        if ((position?.uploads ?? 0) !== upload.uploads) throw new Error("TAX_CLAIMS_CHANGED")
        // One client's file isn't saved for another without being asked.
        if (!upload.confirmed && !fileNamesClient(upload.fileCompany, held[0].name, position?.fileCompany ?? null)) throw new Error("TAX_FILE_OTHER_COMPANY")

        const { added, changed, gone } = await replaceClaims(tx, client, upload.claims)

        // Whether the client's people are emailed (§4.4, PR 351), read while
        // the client is held, so two uploads at once email it once a day.
        const email = await taxEmailPlan(tx, { id: client.id, companyId: client.companyId, name: held[0].name }, position?.emailedOn ?? null, today, upload.asOf)

        const kept = {
            asOf: dateOf(upload.asOf),
            // A Super Admin isn't one of the company's people: their name is kept, as anyone's is.
            uploadedById: superAdmin ? null : user.id ?? null,
            uploadedByName: user.name ?? null,
            uploadedAt: now,
            fromServer: false,
            // The name the last file that named a company gave: one that names none leaves it.
            fileCompany: namedCompany(upload.fileCompany) ?? position?.fileCompany ?? null,
            // The company's day the client is emailed, so a second upload that day emails none.
            ...(email.state === "send" ? { emailedOn: dateOf(today) } : {}),
        }
        const saved = await tx.clientTaxPosition.upsert({
            where: { clientId: client.id },
            create: { clientId: client.id, companyId: client.companyId, ...kept },
            update: { ...kept, uploads: { increment: 1 } },
            select: { uploads: true },
        })

        await tellPositionUpdated(tx, { clientId: client.id, companyId: client.companyId }, today, now, added + changed + gone > 0)

        await AuditLogService.log("UPDATE_TAX_POSITION", "VENDOR", client.id, {
            tx,
            userId: superAdmin ? null : user.id,
            superAdminId: superAdmin ? user.id : null,
            details: {
                name: held[0].name, fileName: upload.fileName, asOf: upload.asOf, added, changed, removed: gone, claims: upload.claims.length,
                // How many of the client's people it's emailed to, where it emails any.
                ...(email.state === "send" ? { emailed: email.people.length } : {}),
            },
        })
        return { counts: { added, changed, gone, claims: upload.claims.length, uploads: saved.uploads }, email }
    }, { maxWait: 10_000, timeout: 30_000 })

    // Sent once the save is made, so no one is told of an upload that isn't kept.
    const { counts, email } = done
    return { ...counts, email: email.state === "send" ? await sendTaxUpdateEmails(email, user, client.id, origin, sendBy) : { state: email.state } }
}

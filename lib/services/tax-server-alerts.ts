import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { calendarDateStr } from "@/lib/time"
import { noticeRow } from "@/lib/notice-row"
import type { NoticeParam, NoticeText } from "@/lib/notice"
import { holdersOf } from "@/lib/permissions/holders"
import { ENDED_STATUSES } from "@/lib/client-accountant"
import { clientPortalTabHref } from "@/lib/client-message-pages"
import { hasModule, resolveBundles } from "@/lib/features/bundles"
import { countParam } from "@/lib/plural"
import { NOTICE_KINDS, type NoticeKind } from "@/lib/tax-notices"
import { SILENT_AFTER_DAYS } from "@/lib/tax-server/health"
import { seersOf } from "@/lib/services/client-visibility"

/**
 * What a person has to act on (TAX_SERVER_PLAN.md): the office's tax server
 * not heard from for days, and a client's password the tax portal refused.
 * Each is a CRITICAL notification, red at the top of the bell until what
 * it's about is over, and then gone by itself, as a silent fingerprint
 * terminal's is (attendance-terminal-alerts.ts). One is raised once: a later
 * check reaches only whoever should be told by then and hasn't been.
 */

export const TAX_SERVER_ALERT = "TAX_SERVER"
export const TAX_PASSWORD_ALERT = "TAX_PASSWORD"
export const TAX_NOT_MATCHED = "TAX_NOT_MATCHED"
export const TAX_FROM_RUN = "TAX_FROM_RUN"

type Tx = Prisma.TransactionClient
type Recipients = { userIds: string[]; superAdminIds?: string[] }

const AT_WORK = { status: { in: ["ACTIVE", "OFFLINE"] } } satisfies Prisma.UserWhereInput

/** The company's people at work who may update tax positions and see this client (client-visibility.ts). */
const keepersOf = async (tx: Tx, client: { id: string; companyId: string }) =>
    (await tx.user.findMany({ where: { companyId: client.companyId, ...AT_WORK, ...holdersOf("tax.manage"), AND: [seersOf(client.id)] }, select: { id: true } })).map(person => person.id)

/** The company's people at work who hold a permission. */
const holders = async (tx: Tx, companyId: string, permission: "tax.manage" | "tax.manage_server") =>
    (await tx.user.findMany({ where: { companyId, ...AT_WORK, ...holdersOf(permission) }, select: { id: true } })).map(person => person.id)

/**
 * Whoever sets the company's server up: its own people, where the Super Admin
 * lets it and somebody holds the permission; otherwise the Super Admin.
 */
async function setters(tx: Tx, companyId: string, byCompany: boolean): Promise<{ own: string[] } | { platform: Recipients }> {
    const own = byCompany ? await holders(tx, companyId, "tax.manage_server") : []
    if (own.length) return { own }
    const admins = await tx.superAdmin.findMany({ select: { id: true } })
    const users = await tx.user.findMany({ where: { role: "SUPER_ADMIN", status: "ACTIVE" }, select: { id: true } })
    return { platform: { userIds: users.map(u => u.id), superAdminIds: admins.map(a => a.id) } }
}

/** Raises it for whoever hasn't it already. Whatever it's about is held by the caller, so two at once raise it once. */
async function raise(tx: Tx, type: string, relatedId: string, text: NoticeText, to: Recipients) {
    const told = await tx.notification.findMany({ where: { type, relatedId, read: false }, select: { userId: true, superAdminId: true } })
    const [users, admins] = [new Set(told.map(n => n.userId)), new Set(told.map(n => n.superAdminId))]
    const base = { type, priority: "CRITICAL" as const, ...noticeRow(text), relatedId }
    const data: Prisma.NotificationCreateManyInput[] = [
        ...[...new Set(to.userIds)].filter(id => !users.has(id)).map(userId => ({ ...base, userId })),
        ...(to.superAdminIds ?? []).filter(id => !admins.has(id)).map(superAdminId => ({ ...base, superAdminId })),
    ]
    if (data.length) await tx.notification.createMany({ data })
}

const over = (tx: Tx, type: string, relatedId: Prisma.StringNullableFilter) =>
    tx.notification.updateMany({ where: { type, priority: "CRITICAL", read: false, relatedId }, data: { read: true } })

const NEW_WORD = { LETTERS: "new_letters", ALERTS: "new_alerts", BELL: "new_bell" } as const satisfies Record<NoticeKind, string>

/** How many are new of each kind, in one phrase: "2 new letters and 1 new alert". Null for none. */
export function newOfEach(news: Partial<Record<NoticeKind, number>>): NoticeParam | null {
    const [a, b, c] = NOTICE_KINDS.flatMap(kind => (news[kind] ? [countParam(news[kind], NEW_WORD[kind])] : []))
    return c ? { key: "notice_tax_three", params: { a, b, c } } : b ? { key: "notice_tax_two", params: { a, b } } : a ?? null
}

/** What a run brought of a client, as far as it has come, and the notifications that said so: to staff, and to the client's people. */
type RunTold = { runId: string; news: Partial<Record<NoticeKind, number>>; badClaim: { claim?: string } | null; notices: string[]; client?: ToldClient }
/** What a run told a client's people: how many of each kind, and the event their notifications share. */
export type ToldClient = { event: string; of: Partial<Record<NoticeKind, number>> }

/** What this run has told already of a client, in an earlier request. */
export const toldInRun = (told: Prisma.JsonValue, runId: string) => {
    const last = told as RunTold | null
    return last?.runId === runId ? last : null
}

const clientHref = (clientId: string) => `/dashboard/clients/${clientId}`

/** What says whether a company's claims are to come from its server. */
const EXPECTING = {
    isBanned: true, taxClaimsSource: true,
    package: { select: { hasCompanyManagement: true, hasHR: true, hasAttendanceTerminals: true, hasAttendanceMobile: true, hasClientPortal: true } },
} satisfies Prisma.CompanySelect
const expects = (company: Prisma.CompanyGetPayload<{ select: typeof EXPECTING }>) =>
    !company.isBanned && company.taxClaimsSource === "OFFICE_SERVER" && hasModule(resolveBundles(company.package), "TAX_POSITION")

export class TaxServerAlerts {
    // --- a refused password ----------------------------------------------------

    /**
     * To the client's responsible accountant, or whoever sees it and may
     * update tax positions where it has none at work; and to whoever sets the
     * server up, who can reach it, of those who see the client.
     */
    static async passwordRefused(tx: Tx, client: { id: string; name: string; companyId: string }) {
        const { responsibleAccountant: accountant, company } = await tx.client.findUniqueOrThrow({
            where: { id: client.id }, select: { responsibleAccountant: { select: { id: true, status: true } }, company: { select: { name: true, taxServerSetupByCompany: true } } },
        })
        const picked = accountant && !(ENDED_STATUSES as readonly string[]).includes(accountant.status) ? [accountant.id] : await keepersOf(tx, client)
        const to = await setters(tx, client.companyId, company.taxServerSetupByCompany)
        const own = "own" in to ? await tx.user.findMany({ where: { id: { in: to.own }, AND: [seersOf(client.id)] }, select: { id: true } }) : []
        const text: NoticeText = { key: "notice_tax_password_refused", params: { client: client.name } }
        await raise(tx, TAX_PASSWORD_ALERT, clientHref(client.id), text, { userIds: [...picked, ...own.map(person => person.id)] })
        // They look after many companies: say which.
        if ("platform" in to) await raise(tx, TAX_PASSWORD_ALERT, clientHref(client.id), { key: "notice_tax_password_in_company", params: { company: company.name, notice: text } }, to.platform)
    }

    /** Taken by the portal, or no longer asked for: the client's archived, or its number changed. */
    static async passwordOver(tx: Tx, clientIds: string[]) {
        if (clientIds.length) await over(tx, TAX_PASSWORD_ALERT, { in: clientIds.map(clientHref) })
    }

    // --- the server ------------------------------------------------------------

    /** Its silence is over: it called, it was revoked, or nothing is expected of it. */
    static async heard(tx: Tx, serverId: string) {
        const { count } = await tx.taxServer.updateMany({ where: { id: serverId, alertedAt: { not: null } }, data: { alertedAt: null } })
        if (count) await over(tx, TAX_SERVER_ALERT, { endsWith: `highlight=${serverId}` })
    }

    /**
     * The company's claims don't come from a server any more: it was revoked,
     * or the bookmark was chosen. Nothing of what its runs said stands.
     */
    static async stopped(tx: Tx, companyId: string) {
        for (const { id } of await tx.taxServer.findMany({ where: { companyId, alertedAt: { not: null } }, select: { id: true } })) await TaxServerAlerts.heard(tx, id)
        const refused = await tx.taxServerClient.findMany({ where: { companyId, passwordRefusedAt: { not: null } }, select: { taxNumberKey: true } })
        await tx.taxServerClient.updateMany({ where: { companyId }, data: { problems: [], passwordRefusedAt: null, claimTold: null } })
        const clients = await tx.client.findMany({ where: { companyId, taxNumberKey: { in: refused.map(row => row.taxNumberKey) } }, select: { id: true } })
        await TaxServerAlerts.passwordOver(tx, clients.map(client => client.id))
    }

    /**
     * Once a day (the records' daily job): raises what has gone silent, where
     * the company's claims come from it, and clears what no longer is.
     */
    static async check(now = new Date()) {
        const cutoff = new Date(now.getTime() - SILENT_AFTER_DAYS * 86_400_000)
        const servers = await prisma.taxServer.findMany({
            where: { OR: [{ alertedAt: { not: null } }, { status: "ACTIVE", lastHeardAt: { lte: cutoff } }] },
            select: { id: true, companyId: true },
        })
        let raised = 0
        for (const { id, companyId } of servers) {
            // Decided from the company and the server as they are once both are held, not as they were
            // listed: it may be calling, revoked, or passed over for the bookmark at this moment.
            raised += await prisma.$transaction(async tx => {
                await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR SHARE`
                await tx.$queryRaw`SELECT id FROM "TaxServer" WHERE id = ${id} FOR NO KEY UPDATE`
                const found = await tx.taxServer.findUnique({
                    where: { id },
                    select: { name: true, status: true, lastHeardAt: true, company: { select: { name: true, timezone: true, taxServerSetupByCompany: true, ...EXPECTING } } },
                })
                if (!found) return 0
                const { company, ...server } = found
                if (server.status !== "ACTIVE" || !expects(company) || !server.lastHeardAt || server.lastHeardAt > cutoff) {
                    await TaxServerAlerts.heard(tx, id)
                    return 0
                }
                await tx.taxServer.updateMany({ where: { id, alertedAt: null }, data: { alertedAt: now } })
                const text: NoticeText = { key: "notice_tax_server_silent", params: { server: server.name, date: { date: calendarDateStr(server.lastHeardAt, company.timezone) } } }
                const to = await setters(tx, companyId, company.taxServerSetupByCompany)
                const link = (superAdmin: boolean) => `${clientPortalTabHref(companyId, superAdmin)}&highlight=${id}`
                if ("own" in to) await raise(tx, TAX_SERVER_ALERT, link(false), text, { userIds: to.own })
                else await raise(tx, TAX_SERVER_ALERT, link(true), { key: "notice_tax_server_in_company", params: { company: company.name, notice: text } }, to.platform)
                return 1
            })
        }
        await TaxServerAlerts.clearOrphans()
        return { silent: raised }
    }

    /**
     * Alerts about a server that no longer exists, or a client that doesn't,
     * or whose company expects nothing of a server now. A deleted company's
     * own people went with it; the Super Admin's would stay pinned for good.
     */
    private static async clearOrphans() {
        const open = await prisma.notification.findMany({
            where: { type: { in: [TAX_SERVER_ALERT, TAX_PASSWORD_ALERT] }, priority: "CRITICAL", read: false }, select: { id: true, type: true, relatedId: true },
        })
        if (!open.length) return
        const subject = (n: { relatedId: string | null }) => /(?:highlight=|\/clients\/)([^&/?]+)$/.exec(n.relatedId ?? "")?.[1] ?? ""
        const about = (type: string) => [...new Set(open.filter(n => n.type === type).map(subject))]
        const servers = await prisma.taxServer.findMany({ where: { id: { in: about(TAX_SERVER_ALERT) } }, select: { id: true } })
        const clients = await prisma.client.findMany({ where: { id: { in: about(TAX_PASSWORD_ALERT) }, archivedAt: null }, select: { id: true, company: { select: EXPECTING } } })
        const stand = new Set([...servers, ...clients.filter(client => expects(client.company))].map(one => one.id))
        const orphans = open.filter(n => !stand.has(subject(n)))
        if (orphans.length) await prisma.notification.updateMany({ where: { id: { in: orphans.map(n => n.id) } }, data: { read: true } })
    }

    // --- what a run brought ----------------------------------------------------

    /**
     * One notification for a client in a run (TAX_SERVER_PLAN.md §7): how many
     * new letters, alerts and notifications came, and the claim that couldn't
     * be read. To its responsible accountant, while they're at work and may
     * see tax positions, or else to whoever sees the client and may update them.
     *
     * A client too big for one request comes in several: what an earlier one
     * of this run said, `told`, is said again with the rest, in the same
     * notification. Returns what to keep for the next one.
     */
    static async fromRun(tx: Tx, client: { id: string; name: string; companyId: string }, runId: string, came: Pick<RunTold, "news" | "badClaim">, told: Prisma.JsonValue): Promise<RunTold | null> {
        if (!came.badClaim && !NOTICE_KINDS.some(kind => came.news[kind])) return null
        const before = toldInRun(told, runId)
        const news = Object.fromEntries(NOTICE_KINDS.map(kind => [kind, (before?.news[kind] ?? 0) + (came.news[kind] ?? 0)]))
        const badClaim = came.badClaim ?? before?.badClaim ?? null
        const what = newOfEach(news)
        const claim: NoticeParam = badClaim?.claim ? { key: "notice_tax_claim", params: { number: badClaim.claim } } : { key: "notice_tax_claim_no_number" }
        const text: NoticeText = what
            ? badClaim
                ? { key: "notice_tax_from_run_claim", params: { client: client.name, what, claim } }
                : { key: "notice_tax_from_run", params: { client: client.name, what } }
            : { key: "notice_tax_claim_unread", params: { client: client.name, claim } }
        const row = { ...noticeRow(text), relatedId: clientHref(client.id) }
        // Unread again, as it says more; what went to a phone isn't sent twice.
        if (before && (await tx.notification.updateMany({ where: { id: { in: before.notices } }, data: { ...row, read: false } })).count) return { runId, news, badClaim, notices: before.notices }
        const accountant = await tx.user.findFirst({ where: { ...AT_WORK, ...holdersOf("tax.view"), accountantFor: { some: { id: client.id } } }, select: { id: true } })
        const userIds = accountant ? [accountant.id] : await keepersOf(tx, client)
        const made = await tx.notification.createManyAndReturn({ data: userIds.map(userId => ({ userId, type: TAX_FROM_RUN, ...row })), select: { id: true } })
        return { runId, news, badClaim, notices: made.map(({ id }) => id) }
    }

    // --- clients not matched ---------------------------------------------------

    /** Numbers no client here has, told once: one notice for all of a run's new ones, to whoever may match them. */
    static async notMatched(tx: Tx, companyId: string, count: number) {
        const userIds = await holders(tx, companyId, "tax.manage")
        const row = noticeRow({ key: "notice_tax_not_matched", params: { count } })
        if (userIds.length) await tx.notification.createMany({ data: userIds.map(userId => ({ userId, type: TAX_NOT_MATCHED, ...row, relatedId: "/dashboard/clients/not-matched" })) })
    }
}

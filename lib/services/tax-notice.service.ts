import { randomUUID } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { can, type Actor } from "@/lib/permissions/can"
import type { Paging } from "@/lib/pagination"
import type { NoticeText } from "@/lib/notice"
import { noticeRow } from "@/lib/notice-row"
import { dateOf } from "@/lib/services/tax-claim.service"
import { AuditLogService } from "@/lib/services/audit-log.service"
import { addPortalNotices, portalAccount, type ClientNoticeViewer } from "@/lib/services/client-notifications.service"
import { isPortalPreviewScope } from "@/lib/services/client-portal-preview.service"
import { statementsEnabled } from "@/lib/services/client-statement.service"
import { newOfEach, type ToldClient } from "@/lib/services/tax-server-alerts"
import { problemsOf, type NoticeDraft } from "@/lib/tax-server/received"
import { CLIENT_TAX_NOTICE, NEW_FOR_MS, NOTICE_KINDS, type NoticeKind, type PortalTaxNotices, type TaxNotices } from "@/lib/tax-notices"
import { seesClient } from "@/lib/services/client-visibility"

/**
 * The Tax Authority's letters, alerts and bell notifications to a client
 * (TAX_SERVER_PLAN.md §6): kept as the office's tax server sends them, each
 * known again by its number on the portal, and read back a page at a time.
 */

type Tx = Prisma.TransactionClient

const dayOf = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null
const SENT = { title: true, text: true, importance: true, day: true, fileReady: true } satisfies Prisma.TaxNoticeSelect
const NEWEST = [{ day: { sort: "desc", nulls: "last" } }, { firstSeenAt: "desc" }, { id: "asc" }] satisfies Prisma.TaxNoticeOrderByWithRelationInput[]

/** A line the client's people have just started to see. */
export type ShownNotice = { id: string; kind: NoticeKind; title: string }

/**
 * A client's list of one kind, as the portal shows it now. One seen before is
 * brought up to date and never counted as new; one no longer on the portal
 * stays. A new one shows to the client's people where its kind is automatic,
 * but never the first list, which can be years old. The client is held by the
 * caller. Null where what's kept is newer.
 */
export async function saveNotices(tx: Tx, client: { id: string; companyId: string }, kind: NoticeKind, notices: NoticeDraft[], readOn: string, now: Date, automatic: boolean): Promise<{ added: number; first: boolean; shown: ShownNotice[] } | null> {
    const its = { clientId: client.id, kind }
    const section = await tx.clientTaxSection.findUnique({ where: { clientId_kind: its }, select: { readOn: true } })
    if (section && section.readOn > dateOf(readOn)) return null

    const kept = new Map((await tx.taxNotice.findMany({ where: its, select: { id: true, number: true, ...SENT } })).map(notice => [notice.number, notice]))
    const data = (notice: NoticeDraft) => ({ title: notice.title, text: notice.text, importance: notice.importance, day: notice.day ? dateOf(notice.day) : null, fileReady: notice.fileReady })
    const added = notices.filter(notice => !kept.has(notice.number)).map(notice => ({ id: randomUUID(), notice }))
    const visible = automatic && !!section
    if (added.length) await tx.taxNotice.createMany({ data: added.map(({ id, notice }) => ({ id, ...its, visibleAt: visible ? now : null, companyId: client.companyId, number: notice.number, firstSeenAt: now, ...data(notice) })) })
    for (const notice of notices) {
        const was = kept.get(notice.number)
        if (!was) continue
        const same = was.title === notice.title && was.text === notice.text && was.importance === notice.importance && dayOf(was.day) === notice.day && was.fileReady === notice.fileReady
        if (!same) await tx.taxNotice.update({ where: { id: was.id }, data: data(notice) })
    }
    await tx.clientTaxSection.upsert({ where: { clientId_kind: its }, create: { ...its, companyId: client.companyId, readOn: dateOf(readOn) }, update: { readOn: dateOf(readOn) } })
    return { added: added.length, first: !section, shown: visible ? added.map(({ id, notice }) => ({ id, kind, title: notice.title })) : [] }
}

/**
 * Tells the client's people what now shows to them, once however many came:
 * the one line by its kind and title, and more by how many of each kind.
 * What an earlier request of the same run told, `before`, is told again with
 * these, in the same notifications. Returns what the run has told so far.
 */
export async function tellClient(tx: Tx, client: { id: string; companyId: string }, shown: ShownNotice[], before: ToldClient | null = null): Promise<ToldClient | null> {
    if (!shown.length) return before
    const event = before?.event ?? randomUUID()
    const of = Object.fromEntries(NOTICE_KINDS.map(kind => [kind, (before?.of[kind] ?? 0) + shown.filter(one => one.kind === kind).length]))
    const scope = { clientId: client.id, companyId: client.companyId }
    if (!before && shown.length === 1) {
        const [{ id, kind, title }] = shown
        await addPortalNotices(tx, scope, CLIENT_TAX_NOTICE, id, { key: `notice_portal_tax_${kind}`, params: { title, sharedEventId: event } })
        return { event, of }
    }
    const more: NoticeText = { key: "notice_portal_tax_more", params: { what: newOfEach(of)!, sharedEventId: event } }
    // Unread again, as it says more; what went to a phone isn't sent twice.
    const theirs = { type: CLIENT_TAX_NOTICE, clientAccount: { clientId: client.id }, messageParams: { path: ["sharedEventId"], equals: event } }
    if (before && (await tx.notification.updateMany({ where: theirs, data: { ...noticeRow(more), relatedId: null, read: false } })).count) return { event, of }
    await addPortalNotices(tx, scope, CLIENT_TAX_NOTICE, null, more)
    return { event, of }
}

/** Takes back what the client's people were told: of one line, or of them all. */
const untellClient = (tx: Tx, clientId: string, relatedId?: string) =>
    tx.notification.deleteMany({ where: { type: CLIENT_TAX_NOTICE, clientAccount: { clientId }, ...(relatedId ? { relatedId } : {}) } })

/**
 * Shows a line to the client's people, or hides it from them, whatever the
 * company's choice for its kind. Shown, they're told of it once; hidden,
 * what told them of it goes too. Archived clients see nothing, so theirs is
 * only hidden.
 */
export async function setNoticeVisible(user: Actor, id: string, visible: boolean): Promise<{ visible: boolean }> {
    if (!can(user, "tax.manage")) throw new Error("TAX_MANAGE_REQUIRED")
    return prisma.$transaction(async tx => {
        const found = await tx.taxNotice.findUnique({ where: { id }, select: { clientId: true } })
        if (!found) throw new Error("TAX_NOTICE_NOT_FOUND")
        // Held first, as a run and archiving hold it.
        await tx.$queryRaw`SELECT id FROM "Client" WHERE id = ${found.clientId} FOR UPDATE`
        const notice = await tx.taxNotice.findUnique({
            where: { id }, select: { id: true, kind: true, title: true, visibleAt: true, client: { select: { id: true, name: true, companyId: true, archivedAt: true } } },
        })
        if (!notice || !can(user, "tax.manage", { companyId: notice.client.companyId }) || !await seesClient(user, { clientId: notice.client.id, companyId: notice.client.companyId }, tx)) throw new Error("TAX_NOTICE_NOT_FOUND")
        const { client } = notice
        if (visible && client.archivedAt) throw new Error("CLIENT_ARCHIVED")
        if (!!notice.visibleAt === visible) return { visible }
        await tx.taxNotice.update({ where: { id }, data: { visibleAt: visible ? new Date() : null } })
        if (visible) await tellClient(tx, client, [{ id, kind: notice.kind as NoticeKind, title: notice.title }])
        // The last one hidden takes the client's tab with it, so nothing is left to lead there.
        else await untellClient(tx, client.id, await tx.taxNotice.count({ where: { clientId: client.id, visibleAt: { not: null } } }) ? id : undefined)
        const superAdmin = user.role === "SUPER_ADMIN"
        await AuditLogService.log(visible ? "SHOW_TAX_NOTICE" : "HIDE_TAX_NOTICE", "VENDOR", client.id, {
            tx, companyId: client.companyId, userId: superAdmin ? null : user.id ?? null, superAdminId: superAdmin ? user.id ?? null : null,
            details: { name: client.name, title: notice.title },
        })
        return { visible }
    })
}

/**
 * The client has another tax number, so it's another taxpayer on the portal:
 * the old one's letters aren't its own, and nothing of the new one's first
 * arrival is news. The next run brings what the new number has.
 */
export async function forgetNotices(tx: Tx, clientId: string) {
    await untellClient(tx, clientId)
    await tx.taxNotice.deleteMany({ where: { clientId } })
    await tx.clientTaxSection.deleteMany({ where: { clientId } })
}

/** A page of a client's, the newest first, for whoever may see its tax position. Another company's client reads as not there. */
export async function taxNoticesOf(user: Actor, clientId: string | null, kind: NoticeKind | null, paging: Paging): Promise<TaxNotices> {
    if (!clientId) throw new Error("TAX_CLIENT_REQUIRED")
    if (!can(user, "tax.view")) throw new Error("TAX_VIEW_REQUIRED")
    const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, companyId: true, archivedAt: true, taxNumberKey: true, company: { select: { taxClaimsSource: true } } } })
    if (!client || (user.role !== "SUPER_ADMIN" && client.companyId !== user.companyId) || !await seesClient(user, { clientId: client.id, companyId: client.companyId })) throw new Error("CLIENT_NOT_FOUND")

    const where = { clientId: client.id, kind: kind ?? { in: [...NOTICE_KINDS] } }
    // What the last run said stands only while a run is expected to say it again.
    const asked = client.taxNumberKey && !client.archivedAt && client.company.taxClaimsSource === "OFFICE_SERVER"
    const [rows, total, sent, sections] = await Promise.all([
        prisma.taxNotice.findMany({
            where, select: { id: true, kind: true, number: true, visibleAt: true, ...SENT }, orderBy: NEWEST,
            skip: paging.skip, take: paging.limit,
        }),
        prisma.taxNotice.count({ where }),
        asked ? prisma.taxServerClient.findUnique({ where: { companyId_taxNumberKey: { companyId: client.companyId, taxNumberKey: client.taxNumberKey! } }, select: { problems: true } }) : null,
        prisma.clientTaxSection.findMany({ where: { clientId: client.id }, select: { kind: true, readOn: true } }),
    ])
    const unread = new Set(problemsOf(sent?.problems).map(problem => problem.section))
    return {
        notices: rows.map(({ visibleAt, ...row }) => ({ ...row, kind: row.kind as NoticeKind, day: dayOf(row.day), visible: !!visibleAt })),
        total,
        stale: NOTICE_KINDS.filter(one => unread.has("ALL") || unread.has(one))
            .map(one => ({ kind: one, readOn: dayOf(sections.find(section => section.kind === one)?.readOn ?? null) })),
    }
}

const shownTo = (client: { clientId: string; companyId: string }) => ({ clientId: client.clientId, companyId: client.companyId, visibleAt: { not: null } }) satisfies Prisma.TaxNoticeWhereInput

/** Whether the client's people have anything from the Tax Authority to see: their tab for it shows only then. */
export const clientHasNotices = async (client: { clientId: string; companyId: string }) =>
    !!await prisma.taxNotice.findFirst({ where: shownTo(client), select: { id: true } })

/**
 * A page of what the client's own people see, or staff previewing their
 * portal: the lines shown to them alone, the newest first. Null for whoever
 * has no portal to see it in.
 */
export async function portalTaxNotices(viewer: ClientNoticeViewer, kind: NoticeKind | null, paging: Paging, now = new Date()): Promise<PortalTaxNotices | null> {
    const account = isPortalPreviewScope(viewer) ? viewer : await portalAccount(viewer)
    if (!account || !await statementsEnabled(prisma, account.companyId)) return null
    const where = { ...shownTo(account), kind: kind ?? { in: [...NOTICE_KINDS] } }
    const [rows, total, oldest] = await Promise.all([
        prisma.taxNotice.findMany({ where, select: { id: true, kind: true, number: true, title: true, text: true, day: true, visibleAt: true }, orderBy: NEWEST, skip: paging.skip, take: paging.limit }),
        prisma.taxNotice.count({ where }),
        // One kind may have been read later than another: what's here is up to date as of the earliest.
        prisma.clientTaxSection.findFirst({ where: { clientId: account.clientId, kind: { in: [...NOTICE_KINDS] } }, orderBy: { readOn: "asc" }, select: { readOn: true } }),
    ])
    return {
        notices: rows.map(row => ({
            id: row.id, kind: row.kind as NoticeKind, number: row.kind === "LETTERS" ? row.number : null, title: row.title, text: row.text, day: dayOf(row.day),
            isNew: !!row.visibleAt && now.getTime() - row.visibleAt.getTime() < NEW_FOR_MS,
        })),
        total,
        updatedOn: dayOf(oldest?.readOn ?? null),
    }
}

import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { can, type Actor } from "@/lib/permissions/can"
import type { Paging } from "@/lib/pagination"
import { dateOf } from "@/lib/services/tax-claim.service"
import { problemsOf, type NoticeDraft } from "@/lib/tax-server/received"
import { NOTICE_KINDS, type NoticeKind, type TaxNotices } from "@/lib/tax-notices"

/**
 * The Tax Authority's letters, alerts and bell notifications to a client
 * (TAX_SERVER_PLAN.md §6): kept as the office's tax server sends them, each
 * known again by its number on the portal, and read back a page at a time.
 */

type Tx = Prisma.TransactionClient

const dayOf = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null
const SENT = { title: true, text: true, importance: true, day: true, fileReady: true } satisfies Prisma.TaxNoticeSelect

/**
 * A client's list of one kind, as the portal shows it now. One seen before is
 * brought up to date and never counted as new; one no longer on the portal
 * stays. The client is held by the caller. Null where what's kept is newer.
 */
export async function saveNotices(tx: Tx, client: { id: string; companyId: string }, kind: NoticeKind, notices: NoticeDraft[], readOn: string, now: Date): Promise<{ added: number; first: boolean } | null> {
    const its = { clientId: client.id, kind }
    const section = await tx.clientTaxSection.findUnique({ where: { clientId_kind: its }, select: { readOn: true } })
    if (section && section.readOn > dateOf(readOn)) return null

    const kept = new Map((await tx.taxNotice.findMany({ where: its, select: { id: true, number: true, ...SENT } })).map(notice => [notice.number, notice]))
    const data = (notice: NoticeDraft) => ({ title: notice.title, text: notice.text, importance: notice.importance, day: notice.day ? dateOf(notice.day) : null, fileReady: notice.fileReady })
    const added = notices.filter(notice => !kept.has(notice.number))
    if (added.length) await tx.taxNotice.createMany({ data: added.map(notice => ({ ...its, companyId: client.companyId, number: notice.number, firstSeenAt: now, ...data(notice) })) })
    for (const notice of notices) {
        const was = kept.get(notice.number)
        if (!was) continue
        const same = was.title === notice.title && was.text === notice.text && was.importance === notice.importance && dayOf(was.day) === notice.day && was.fileReady === notice.fileReady
        if (!same) await tx.taxNotice.update({ where: { id: was.id }, data: data(notice) })
    }
    await tx.clientTaxSection.upsert({ where: { clientId_kind: its }, create: { ...its, companyId: client.companyId, readOn: dateOf(readOn) }, update: { readOn: dateOf(readOn) } })
    return { added: added.length, first: !section }
}

/**
 * The client has another tax number, so it's another taxpayer on the portal:
 * the old one's letters aren't its own, and nothing of the new one's first
 * arrival is news. The next run brings what the new number has.
 */
export async function forgetNotices(tx: Tx, clientId: string) {
    await tx.taxNotice.deleteMany({ where: { clientId } })
    await tx.clientTaxSection.deleteMany({ where: { clientId } })
}

/** A page of a client's, the newest first, for whoever may see its tax position. Another company's client reads as not there. */
export async function taxNoticesOf(user: Actor, clientId: string | null, kind: NoticeKind | null, paging: Paging): Promise<TaxNotices> {
    if (!clientId) throw new Error("TAX_CLIENT_REQUIRED")
    if (!can(user, "tax.view")) throw new Error("TAX_VIEW_REQUIRED")
    const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, companyId: true, archivedAt: true, taxNumberKey: true, company: { select: { taxClaimsSource: true } } } })
    if (!client || (user.role !== "SUPER_ADMIN" && client.companyId !== user.companyId)) throw new Error("CLIENT_NOT_FOUND")

    const where = { clientId: client.id, kind: kind ?? { in: [...NOTICE_KINDS] } }
    // What the last run said stands only while a run is expected to say it again.
    const asked = client.taxNumberKey && !client.archivedAt && client.company.taxClaimsSource === "OFFICE_SERVER"
    const [rows, total, sent, sections] = await Promise.all([
        prisma.taxNotice.findMany({
            where, select: { id: true, kind: true, number: true, ...SENT },
            orderBy: [{ day: { sort: "desc", nulls: "last" } }, { firstSeenAt: "desc" }, { id: "asc" }],
            skip: paging.skip, take: paging.limit,
        }),
        prisma.taxNotice.count({ where }),
        asked ? prisma.taxServerClient.findUnique({ where: { companyId_taxNumberKey: { companyId: client.companyId, taxNumberKey: client.taxNumberKey! } }, select: { problems: true } }) : null,
        prisma.clientTaxSection.findMany({ where: { clientId: client.id }, select: { kind: true, readOn: true } }),
    ])
    const unread = new Set(problemsOf(sent?.problems).map(problem => problem.section))
    return {
        notices: rows.map(row => ({ ...row, kind: row.kind as NoticeKind, day: dayOf(row.day) })),
        total,
        stale: NOTICE_KINDS.filter(one => unread.has("ALL") || unread.has(one))
            .map(one => ({ kind: one, readOn: dayOf(sections.find(section => section.kind === one)?.readOn ?? null) })),
    }
}

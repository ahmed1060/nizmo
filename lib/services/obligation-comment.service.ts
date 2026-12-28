import { prisma } from "@/lib/prisma"
import { grantFor } from "@/lib/permissions/can"
import { verifyResourceAccess } from "@/lib/security"
import { personName, nameInArabic } from "@/lib/names"
import { nameParam } from "@/lib/notice-names"
import { changesOf } from "@/lib/audit-changes"
import { loggedAs } from "@/lib/client-session"
import { commentTextOf, commentSnippet } from "@/lib/obligation-comment"
import { historySentences, namedIn, HISTORY_ACTIONS, type HistorySentence, type TwoNames } from "@/lib/obligation-history"

/**
 * Comments on an obligation (LATER_CHANGES_PLAN.md §7.33, 33d-1; DESIGN.md,
 * An obligation's comments and history): read and written by whoever may
 * open it, deleted by their writer only; its people and whoever assigned it
 * are told of a new one, never its writer.
 */

const COMMENT = { id: true, authorId: true, authorSuperAdminId: true, authorName: true, authorNameAr: true, text: true, createdAt: true } as const
export type ObligationCommentRow = { id: string; authorId: string | null; authorSuperAdminId: string | null; authorName: string; authorNameAr: string | null; text: string; createdAt: Date }

/**
 * Who may open it, as its page lets them, and someone who sees only their own
 * obligations, only if it's theirs. Throws its refusal; returns its people and
 * who assigned it, its title, for telling them.
 */
async function openFor(obligationId: string, session: any) {
    const obligation = await prisma.obligation.findUnique({
        where: { id: obligationId },
        select: { id: true, title: true, companyId: true, createdById: true, assignees: { select: { id: true } } },
    })
    if (!obligation) throw new Error("OBLIGATION_NOT_FOUND")
    if (!(await verifyResourceAccess(session, obligationId, "OBLIGATION"))) throw new Error("ACCESS_DENIED")
    const theirs = obligation.assignees.some(a => a.id === session.user.id)
    if (session.user.role !== "SUPER_ADMIN" && grantFor(session.user, "obligations.view") === null && !theirs) throw new Error("ACCESS_DENIED")
    return obligation
}

export class ObligationCommentService {
    /** Its comments, oldest first. */
    static async list(obligationId: string, session: any): Promise<ObligationCommentRow[]> {
        await openFor(obligationId, session)
        return prisma.obligationComment.findMany({ where: { obligationId }, select: COMMENT, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })
    }

    static async add(obligationId: string, raw: unknown, session: any): Promise<ObligationCommentRow> {
        const text = commentTextOf(raw)
        if (!text) throw new Error("COMMENT_TEXT_NEEDED")
        const obligation = await openFor(obligationId, session)
        const userId: string = session.user.id
        const superAdmin = session.user.role === "SUPER_ADMIN"
        // Their name in both languages as it is now, kept with the words.
        const person = superAdmin ? null : await prisma.user.findUnique({
            where: { id: userId },
            select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
        })
        const authorName = person ? personName(person, "en") : String(session.user.name ?? "")
        const authorNameAr = person ? nameInArabic(person) : null

        return prisma.$transaction(async (tx) => {
            const comment = await tx.obligationComment.create({
                data: { obligationId, authorId: superAdmin ? null : userId, authorSuperAdminId: superAdmin ? userId : null, authorName, authorNameAr, text },
                select: COMMENT,
            })
            // Changed, for the live channel to draw it again (33b).
            await tx.obligation.update({ where: { id: obligationId }, data: { updatedAt: new Date() } })
            const told = [...new Set([...obligation.assignees.map(a => a.id), ...(obligation.createdById ? [obligation.createdById] : [])])]
                .filter(id => id !== userId)
            if (told.length > 0) {
                const { NotificationService } = await import("./notification.service")
                await NotificationService.notifyMany(told, "OBLIGATION_COMMENT",
                    { key: "notice_obligation_comment" as never, params: { name: nameParam({ en: authorName, ar: authorNameAr }), title: obligation.title, text: commentSnippet(text) } },
                    obligationId, tx)
            }
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log("ADD_OBLIGATION_COMMENT", "OBLIGATION", obligationId, {
                tx, ...loggedAs(session.user), ...changesOf(null, { content: text }), details: { title: obligation.title, commentId: comment.id },
            })
            return comment
        })
    }

    /** Its writer's, and only while it's on this obligation. */
    static async remove(obligationId: string, commentId: string, session: any): Promise<void> {
        const obligation = await openFor(obligationId, session)
        const comment = await prisma.obligationComment.findUnique({ where: { id: commentId }, select: { obligationId: true, authorId: true, authorSuperAdminId: true, text: true } })
        if (!comment || comment.obligationId !== obligationId) throw new Error("COMMENT_NOT_FOUND")
        // Its writer: a person by their account, a Super Admin by theirs (review on PR 474).
        const writer = session.user.role === "SUPER_ADMIN" ? comment.authorSuperAdminId : comment.authorId
        if (!writer || writer !== session.user.id) throw new Error("NOT_YOUR_COMMENT")
        await prisma.$transaction(async (tx) => {
            await tx.obligationComment.delete({ where: { id: commentId } })
            // Changed, for the live channel to draw it again on others' open pages (review on PR 474).
            await tx.obligation.update({ where: { id: obligationId }, data: { updatedAt: new Date() } })
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log("DELETE_OBLIGATION_COMMENT", "OBLIGATION", obligationId, {
                tx, companyId: obligation.companyId, ...loggedAs(session.user), ...changesOf({ content: comment.text }, null), details: { title: obligation.title, commentId },
            })
        })
    }
}

export type ObligationHistoryEntry = { id: string; at: Date; who: TwoNames | null; sentences: HistorySentence[] }
export type ObligationHistory = { entries: ObligationHistoryEntry[]; people: Record<string, TwoNames> }

const NAMES = { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const
const twoNames = (person: { firstName: string; lastName: string; firstNameAr?: string | null; lastNameAr?: string | null }): TwoNames =>
    ({ en: personName(person, "en"), ar: nameInArabic(person) })

/**
 * An obligation's history (LATER_CHANGES_PLAN.md §7.33, 33d-2): its audit
 * lines in sentences, oldest first, after its creation, each with whoever did
 * it, and the people they name in both languages. For whoever may read its
 * comments.
 */
export class ObligationHistoryService {
    static async list(obligationId: string, session: any): Promise<ObligationHistory> {
        await openFor(obligationId, session)
        const [obligation, lines] = await Promise.all([
            prisma.obligation.findUnique({ where: { id: obligationId }, select: { createdAt: true, createdBy: { select: NAMES } } }),
            prisma.auditLog.findMany({
                where: { entityType: "OBLIGATION", entityId: obligationId, action: { in: HISTORY_ACTIONS } },
                select: { id: true, action: true, details: true, createdAt: true, user: { select: NAMES }, superAdmin: { select: { firstName: true, lastName: true } } },
                orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            }),
        ])
        if (!obligation) throw new Error("OBLIGATION_NOT_FOUND")

        const entries: ObligationHistoryEntry[] = [{
            id: "created", at: obligation.createdAt,
            who: obligation.createdBy ? twoNames(obligation.createdBy) : null,
            sentences: [{ kind: "created" }],
        }]
        const named = new Set<string>()
        for (const line of lines) {
            const sentences = historySentences(line.action, line.details)
            if (!sentences) continue
            namedIn(line.details).forEach(id => named.add(id))
            const who = line.user ? twoNames(line.user)
                : line.superAdmin ? { en: `${line.superAdmin.firstName} ${line.superAdmin.lastName}`.trim(), ar: null }
                : null
            entries.push({ id: line.id, at: line.createdAt, who, sentences })
        }
        // Someone deleted since isn't here, and is said as such.
        const found = named.size ? await prisma.user.findMany({ where: { id: { in: [...named] } }, select: NAMES }) : []
        const people: Record<string, TwoNames> = {}
        for (const person of found) people[person.id] = twoNames(person)
        return { entries, people }
    }
}

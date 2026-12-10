import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { verifyResourceAccess } from "@/lib/security"
import AccessDenied from "@/components/AccessDenied"
import { accountRefusal } from "@/lib/account-refusal"
import ObligationDetailClient, { ObligationNotFound } from "./client"
import { RatingService } from "@/lib/services/rating.service"
import { canEditObligationDetails, obligationDetailsEditable } from "@/lib/obligation-edit"
import { ObligationService } from "@/lib/services/obligation.service"
import { ObligationCommentService, ObligationHistoryService } from "@/lib/services/obligation-comment.service"

export default async function ObligationDetailPage(props: { params: Promise<{ id: string }>; searchParams?: Promise<{ edit?: string }> }) {
    // Next 15 hands a page its dynamic segments and query string as
    // promises rather than plain objects, so they are awaited here and
    // the rest of the function reads them exactly as it did before.
    const params = await props.params

    const session = await getServerSession(authOptions)
    // Refused as the APIs refuse it: suspended, archived, banned, lapsed or under
    // maintenance, before anything is read (found after PR 139).
    if (accountRefusal(session?.user ?? {})) return <AccessDenied />
    const userId = (session?.user as any)?.id

    const obligation = await prisma.obligation.findUnique({
        where: { id: params.id },
        include: {
            // Select, not `assignees: true` — the latter fetches every User
            // column (password hash, salary) into the Server->Client RSC
            // payload. Salary is now a Prisma.Decimal (F-07), which also
            // can't be passed to a Client Component at all without this.
            // Each name in Arabic too, for the page's language (PR 415).
            assignees: {
                select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, status: true, teamLeaderId: true }
            },
            // Its client, in both languages (LATER_CHANGES_PLAN.md §7.7, 7a).
            client: { select: { name: true, nameAr: true } },
            // Who last rejected it, in both languages (LATER_CHANGES_PLAN.md §7.33, 33c-2).
            rejectedBy: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
            // Its company's clock, for an extension's new date (LATER_CHANGES_PLAN.md §7.34, 34a-1).
            company: { select: { timezone: true } },
        }
    })

    if (!obligation) return <ObligationNotFound />
    const id = obligation.id

    // Company isolation — this page previously had no access check at all,
    // not even the employee-assignment restriction Task's page has.
    const hasAccess = await verifyResourceAccess(session, obligation.id, 'OBLIGATION')
    if (!hasAccess) return <AccessDenied />

    // Fetch creator details. Unlike Task/Client, Obligation never captured
    // a creator before its createdById column existed — every row from
    // before that migration has createdById = NULL because the data was
    // never recorded, not because a Super Admin made it. A fixed rollout
    // cutoff (this migration's applied date) distinguishes that case
    // ("genuinely unknown") from a real post-rollout Super Admin creation
    // (also NULL, but for the same reason Task.createdBy/Client.createdById
    // are — the FK only targets User).
    const OBLIGATION_CREATED_BY_ROLLOUT = new Date('2026-09-08T00:00:00Z')
    // Their names in both languages, for the page's (PR 415).
    let creator: { firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null } | null = null
    let creatorUnknown = false
    if (obligation.createdById) {
        creator = await prisma.user.findUnique({
            where: { id: obligation.createdById },
            select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true }
        })
    } else if (obligation.createdAt < OBLIGATION_CREATED_BY_ROLLOUT) {
        creatorUnknown = true
    }

    // Opened by its person, a Pending one moves to In progress, with an
    // audit log, once (LATER_CHANGES_PLAN.md §7.33, 33c-4).
    const isAssignee = obligation.assignees.some(u => u.id === userId)
    if (obligation.status === 'PENDING' && isAssignee && await ObligationService.opened(obligation.id, session)) {
        obligation.status = 'IN_PROGRESS'
    }

    // Whether one of this person's requests for more time on it waits (LATER_CHANGES_PLAN.md §7.34, 34b-1).
    const moreTimeAsked = !!session && (await prisma.deadlineRequest.count({ where: { obligationId: id, userId: session.user.id, status: "PENDING" } })) > 0

    // eslint-disable-next-line react-hooks/purity -- server-rendered once per request
    const now = Date.now()
    // Why the edit page sent it back here: changed meanwhile, or decided (review on PR 490).
    const editParam = (await props.searchParams)?.edit
    const editNote = editParam === "changed" || editParam === "closed" ? editParam : null
    return <ObligationDetailClient
        obligation={obligation}
        now={now}
        userRole={(session?.user as any)?.role}
        userId={userId || ''}
        userName={(session?.user as any)?.name || ''}
        creator={creator}
        creatorUnknown={creatorUnknown}
        // Its rating as this person may see it (LATER_CHANGES_PLAN.md §7.6).
        rating={userId ? await RatingService.pageFor('OBLIGATION', obligation.id, session!.user as any) : null}
        // Its comments, oldest first (LATER_CHANGES_PLAN.md §7.33, 33d-1), as the
        // service reads them for whoever may open it; none, and no card, for
        // someone who sees only their own and isn't on it.
        comments={await ObligationCommentService.list(obligation.id, session).catch(() => null)}
        // Its history beside them (33d-2), for the same people.
        history={await ObligationHistoryService.list(obligation.id, session).catch(() => null)}
        moreTimeAsked={moreTimeAsked}
        mayEditDetails={!!session && obligationDetailsEditable(obligation.status) && canEditObligationDetails(session.user, obligation)}
        editNote={editNote}
    />
}

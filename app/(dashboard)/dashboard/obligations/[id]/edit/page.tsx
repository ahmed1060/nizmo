import { getServerSession } from "next-auth"
import { notFound, redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { accountRefusal } from "@/lib/account-refusal"
import AccessDenied from "@/components/AccessDenied"
import ObligationForm from "@/components/obligations/ObligationForm"
import { canEditObligationDetails, obligationDetailsEditable } from "@/lib/obligation-edit"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { cookies, headers } from "next/headers"
import { resolveLocale } from "@/lib/locale"
import { clientName } from "@/lib/client-list"
import { can } from "@/lib/permissions/can"

export default async function EditObligationPage({ params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions)
    const user = session?.user
    if (!user?.id) redirect(SESSION_ENDED_PATH)
    if (accountRefusal(user)) return <AccessDenied />
    if (!can(user, "obligations.edit_details")) return <AccessDenied />
    const { id } = await params
    const item = await prisma.obligation.findUnique({
        where: { id },
        select: {
            id: true, status: true, companyId: true, title: true, description: true, difficulty: true,
            deadline: true, recurrence: true, repeatStoppedAt: true, clientId: true, updatedAt: true,
            assignees: { select: { id: true, teamLeaderId: true } },
            client: { select: { name: true, nameAr: true } },
        },
    })
    if (!item) notFound()
    if (!canEditObligationDetails(user, item)) return <AccessDenied />
    if (!obligationDetailsEditable(item.status)) redirect(`/dashboard/obligations/${id}?edit=closed`)

    const seesClients = can(user, "clients.view")
    const locale = resolveLocale((await cookies()).get("NEXT_LOCALE")?.value, (await headers()).get("accept-language"))
    return <ObligationForm key={item.id} initial={{
        id: item.id, companyId: item.companyId, title: item.title, description: item.description,
        difficulty: item.difficulty, recurrence: item.recurrence, repeatStopped: !!item.repeatStoppedAt, deadline: item.deadline.toISOString(),
        clientId: seesClients ? item.clientId : null,
        clientLabel: seesClients && item.client ? clientName(item.client, locale) : null,
        updatedAt: item.updatedAt.toISOString(),
    }} />
}

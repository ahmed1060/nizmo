import { redirect } from "next/navigation"
import { getServerSession } from "next-auth"
import AccessDenied from "@/components/AccessDenied"
import { accountRefusal } from "@/lib/account-refusal"
import { authOptions } from "@/lib/auth"
import { askedPage, pageRedirect } from "@/lib/list-page"
import { prisma } from "@/lib/prisma"
import { ObligationRenewalService, renewalsReach } from "@/lib/services/obligation-renewal.service"
import { calendarDateStr } from "@/lib/time"
import RenewalsClient from "./RenewalsClient"

const PAGE_SIZE = 10
const text = (raw: unknown) => typeof raw === "string" ? raw.trim().slice(0, 100) : ""

/**
 * The renewals register (LATER_CHANGES_PLAN.md §7.86; DESIGN.md §5.5): every
 * repeating obligation that will have a next one, the soonest first, for
 * whoever adds or edits obligations. Its filters and page are in the address.
 */
export default async function RenewalsPage(props: { searchParams: Promise<Record<string, string | undefined>> }) {
    const searchParams = await props.searchParams
    const session = await getServerSession(authOptions)
    if (accountRefusal(session?.user ?? {})) return <AccessDenied />
    if (!session?.user || !renewalsReach(session.user)) return <AccessDenied />

    // A Super Admin's company in view, by its name, as on Obligations.
    const company = searchParams.company ? await prisma.company.findUnique({ where: { name: searchParams.company }, select: { id: true } }) : null
    const inCompany = { companyId: company?.id }
    const filters = { search: text(searchParams.search), employeeId: text(searchParams.employeeId), clientId: text(searchParams.clientId) }
    const found = await ObligationRenewalService.list(session, { ...inCompany, ...filters })

    const { asked, page } = askedPage(searchParams.page)
    const totalPages = Math.ceil(found.length / PAGE_SIZE)
    // A page past the last, as when its last one is stopped, goes to the last there is now.
    const elsewhere = pageRedirect("/dashboard/obligations/renewals", searchParams, asked, totalPages)
    if (elsewhere) redirect(elsewhere)

    const shown = found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
    const people = await prisma.obligation.findMany({
        where: { id: { in: shown.map(r => r.id) } },
        select: { id: true, assignees: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
    })
    return (
        <RenewalsClient
            rows={shown.map(r => ({ ...r, people: people.find(p => p.id === r.id)?.assignees ?? [] }))}
            // All the results this person may change, on every page, for selecting them at once.
            selectable={found.filter(r => r.mayChange)}
            total={found.length}
            page={page}
            totalPages={totalPages}
            today={calendarDateStr(new Date())}
        />
    )
}

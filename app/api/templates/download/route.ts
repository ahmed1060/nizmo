export const dynamic = 'force-dynamic'

import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { prisma } from "@/lib/prisma"
import { downloadTemplateBuffer } from "@/lib/storage"
import { generateBulkTaskTemplate } from "@/lib/services/template-generator.service"
import type { Locale } from "@/lib/translations"
import { NextResponse } from "next/server"
import { scopesToTeam, teamMemberWhere, and } from "@/lib/team-scope"
import { locationLabel, numberedLabels } from "@/lib/locations"
import { can } from "@/lib/permissions/can"
import { ofSeenClients, seenClients } from "@/lib/services/client-visibility"
import { clientName } from "@/lib/client-list"

export const GET = withStandardHandler(async (req, session) => {
    const { searchParams } = new URL(req.url)
    const locale = (searchParams.get('locale') || 'en') as Locale

    const baseBuffer = await downloadTemplateBuffer(locale)
    if (!baseBuffer) {
        return ApiResponse.notFound("Template file not found")
    }

    const userRole = session.user.role
    const userCompanyId = (session.user as any).companyId

    // Same scope this endpoint's callers already see elsewhere: own company
    // for Admin/Team Leader, ?companyId= for Super Admin (required — a
    // template with no company's users/clients in it isn't useful).
    let targetCompanyId: string | null = null
    if (userRole === 'SUPER_ADMIN') {
        targetCompanyId = searchParams.get('companyId')
        if (!targetCompanyId) return ApiResponse.badRequest("companyId is required")
    } else {
        if (!userCompanyId) return ApiResponse.forbidden("User is not assigned to a company")
        targetCompanyId = userCompanyId
    }

    const userWhere: any = { companyId: targetCompanyId, status: { not: 'DELETED' } }
    // Same restriction the assignee picker and /api/users already enforce —
    // a Team Leader can't assign an Admin, so listing one in their template
    // dropdown would just set them up to pick someone task creation then
    // rejects.
    if (scopesToTeam(session.user, "tasks.create")) {
        userWhere.role = { notIn: ['ADMIN', 'SUPER_ADMIN'] }
        // And their own team within that. An export is a read like any other,
        // and a spreadsheet of every colleague is the easiest of all of these
        // to walk out of the building with.
        and(userWhere, teamMemberWhere(session.user.id))
    }

    const [users, clients, places] = await Promise.all([
        prisma.user.findMany({
            where: userWhere,
            // Each name in Arabic too, for the template's language (PR 414).
            select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, username: true, role: true },
            orderBy: { firstName: 'asc' }
        }),
        // In use only (CLIENTS_PLAN.md §4.3).
        prisma.client.findMany({
            // The clients they see, as the task form offers them (client-visibility.ts).
            where: { AND: [{ companyId: targetCompanyId!, archivedAt: null }, seenClients(session.user)] },
            select: { name: true, nameAr: true, locationName: true },
            orderBy: { name: 'asc' }
        }),
        // The locations a task can be done at (CLIENTS_PLAN.md §2.7): in
        // use, with their pin; each client's, its HQ first, then the shared.
        // Only for someone who may see them, as the task form's picker is:
        // creating tasks alone doesn't let a custom role list them.
        can(session.user as any, "locations.view", { companyId: targetCompanyId })
            ? prisma.location.findMany({
                where: { companyId: targetCompanyId!, archivedAt: null, latitude: { not: null }, OR: [{ clientId: null }, { client: { archivedAt: null, ...ofSeenClients(session.user).client } }] },
                select: { id: true, name: true, client: { select: { name: true, nameAr: true } } },
                orderBy: [{ client: { name: 'asc' } }, { isHq: 'desc' }, { name: 'asc' }, { id: 'asc' }],
            })
            : [],
    ])
    // Each location's client in the template's language (PR 414).
    const clientIn = (client: { name: string; nameAr: string | null } | null) => (client ? clientName(client, locale) : null)
    const locations = numberedLabels(places.map(l => ({ id: l.id, label: locationLabel(l.name, clientIn(l.client)), client: clientIn(l.client) })))

    try {
        const fileBuffer = await generateBulkTaskTemplate(baseBuffer, locale, users, clients, locations)
        return new NextResponse(fileBuffer as any, {
            status: 200,
            headers: {
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'Content-Disposition': `attachment; filename="task_template_${locale}.xlsx"`
            }
        })
    } catch (error: any) {
        if (error.message === 'TEMPLATE_BASE_EMPTY') return ApiResponse.error("Template file is invalid — please re-upload it")
        throw error
    }
}, {
    // For bulk-creating tasks, and it lists the company's people and clients:
    // whoever may create tasks, and nobody else.
    permission: "tasks.create",
})

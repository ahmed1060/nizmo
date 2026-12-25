import AccessDenied from '@/components/AccessDenied'
import { accountRefusal } from "@/lib/account-refusal"
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import TaxExportPage from '@/components/tax/TaxExportPage'

export const dynamic = 'force-dynamic'

/**
 * The tax portal's export button (components/tax/TaxExportPage.tsx), told
 * where the viewer's company's claims come from before it's drawn. The Super
 * Admin, of no company, always has the button.
 */
export default async function TaxExportButtonPage() {
    const user = (await getServerSession(authOptions))?.user
    if (accountRefusal(user ?? {})) return <AccessDenied />
    const companyId = user?.companyId
    const company = companyId ? await prisma.company.findUnique({ where: { id: companyId }, select: { taxClaimsSource: true } }) : null
    return <TaxExportPage fromServer={company?.taxClaimsSource === 'OFFICE_SERVER'} />
}

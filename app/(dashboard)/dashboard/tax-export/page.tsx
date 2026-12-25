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
    const companyId = (await getServerSession(authOptions))?.user?.companyId
    const company = companyId ? await prisma.company.findUnique({ where: { id: companyId }, select: { taxClaimsSource: true } }) : null
    return <TaxExportPage fromServer={company?.taxClaimsSource === 'OFFICE_SERVER'} />
}

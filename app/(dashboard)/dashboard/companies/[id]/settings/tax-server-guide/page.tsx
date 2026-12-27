import TaxServerGuidePage from '@/components/tax-server/TaxServerGuidePage'

/** How to set up a company's tax server, for the Super Admin (TAX_SERVER_PLAN.md), opened from the round "i" on its Tax server. */
export default async function SuperAdminTaxServerGuidePage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params
    return <TaxServerGuidePage companyId={id} />
}

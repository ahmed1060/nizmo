import RunProblemsPage from '@/components/tax-server/RunProblemsPage'

/** What a company's tax server didn't finish in its last run, for the Super Admin (TAX_SERVER_PLAN.md). */
export default async function SuperAdminTaxServerProblemsPage({ params }: { params: Promise<{ id: string }> }) {
    return <RunProblemsPage companyId={(await params).id} />
}

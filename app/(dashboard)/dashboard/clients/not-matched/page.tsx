import NotMatchedPage from '@/components/tax-server/NotMatchedPage'

/** The clients the office's tax server sent that no client here is (TAX_SERVER_PLAN.md). */
export default async function ClientsNotMatchedPage({ searchParams }: { searchParams: Promise<{ companyId?: string | string[] }> }) {
    const { companyId } = await searchParams
    return <NotMatchedPage companyId={typeof companyId === 'string' ? companyId : null} />
}

import { useState, useSyncExternalStore } from "react"

const never = () => () => {}

/**
 * Run `adjust` in the same render that a Super Admin picks another company,
 * as useAdjustOnChange does, for a list to go back to its first page. Not
 * when the page is loaded afresh: the server knows no company, so the one
 * picked before arrives a moment later (context/CompanyContext.tsx), and the
 * page and filters in the address are already that company's.
 */
export function useCompanyChange(companyId: unknown, adjust: () => void): void {
    const known = useSyncExternalStore(never, () => true, () => false)
    const [previous, setPrevious] = useState({ known, companyId })
    if (known !== previous.known || !Object.is(companyId, previous.companyId)) {
        setPrevious({ known, companyId })
        if (previous.known && !Object.is(companyId, previous.companyId)) adjust()
    }
}

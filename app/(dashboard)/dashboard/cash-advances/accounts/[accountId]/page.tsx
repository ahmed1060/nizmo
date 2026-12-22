'use client'

import { useParams } from "next/navigation"
import CashAccountPage from "@/components/cash-advances/CashAccountPage"

/** One cash account, from the Cash accounts list: its balance, who may use it, and every movement. */
export default function OneCashAccountPage() {
    const { accountId } = useParams<{ accountId: string }>()
    return <CashAccountPage accountId={accountId} />
}

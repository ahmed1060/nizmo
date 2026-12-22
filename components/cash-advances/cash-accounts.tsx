'use client'

import { type ReactNode } from "react"
import useSWR from "swr"
import AccessDenied from "@/components/AccessDenied"
import { useLive } from "@/components/LiveUpdates"
import { fill } from "@/components/attendance-calendar/fill"
import { useCompany } from "@/context/CompanyContext"
import { useLanguage } from "@/context/LanguageContext"
import { nameIn } from "@/lib/names"
import { fetcher } from "@/lib/swr-fetcher"
import { useCan, useViewer } from "@/lib/useCan"
import type { TranslationKey } from "@/lib/translations"

/**
 * What the Cash accounts list and one account's page share (LATER_CHANGES_PLAN.md
 * §7.48; the approved mockup, canvas QZxLAmwuEBuvi8VcVpQSZ6): what the server
 * sends, whose company it is, and how money and a movement are written.
 */

const KINDS = {
    OPENING: "cash_account_opening", TOP_UP: "cash_account_top_up", ADJUSTMENT: "cash_account_adjust",
    CUSTODY: "cash_account_given", REVERSAL: "cash_account_reversed",
} satisfies Record<string, TranslationKey>

/** What names a movement: its kind, whom custody went to, and what a reversal undoes. */
type MovementName = { kind: keyof typeof KINDS; createdAt: string; recipientName: string | null; recipientNameAr: string | null; reverses: { title: string } | null }
/** Amounts come as text, as the database keeps them, so nothing is rounded on the way. */
export type CashAccount = { id: string; name: string; balance: string | number; roles: { roleId: string }[]; last: MovementName | null }
export type CashRole = { id: string; name: string; builtIn?: string | null }
export type CashMovement = MovementName & {
    id: string; title: string; amount: string | number; balanceAfter: string | number
    recorderName: string | null; recorderNameAr: string | null; reversal: { id: string } | null
}
type CashAccounts = { accounts: CashAccount[]; roles: CashRole[]; movements: CashMovement[]; pages: number }

/** Whose cash accounts these are: the viewer's company, or the one a Super Admin picked. Shows nothing to whoever can't manage them. */
export function CashAccountsFor({ children, none }: { children: (company: string) => ReactNode; none: (waiting: boolean) => ReactNode }) {
    const viewer = useViewer()
    const { can } = useCan()
    const { selectedCompanyId } = useCompany()
    const company = viewer?.role === "SUPER_ADMIN" ? selectedCompanyId : viewer?.companyId
    if (viewer && !can("cash_accounts.manage")) return <AccessDenied />
    return company ? children(company) : none(!viewer)
}

export function useCashAccounts(company: string, accountId = "", page = 1) {
    const params = new URLSearchParams({ companyId: company, accountId, page: String(page) })
    const { data, error, mutate } = useSWR<{ data: CashAccounts }>(`/api/cash-advances/accounts?${params}`, fetcher, { keepPreviousData: true })
    const reload = () => { void mutate() }
    useLive("advances", reload)
    return { list: data?.data, error: error as { info?: { code?: string } } | undefined, reload }
}

export function useCashWords() {
    const { t, locale } = useLanguage()
    const digits = locale === "ar" ? "ar-EG" : "en-GB"
    const written = (amount: string | number, signDisplay: "auto" | "exceptZero") =>
        <span className="ui-nowrap ui-num"><bdi>{Number(amount).toLocaleString(digits, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay })}</bdi> {t("egp")}</span>
    return {
        money: (amount: string | number) => written(amount, "auto"),
        signed: (amount: string | number) => written(amount, "exceptZero"),
        day: (at: string) => new Date(at).toLocaleDateString(digits, { day: "numeric", month: "short", year: "numeric" }),
        what: (m: MovementName): ReactNode => m.kind === "CUSTODY" && m.recipientName
            ? fill(t("cash_account_given_to"), { name: <bdi>{nameIn(locale, { en: m.recipientName, ar: m.recipientNameAr })}</bdi> })
            : m.reverses ? fill(t("cash_account_reverses_title"), { title: <bdi>{m.reverses.title}</bdi> }) : t(KINDS[m.kind]),
        /** What it was for and who recorded it. An opening balance's title is only the account's name. */
        by: (m: CashMovement): ReactNode => {
            const name = <bdi>{nameIn(locale, { en: m.recorderName ?? "", ar: m.recorderNameAr }) || t("unknown_user")}</bdi>
            return m.kind === "OPENING" ? fill(t("cash_account_by"), { name }) : fill(t("cash_account_titled_by"), { title: <bdi>{m.title}</bdi>, name })
        },
    }
}

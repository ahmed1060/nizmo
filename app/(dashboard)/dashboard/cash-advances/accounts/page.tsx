'use client'

import { useState, type ReactNode } from "react"
import Link from "next/link"
import { ClockCounterClockwiseIcon, PlusIcon, WalletIcon, WarningCircleIcon } from "@phosphor-icons/react/ssr"
import CashAccountEditor from "@/components/cash-advances/CashAccountEditor"
import { CashAccountsFor, useCashAccounts, useCashWords, type CashAccount } from "@/components/cash-advances/cash-accounts"
import { Button, DataList, EmptyState, ItemTitle, ListCard, Page, PageHeader, type Column } from "@/components/ui"
import { useLanguage } from "@/context/LanguageContext"
import { refusalText } from "@/lib/cash-advances"

/** The company's cash accounts: each one's balance and newest movement. An account opens on its own page. */
export default function CashAccountsPage() {
    const { t } = useLanguage()
    return <Page>
        <CashAccountsFor none={waiting => <><CashAccountsHeader /><EmptyState icon={WalletIcon} title={t(waiting ? "loading" : "advances_pick_company")} /></>}>
            {company => <CashAccountsList key={company} company={company} />}
        </CashAccountsFor>
    </Page>
}

/** The page's title, with New cash account beside it once the accounts are there. */
function CashAccountsHeader({ action }: { action?: ReactNode }) {
    const { t } = useLanguage()
    return <PageHeader title={t("cash_accounts")} back={{ href: "/dashboard/costs?tab=advances", label: t("costs_tab_advances") }} action={action} />
}

function CashAccountsList({ company }: { company: string }) {
    const { t } = useLanguage()
    const { money, day, what } = useCashWords()
    const { list, error, reload } = useCashAccounts(company)
    const [adding, setAdding] = useState(false)

    if (error) return <><CashAccountsHeader /><div className="ui-panel"><EmptyState icon={WarningCircleIcon} title={refusalText(t, error.info)}
        action={<Button onClick={reload}>{t("try_again")}</Button>} /></div></>
    if (!list) return <><CashAccountsHeader /><p role="status">{t("loading")}</p></>

    const name = (account: CashAccount) => <Link href={`/dashboard/cash-advances/accounts/${encodeURIComponent(account.id)}`} prefetch={false} className="ui-text-link"><bdi>{account.name}</bdi></Link>
    const columns: Column<CashAccount>[] = [
        { key: "name", header: t("cash_account_name"), cell: account => <ItemTitle title={name(account)} /> },
        { key: "balance", header: t("advances_col_balance"), cell: account => <>
            <strong>{money(account.balance)}</strong>
            {Number(account.balance) < 0 && <div className="ui-item-detail">{t("cash_account_below_zero")}</div>}
        </> },
        { key: "last", header: t("cash_account_last"), cell: account => account.last && <>
            <div>{what(account.last)}</div>
            <div className="ui-item-detail">{day(account.last.createdAt)}</div>
        </> },
    ]
    return <>
        <CashAccountsHeader action={<Button variant="primary" icon={PlusIcon} onClick={() => setAdding(true)}>{t("cash_account_create")}</Button>} />
        <DataList caption={t("cash_accounts")} columns={columns} rows={list.accounts} rowKey={account => account.id}
            empty={<EmptyState icon={WalletIcon} title={t("cash_account_none")} />}
            card={account => <ListCard title={name(account)} status={<strong>{money(account.balance)}</strong>}
                note={Number(account.balance) < 0 && <div className="ui-item-detail">{t("cash_account_below_zero")}</div>}
                details={account.last ? [{ icon: ClockCounterClockwiseIcon, text: <span>{what(account.last)}</span> }] : []}
                foot={account.last && <span className="ui-hint">{day(account.last.createdAt)}</span>} />} />
        {adding && <CashAccountEditor action="create" roles={list.roles} company={company}
            onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload() }} />}
    </>
}

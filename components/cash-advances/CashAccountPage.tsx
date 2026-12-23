'use client'

import { useState, type ReactNode } from "react"
import { PlusIcon, WalletIcon, WarningCircleIcon } from "@phosphor-icons/react/ssr"
import { Button, DataList, EmptyState, ItemTitle, ListCard, Page, PageHeader, Pager, pageInRange, Section, StatusBadge, type Column } from "@/components/ui"
import { useLanguage } from "@/context/LanguageContext"
import { refusalText } from "@/lib/cash-advances"
import { roleLabel } from "@/lib/role-label"
import { useAdjustOnChange } from "@/lib/useAdjustOnChange"
import { useAddressPage } from "@/components/filters/useAddressState"
import CashAccountEditor, { type CashAction } from "./CashAccountEditor"
import { CashAccountsFor, useCashAccounts, useCashWords, type CashMovement } from "./cash-accounts"

/** One cash account on its own page: its balance and what's done to it, then its movements, newest first. */
export default function CashAccountPage({ accountId }: { accountId: string }) {
    const { t } = useLanguage()
    return <Page>
        <CashAccountsFor none={waiting => <><AccountHeader title={t("cash_accounts")} /><EmptyState icon={WalletIcon} title={t(waiting ? "loading" : "advances_pick_company")} /></>}>
            {company => <OneAccount key={`${company}:${accountId}`} company={company} accountId={accountId} />}
        </CashAccountsFor>
    </Page>
}

function AccountHeader({ title }: { title: ReactNode }) {
    const { t } = useLanguage()
    return <PageHeader title={title} back={{ href: "/dashboard/cash-advances/accounts", label: t("cash_accounts") }} />
}

function OneAccount({ company, accountId }: { company: string; accountId: string }) {
    const { t, locale } = useLanguage()
    const { money, signed, day, what, by } = useCashWords()
    const [page, setPage] = useAddressPage()
    const [editing, setEditing] = useState<{ action: CashAction; movement?: CashMovement } | null>(null)
    const { list, error, reload } = useCashAccounts(company, accountId, page)
    useAdjustOnChange([list?.pages ?? 0], () => setPage(p => pageInRange(p, list?.pages ?? 0)))
    const account = list?.accounts.find(a => a.id === accountId)

    if (error) return <><AccountHeader title={t("cash_accounts")} /><div className="ui-panel"><EmptyState icon={WarningCircleIcon} title={refusalText(t, error.info)}
        action={error.info?.code === "CASH_ACCOUNT_NOT_FOUND" ? undefined : <Button onClick={reload}>{t("try_again")}</Button>} /></div></>
    if (!list || !account) return <><AccountHeader title={t("cash_accounts")} /><p role="status">{t("loading")}</p></>

    const roles = list.roles.filter(role => account.roles.some(r => r.roleId === role.id)).map(role => roleLabel(role, t))
    // Custody is reversed once: after that its row says Reversed.
    const reverse = (m: CashMovement) => m.kind !== "CUSTODY" ? null
        : m.reversal ? <StatusBadge tone="neutral">{t("cash_account_reversed")}</StatusBadge>
            : <Button size="sm" onClick={() => setEditing({ action: "reverse", movement: m })}>{t("cash_account_reverse")}<span className="ui-visually-hidden"> {m.title}</span></Button>
    const columns: Column<CashMovement>[] = [
        { key: "date", header: t("expenses_date"), cell: m => <span className="ui-nowrap">{day(m.createdAt)}</span> },
        { key: "what", header: t("cash_account_movement"), cell: m => <ItemTitle title={what(m)} detail={<span>{by(m)}</span>} /> },
        { key: "amount", header: t("advances_amount"), cell: m => signed(m.amount) },
        { key: "after", header: t("cash_account_after"), cell: m => money(m.balanceAfter) },
        { key: "actions", header: t("audit_actions"), hideHeader: true, align: "end", cell: reverse },
    ]
    return <>
        <AccountHeader title={<bdi>{account.name}</bdi>} />
        <section className="ui-panel ui-account-summary">
            <div>
                <p className="ui-hint">{t("advances_col_balance")}</p>
                <p className="ui-account-balance">{money(account.balance)}</p>
                {Number(account.balance) < 0 && <p className="ui-hint">{t("cash_account_below_zero")}</p>}
                <p className="ui-hint">{roles.length ? t("cash_account_roles_line").replace("{roles}", roles.join(locale === "ar" ? "، " : ", ")) : t("cash_account_roles_none")}</p>
            </div>
            <div className="ui-account-actions">
                <Button variant="primary" icon={PlusIcon} onClick={() => setEditing({ action: "topUp" })}>{t("cash_account_top_up")}</Button>
                <Button onClick={() => setEditing({ action: "adjust" })}>{t("cash_account_adjust")}</Button>
                <Button onClick={() => setEditing({ action: "access" })}>{t("cash_account_roles")}</Button>
            </div>
        </section>
        <Section title={t("cash_account_movements")}>
            <DataList caption={t("cash_account_movements")} columns={columns} rows={list.movements} rowKey={m => m.id}
                empty={<EmptyState icon={WalletIcon} title={t("cash_account_no_movements")} />}
                card={m => <ListCard title={what(m)} status={signed(m.amount)}
                    note={<div className="ui-item-detail"><span>{by(m)}</span></div>}
                    foot={<>
                        <span className="ui-hint">{day(m.createdAt)}</span>
                        <span className="ui-hint">{t("cash_account_after")} {money(m.balanceAfter)}</span>
                        {reverse(m)}
                    </>} />}
                footer={list.pages > 1 ? <Pager page={page} pageCount={list.pages} onPage={setPage} /> : undefined} />
        </Section>
        {editing && <CashAccountEditor key={`${editing.action}:${editing.movement?.id ?? ""}`} {...editing} account={account} roles={list.roles} company={company}
            onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setPage(1); reload() }} />}
    </>
}

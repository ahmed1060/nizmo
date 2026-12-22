'use client'

import { useState, type ReactNode } from "react"
import useSWR from "swr"
import { PlusIcon, WalletIcon } from "@phosphor-icons/react/ssr"
import AccessDenied from "@/components/AccessDenied"
import { useLive } from "@/components/LiveUpdates"
import { Button, Card, Details, Dialog, DialogActions, EmptyState, Field, Page, PageHeader, Pager, Row, Rows, TextInput } from "@/components/ui"
import { useCompany } from "@/context/CompanyContext"
import { useLanguage } from "@/context/LanguageContext"
import { useToast } from "@/context/ToastContext"
import { CASH_ACCOUNT_TITLE_MAX, cashAccountAction, cashAccountAmount } from "@/lib/cash-accounts"
import { CASH_ADVANCE_MAX, refusalText } from "@/lib/cash-advances"
import { nameIn } from "@/lib/names"
import { roleLabel } from "@/lib/role-label"
import { fetcher } from "@/lib/swr-fetcher"
import { useCan, useViewer } from "@/lib/useCan"
import type { TranslationKey } from "@/lib/translations"

type Account = { id: string; name: string; balance: number; roles: { roleId: string }[] }
type Role = { id: string; name: string; builtIn?: string | null }
const kinds = {
    OPENING: "cash_account_opening", TOP_UP: "cash_account_top_up", ADJUSTMENT: "cash_account_adjust",
    CUSTODY: "cash_account_given", REVERSAL: "cash_account_reversed",
} satisfies Record<string, TranslationKey>
type Movement = {
    id: string; kind: keyof typeof kinds; title: string; amount: number; balanceAfter: number; recipientName: string | null
    recorderName: string | null; recorderNameAr: string | null; recipientNameAr: string | null; createdAt: string; reversal: { id: string } | null; reverses: { title: string } | null
}
type CashAccounts = { accounts: Account[]; roles: Role[]; movements: Movement[]; pages: number }
type Action = "create" | "topUp" | "adjust" | "access" | "reverse"

const labels = {
    create: "cash_account_create", topUp: "cash_account_top_up", adjust: "cash_account_adjust",
    access: "cash_account_roles", reverse: "cash_account_reverse",
} satisfies Record<Action, TranslationKey>

export default function CashAccountsPage() {
    const { t } = useLanguage()
    const viewer = useViewer()
    const { can } = useCan()
    const { selectedCompanyId } = useCompany()
    const superAdmin = viewer?.role === "SUPER_ADMIN"
    const company = superAdmin ? selectedCompanyId : viewer?.companyId
    if (viewer && !can("cash_accounts.manage")) return <AccessDenied />
    return <Page>
        {company ? <CashAccountsPanel key={company} company={company} />
            : <><CashAccountsHeader /><EmptyState icon={WalletIcon} title={t(viewer ? "advances_pick_company" : "loading")} /></>}
    </Page>
}

/** The page's title, with New cash account beside it once the accounts are there. */
function CashAccountsHeader({ action }: { action?: ReactNode }) {
    const { t } = useLanguage()
    return <PageHeader title={t("cash_accounts")} back={{ href: "/dashboard/costs?tab=advances", label: t("costs_tab_advances") }} action={action} />
}

function CashAccountsPanel({ company }: { company: string }) {
    const { t, locale } = useLanguage()
    const [picked, setPicked] = useState("")
    const [page, setPage] = useState(1)
    const [editing, setEditing] = useState<{ action: Action; account?: Account; movement?: Movement } | null>(null)
    const params = new URLSearchParams({ companyId: company, accountId: picked, page: String(page) })
    const { data, error, mutate } = useSWR<{ data: CashAccounts }>(`/api/cash-advances/accounts?${params}`, fetcher)
    useLive("advances", () => { void mutate() })
    const format = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const money = (amount: number) => `${format.format(amount)} ${t("egp")}`
    const list = data?.data
    const active = list?.accounts.find(account => account.id === picked)
    const open = (action: Action, account?: Account, movement?: Movement) => setEditing({ action, account, movement })
    const saved = (accountId: string) => {
        setEditing(null)
        if (accountId) { setPicked(accountId); setPage(1) }
        void mutate()
    }

    if (error) return <><CashAccountsHeader /><Card><p className="ui-error" role="alert">{refusalText(t, error.info)}</p>
        <Button onClick={() => { void mutate() }}>{t("try_again")}</Button></Card></>
    if (!list) return <><CashAccountsHeader /><p role="status">{t("loading")}</p></>
    return <>
        <CashAccountsHeader action={<Button variant="primary" icon={PlusIcon} onClick={() => open("create")}>{t("cash_account_create")}</Button>} />
        <Card>
            {list.accounts.length ? <Rows label={t("cash_accounts")}>
                {list.accounts.map(account => <Row key={account.id} title={<bdi>{account.name}</bdi>}
                    detail={money(account.balance)} tone={account.id === picked ? "selected" : undefined}
                    end={<Button size="sm" onClick={() => { setPicked(account.id); setPage(1) }}>{t("advances_history")}</Button>} />)}
            </Rows> : <EmptyState icon={WalletIcon} title={t("cash_account_none")} />}
        </Card>
        {active && <Card title={active.name} actions={<>
            <Button onClick={() => open("topUp", active)}>{t("cash_account_top_up")}</Button>
            <Button onClick={() => open("adjust", active)}>{t("cash_account_adjust")}</Button>
            <Button onClick={() => open("access", active)}>{t("cash_account_roles")}</Button>
        </>}>
            <Details items={[{ label: t("advances_col_balance"), value: money(active.balance) }]} />
            <Rows label={t("advances_history")}>
                {list.movements.map(entry => <Row key={entry.id} title={<bdi>{entry.title}</bdi>} detail={t(kinds[entry.kind])}
                    note={[
                        new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(entry.createdAt)),
                        entry.recipientName && t("advances_to_name").replace("{name}", nameIn(locale, { en: entry.recipientName, ar: entry.recipientNameAr })),
                        t("advances_recorded_by").replace("{name}", nameIn(locale, { en: entry.recorderName ?? "", ar: entry.recorderNameAr }) || t("unknown_user")),
                        t("cash_account_history_balance").replace("{amount}", money(entry.balanceAfter)),
                        entry.reversal && t("cash_account_reversed"),
                        entry.reverses && t("cash_account_reverses_title").replace("{title}", entry.reverses.title),
                    ]}
                    end={<><strong className="ui-num">{money(entry.amount)}</strong>
                        {entry.kind === "CUSTODY" && !entry.reversal && <Button size="sm" onClick={() => open("reverse", active, entry)}>{t("cash_account_reverse")}</Button>}
                    </>} />)}
            </Rows>
            <Pager page={page} pageCount={list.pages} onPage={setPage} />
        </Card>}
        {editing && <AccountEditor key={`${editing.action}:${editing.account?.id ?? ''}:${editing.movement?.id ?? ''}`}
            {...editing} roles={list.roles} company={company} onClose={() => setEditing(null)} onSaved={saved} />}
    </>
}

function AccountEditor({ action, account, movement, roles, company, onClose, onSaved }: {
    action: Action; account?: Account; movement?: Movement; roles: Role[]; company: string
    onClose: () => void; onSaved: (accountId: string) => void
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const [title, setTitle] = useState("")
    const [amount, setAmount] = useState(action === "create" ? "0" : "")
    const [roleIds, setRoles] = useState(account?.roles.map(role => role.roleId) ?? [])
    const [request, setRequest] = useState<{ id: string; data: string } | null>(null)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState("")
    const chooseRoles = action === "create" || action === "access"
    const showAmount = action === "create" || action === "topUp" || action === "adjust"

    const submit = async (ev: React.FormEvent) => {
        ev.preventDefault()
        if (saving) return
        const value = cashAccountAmount(amount, action === "create")
        const fields = { action, name: title, title, amount: value, opening: value, roleIds,
            accountId: account?.id, movementId: movement?.id }
        const signature = JSON.stringify(fields)
        const stamp = request?.data === signature ? request : { id: crypto.randomUUID(), data: signature }
        const parsed = cashAccountAction.safeParse({ ...fields, requestId: stamp.id })
        if (!parsed.success) { setError(t("cash_account_input_invalid")); return }
        setRequest(stamp)
        setError("")
        setSaving(true)
        try {
            const res = await fetch(`/api/cash-advances/accounts?companyId=${encodeURIComponent(company)}`, {
                method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.data),
            })
            const answer = await res.json().catch(() => null)
            if (!res.ok || !answer?.data?.id) { setError(refusalText(t, answer)); return }
            showToast(t("cash_account_saved"), "success")
            onSaved(answer.data.id)
        } catch {
            setError(t("error_generic"))
        } finally {
            setSaving(false)
        }
    }

    return <Dialog open title={t(labels[action])} onClose={() => { if (!saving) onClose() }}>
        <form onSubmit={submit} className="ui-form">
            {account && <p dir="auto">{account.name}</p>}
            {action === "reverse" && <p>{t("cash_account_reverse_hint")}</p>}
            {action !== "access" && <Field label={t(action === "create" ? "cash_account_name" : action === "reverse" || action === "adjust" ? "advances_reason" : "cash_account_transfer_title")}>{p => (
                <TextInput {...p} dir="auto" value={title} maxLength={CASH_ACCOUNT_TITLE_MAX} onChange={e => setTitle(e.target.value)} required disabled={saving} />
            )}</Field>}
            {showAmount && <Field label={t(action === "create" ? "cash_account_opening" : "advances_amount")}>{p => (
                <TextInput {...p} inputMode="decimal" type="number" value={amount} onChange={e => setAmount(e.target.value)}
                    min={action === "topUp" ? 0.01 : -CASH_ADVANCE_MAX} max={CASH_ADVANCE_MAX} step="0.01" required disabled={saving} />
            )}</Field>}
            {chooseRoles && <fieldset className="ui-choices" disabled={saving}>
                <legend>{t("cash_account_roles")}</legend>
                <p className="ui-hint">{t("cash_account_role_hint")}</p>
                {roles.map(role => <label key={role.id} className="ui-choice">
                    <input type="checkbox" checked={roleIds.includes(role.id)} onChange={e => {
                        setRoles(e.target.checked ? [...roleIds, role.id] : roleIds.filter(id => id !== role.id))
                    }} /> <bdi>{roleLabel(role, t)}</bdi>
                </label>)}
            </fieldset>}
            {error && <p role="alert" className="ui-error">{error}</p>}
            <DialogActions>
                <Button onClick={onClose} disabled={saving}>{t("cancel")}</Button>
                <Button type="submit" variant={action === "reverse" ? "danger" : "primary"} busy={saving}>{t(action === "reverse" ? "cash_account_reverse" : "save")}</Button>
            </DialogActions>
        </form>
    </Dialog>
}

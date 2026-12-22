'use client'

import { useState } from "react"
import { Button, Dialog, DialogActions, Field, TextInput } from "@/components/ui"
import { useLanguage } from "@/context/LanguageContext"
import { useToast } from "@/context/ToastContext"
import { CASH_ACCOUNT_TITLE_MAX, cashAccountAction, cashAccountAmount } from "@/lib/cash-accounts"
import { CASH_ADVANCE_MAX, refusalText } from "@/lib/cash-advances"
import { roleLabel } from "@/lib/role-label"
import type { TranslationKey } from "@/lib/translations"
import type { CashAccount, CashMovement, CashRole } from "./cash-accounts"

export type CashAction = "create" | "topUp" | "adjust" | "access" | "reverse"

const labels = {
    create: "cash_account_create", topUp: "cash_account_top_up", adjust: "cash_account_adjust",
    access: "cash_account_roles", reverse: "cash_account_reverse",
} satisfies Record<CashAction, TranslationKey>

/** Every change to a cash account: a new one, money in, its balance put right, its roles, and a transfer reversed. */
export default function CashAccountEditor({ action, account, movement, roles, company, onClose, onSaved }: {
    action: CashAction; account?: CashAccount; movement?: CashMovement; roles: CashRole[]; company: string
    onClose: () => void; onSaved: () => void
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
            onSaved()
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

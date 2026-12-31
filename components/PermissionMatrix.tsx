'use client'

import { useId, useState } from 'react'
import { CaretDownIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { Button, ConfirmDialog, Icon, Select, StatusBadge } from '@/components/ui'
import { PERMISSIONS, changesOnLockedRole, isBuiltInOnly, isHomeSection, type Permission, type Scope } from '@/lib/permissions/catalogue'
import type { Grants } from '@/lib/permissions/grants'
import { homeLimit, widestOpen } from '@/lib/permissions/home'
import { hasModule, deserializeAccess, type SerializedAccess } from '@/lib/features/bundles'
import {
    PERMISSION_GROUPS, permissionLabelKey, groupLabelKey, scopeLabelKey, riskLabelKey,
    setGrant, neededBy, needsFirst, drift, widestScope, addedFor, untick, withNeed, withReach,
} from '@/lib/permissions/matrix'

/**
 * The permission matrix (ROLES_PLAN.md §6.3): one row per permission, grouped
 * and collapsible, a checkbox and — where a permission may be granted at more
 * than one scope — a scope selector.
 *
 * Ticking a row adds what it needs, as the server will (lib/permissions/
 * matrix.ts), so what is shown is what gets saved. A row that needs another
 * area's permission first is greyed, saying which, until that one is ticked
 * (LATER_CHANGES_PLAN.md §5.1 rule 1, PR 372); ticked without it, as a role
 * saved before may be, it says so and is marked wrong, as it can't be saved.
 * A row ticked for another of its area says why, "Added because Create tasks
 * needs it", and one another area's needs says "Needed by"; unticking either
 * asks first, "Create tasks needs it. Remove both?", and takes what needs it
 * with it (rule 2, PR 374), where it was greyed. A role saved before rule 1
 * is offered the fix on its row, "Add See locations", a tick like any (rule
 * 4, PR 375). Rows in a module outside the
 * company's package are greyed, not hidden: the grant is kept and starts
 * working if the package changes. With `template`, rows that differ from it are
 * marked — a company's role drifting from what it was copied from.
 *
 * What Home shows (LATER_CHANGES_PLAN.md §7.74) shows no more than the role's
 * other permissions let it see, so a scope that needs one of those is greyed,
 * saying which, with a button that adds it. With `lockedRole`, the built-in
 * Admin role's, its sections and the company's audit log are all that can change.
 *
 * On the building blocks (UI_PLAN.md §5 step 5, company settings part 4c):
 * each group a row that opens, as a person's pay on Payroll does, and what a
 * row's greying or marking means said under it, where it was only a tooltip.
 */
type Props = {
    grants: Grants
    onChange: (next: Grants) => void
    disabled?: boolean
    /** The built-in Admin role: only what may change on it can (changesOnLockedRole), and the rest stays as it is. */
    lockedRole?: boolean
    /** The company's package; omitted for a template, which belongs to no company. */
    access?: SerializedAccess | null
    template?: Grants | null
}

export default function PermissionMatrix({ grants, onChange, disabled: allDisabled = false, lockedRole = false, access, template }: Props) {
    const { t, locale } = useLanguage()
    const id = useId()
    const [open, setOpen] = useState<Record<string, boolean>>({})
    const [compare, setCompare] = useState(false)
    // Unticking a row another needs, waiting for "Remove both" (PR 374).
    const [asking, setAsking] = useState<{ permission: Permission; grants: Grants; also: Permission[] } | null>(null)

    const features = access ? deserializeAccess(access) : null
    const visiblePermission = (p: Permission) => (
        (!isBuiltInOnly(p) || !!grants[p])
        && (!(p.startsWith('client_statements.') || p === 'records.share' || p === 'client_portal.preview') || !features || hasModule(features, 'TAX_POSITION'))
    )
    const selected = (Object.keys(grants) as Permission[]).filter(visiblePermission).length
    const needed = neededBy(grants)
    const added = addedFor(grants)
    const drifted = compare && template ? drift(grants, template) : new Set<Permission>()
    const label = (p: Permission) => t(permissionLabelKey(p))
    const number = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const names = (ps: Permission[]) => new Intl.ListFormat(locale === 'ar' ? 'ar' : 'en', { type: 'conjunction' }).format(ps.map(label))

    return (
        <section className="ui-perm-matrix" aria-labelledby={`${id}-title`}>
            <div className="ui-perm-head">
                <h3 className="ui-subsection-title" id={`${id}-title`}>{t('roles_permissions')}</h3>
                <span className="ui-hint">{t('roles_selected').replace('{count}', number(selected))}</span>
            </div>
            {template && (
                <label className="ui-choice">
                    <input type="checkbox" className="ui-check" name="compare" checked={compare} onChange={e => setCompare(e.target.checked)} />
                    {t('roles_compare_template')}
                </label>
            )}

            <ul className="ui-rows ui-rows-flush ui-perm-groups">
                {PERMISSION_GROUPS.map(group => {
                    const visible = group.permissions.filter(visiblePermission)
                    const held = visible.filter(p => grants[p]).length
                    const isOpen = open[group.key] ?? held > 0
                    const listId = `${id}-${group.key}`
                    const name = t(groupLabelKey(group.key))
                    return (
                        <li key={group.key}>
                            <div className="ui-row">
                                <button type="button" className="ui-row-main ui-row-toggle" aria-expanded={isOpen} aria-controls={listId}
                                    onClick={() => setOpen({ ...open, [group.key]: !isOpen })}>
                                    <span className="ui-item-title">{name}<Icon icon={CaretDownIcon} size={16} className="ui-row-caret" /></span>
                                    <span className="ui-item-detail">{t('roles_group_held').replace('{held}', number(held)).replace('{total}', number(visible.length))}</span>
                                </button>
                            </div>
                            {/* There while closed, hidden, so the button always names what it opens. */}
                            <ul id={listId} className="ui-perm-rows" aria-label={name} hidden={!isOpen}>
                                {visible.map(p => {
                                    const def = PERMISSIONS[p]
                                    const disabled = allDisabled || (lockedRole && !changesOnLockedRole(p))
                                    // A section of Home's scopes its other permissions don't reach yet.
                                    const limit = isHomeSection(p) ? homeLimit(grants, p) : null
                                    const noneOpen = !!limit && limit.closed.length === def.scopes.length
                                    const scope = grants[p]
                                    const scopes = def.scopes as readonly Scope[]
                                    const outside = !!features && def.module !== null && !hasModule(features, def.module)
                                    const requiredBy = scope ? needed[p] : undefined
                                    // Ticked for another of its area, or kept for another area's (PR 374).
                                    const addedBy = scope ? added[p] : undefined
                                    const neededOnly = requiredBy?.filter(q => !addedBy?.includes(q))
                                    const missing = needsFirst(grants, p)
                                    const risk = riskLabelKey(p)
                                    const differs = drifted.has(p)
                                    // Why it's greyed or marked, tied to its box so a screen
                                    // reader says it too (audit on part 4c).
                                    const notes = [
                                        ...missing.map(u => t(u.companyWide ? 'roles_needs_first_company' : 'roles_needs_first').replace('{name}', label(u.needs))),
                                        ...(limit ? [noneOpen
                                            ? t('roles_needs_first').replace('{name}', label(limit.needs))
                                            : t(limit.held ? 'roles_home_closed_company' : 'roles_home_closed')
                                                .replace('{scopes}', new Intl.ListFormat(locale === 'ar' ? 'ar' : 'en', { type: 'conjunction' }).format(limit.closed.map(s => t(scopeLabelKey(s)))))
                                                .replace('{name}', label(limit.needs))] : []),
                                        // Which clients: their own, or every one of the company's (CLIENTS_PLAN.md §9.2).
                                        ...(p === 'clients.view' ? [t('roles_clients_view_hint')] : p === 'clients.view_all' ? [t('roles_clients_view_all_hint')] : []),
                                        ...(p === 'dashboard.top_performers' && limit ? [t('roles_home_top_everyone')] : []),
                                        ...(addedBy?.length ? [t(addedBy.length === 1 ? 'roles_added_because_one' : 'roles_added_because_many').replace('{names}', names(addedBy))] : []),
                                        ...(neededOnly?.length ? [t('roles_needed_by').replace('{name}', names(neededOnly))] : []),
                                        ...(outside ? [t('roles_not_in_package')] : []),
                                        ...(differs ? [t('roles_differs')] : []),
                                    ]
                                    const noteId = (i: number) => `${listId}-${p}-${i}`
                                    return (
                                        <li key={p} data-outside={outside || undefined} data-drift={differs || undefined}>
                                            <span className="ui-perm-main">
                                                <label className="ui-choice">
                                                    <input type="checkbox" className="ui-check" name={`perm-${p}`}
                                                        aria-describedby={notes.length ? notes.map((_, i) => noteId(i)).join(' ') : undefined}
                                                        // Ticked without what it needs: it can't be saved like this.
                                                        aria-invalid={scope && missing.length ? true : undefined}
                                                        checked={!!scope}
                                                        // One that needs another area's first waits for it.
                                                        disabled={disabled || (!scope && (missing.length > 0 || noneOpen))}
                                                        onChange={e => {
                                                            if (e.target.checked) return onChange(setGrant(grants, p, (isHomeSection(p) && widestOpen(grants, p)) || widestScope(p)))
                                                            // Another row needs it: asked first, as that row goes too.
                                                            const out = untick(grants, p)
                                                            if (out.also.length) setAsking({ permission: p, ...out })
                                                            else onChange(out.grants)
                                                        }} />
                                                    {label(p)}
                                                </label>
                                                {risk && <StatusBadge tone="problem">{t(risk)}</StatusBadge>}
                                                {/* Ticked without what it needs, its note is an error: it can't be saved like this (PR 372). */}
                                                {notes.map((note, i) => <span key={i} id={noteId(i)} className={`${scope && i < missing.length ? 'ui-error' : 'ui-hint'} ui-choice-hint`}>{note}</span>)}
                                                {/* Saved before rule 1: the fix, on its row (PR 375). */}
                                                {scope && missing.map(u => (
                                                    <Button key={u.needs} size="sm" disabled={disabled}
                                                        onClick={() => onChange(withNeed(grants, p, u.needs))}>
                                                        {t('roles_add_needed').replace('{name}', label(u.needs))}
                                                    </Button>
                                                ))}
                                                {/* The permission a wider scope needs, added at the narrowest that opens one. Never on the locked role. */}
                                                {limit && !limit.held && (scope || noneOpen) && !lockedRole && (
                                                    <Button size="sm" disabled={disabled} onClick={() => { if (isHomeSection(p)) onChange(withReach(grants, p)) }}>
                                                        {t('roles_add_needed').replace('{name}', label(limit.needs))}
                                                    </Button>
                                                )}
                                            </span>
                                            {scopes.length > 1 ? (
                                                <Select
                                                    name={`scope-${p}`}
                                                    aria-label={`${t('who_can_scope')}: ${label(p)}`}
                                                    value={scope ?? ''}
                                                    disabled={disabled || !scope}
                                                    onChange={e => onChange(setGrant(grants, p, e.target.value as Scope))}
                                                    options={[...(scope ? [] : [{ value: '', label: '—' }]), ...scopes.map(s => ({ value: s, label: t(scopeLabelKey(s)), disabled: limit?.closed.includes(s) }))]}
                                                />
                                            ) : (
                                                <span className="ui-perm-scope">{t(scopeLabelKey(scopes[0]))}</span>
                                            )}
                                        </li>
                                    )
                                })}
                            </ul>
                        </li>
                    )
                })}
            </ul>

            <ConfirmDialog
                open={!!asking}
                overModal
                title={asking ? t('roles_remove_title').replace('{name}', label(asking.permission)) : ''}
                body={asking ? t(asking.also.length === 1 ? 'roles_remove_needs_one' : 'roles_remove_needs_many').replace('{names}', names(asking.also)) : ''}
                confirmLabel={t(asking && asking.also.length > 1 ? 'roles_remove_all' : 'roles_remove_both')}
                onConfirm={() => { if (asking) onChange(asking.grants); setAsking(null) }}
                onCancel={() => setAsking(null)}
            />
        </section>
    )
}

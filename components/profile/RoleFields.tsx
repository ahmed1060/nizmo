'use client'
import { useLanguage } from '@/context/LanguageContext'
import DatePickerSingle from '@/components/DatePickerSingle'
import { Field, Select, TextInput, type SelectOption } from '@/components/ui'
import { roleLabel, type RoleNamed } from '@/lib/role-label'
import type { TranslationKey } from '@/lib/translations'
import type { AssignableRole } from '@/lib/useAssignableRoles'

/**
 * A person's role, in their profile's form (a person's profile, part 4, PR
 * 194): the roles to pick from, as the server would let them be given
 * (lib/useAssignableRoles.ts), and once another is picked, until when, for an
 * acting one (ROLES_PLAN.md §6.13). A role that isn't changed here is off,
 * and its hint says why. Asking for a role, for approval, is gone with the
 * Requests page's role requests (LATER_CHANGES_PLAN.md §7.59). It was a select of its
 * own making with a button of its own beside it, to ask, and its date and
 * notes were styled by hand.
 */

/** The role they hold. */
export type HeldRole = RoleNamed & { id: string }

/** Theirs first, where it isn't one the viewer may give, then the ones the viewer may. */
export function roleOptions(roles: AssignableRole[], current: HeldRole | null, t: (key: TranslationKey) => string): SelectOption[] {
    const theirs = current && !roles.some(r => r.id === current.id) ? [{ value: current.id, label: roleLabel(current, t) }] : []
    return [...theirs, ...roles.map(r => ({ value: r.id, label: roleLabel(r, t) }))]
}

export function RoleFields({ how, superAdmin, roles, current, value, onChange, actingUntil, onActingUntil, actingFrom, acting, errors, busy }: {
    /** As the profile may change it (lib/profile-access.ts): given, or not at all, when it's off. */
    how: 'assign' | null
    /** A Super Admin's, which isn't changed here. */
    superAdmin: boolean
    roles: AssignableRole[]
    current: HeldRole | null
    /** The role picked: theirs, until another is. */
    value: string
    onChange: (roleId: string, chosen: AssignableRole | null) => void
    actingUntil: string
    onActingUntil: (date: string) => void
    /** The first day an acting role may end on: tomorrow. */
    actingFrom: string
    /** Until when they're acting in the role they hold, worded as their details say it. */
    acting: string | null
    errors: { roleId?: string; actingUntil?: string }
    busy: boolean
}) {
    const { t } = useLanguage()
    if (superAdmin) {
        return (
            <Field label={t('role_label')} hint={t('profile_role_super_admin')}>{p => (
                <TextInput {...p} value={t('role_super_admin')} disabled />
            )}</Field>
        )
    }
    const changing = !!how && !!value && value !== current?.id
    // Why it's off; picking another, its date says the rest; otherwise until
    // when they're acting in theirs.
    const hint = !how ? t('profile_role_admin')
        : changing ? null
        : acting
    return (
        <>
            <Field label={t('role_label')} hint={hint} error={errors.roleId}>{p => (
                <Select {...p} name="roleId" value={value} disabled={busy || !how}
                    options={roleOptions(roles, current, t)}
                    onChange={e => onChange(e.target.value, roles.find(r => r.id === e.target.value) ?? null)} />
            )}</Field>
            {changing && (
                <DatePickerSingle name="actingUntil" label={t('acting_until_label')} hint={t('acting_until_hint')} error={errors.actingUntil} minDate={actingFrom} value={actingUntil} disabled={busy}
                    onChange={onActingUntil} />
            )}
        </>
    )
}

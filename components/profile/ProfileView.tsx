'use client'
import { useLanguage } from '@/context/LanguageContext'
import { Button, Card, Details, StatusBadge } from '@/components/ui'
import { countOf } from '@/lib/plural'
import { STATUS_TONE, STATUS_WORD } from '@/lib/person-status'
import { dayLabel } from '@/lib/end-contract'
import { monthLabel } from '@/lib/owners'
import type { ProfileAccess } from '@/lib/profile-access'
import { PhotoRow } from './ProfilePhoto'

/**
 * Someone else's profile, seen (a person's profile, part 2, PR 192): their
 * photo, and their facts as details (DESIGN.md §5.5, Details), each only for
 * whoever may see it. What can be done to a fact, such as resetting their
 * password or ending their contract, is beside it; Edit is the page header's.
 * It was the form with every field turned off.
 */

export type ProfileFacts = {
    email: string
    username: string
    gender: string
    /** Their company's name, for the Super Admin's eye. */
    company: string | null
    /** Their role, as it's said (roleLabel). */
    role: string
    /** Until when they're acting in it, worded. */
    acting: string | null
    /** Their team leader's name. */
    teamLeader: string | null
    status: string
    /** As loaded: '' for none. */
    salary: string
    dayOffCredit: string
    /** When their contract started, a date; null for none on record (LATER_CHANGES_PLAN.md §7.2, PR 425). */
    contractStart: string | null
    /** When their account was made, a date, for the Super Admin's eye alone: null otherwise. */
    accountMade: string | null
    /** The month they've been an owner since, 'YYYY-MM'; null for none (LATER_CHANGES_PLAN.md §7.3, PR 426). */
    ownerSince?: string | null
}

const noop = () => {}

export function ProfileView({ name, photo, access, facts, onResetPassword, onEndContract, onChangeContractStart = noop, onSetOwner = noop }: {
    name: string
    photo: string | null
    access: ProfileAccess
    facts: ProfileFacts
    onResetPassword: () => void
    onEndContract: () => void
    onChangeContractStart?: () => void
    onSetOwner?: () => void
}) {
    const { t, locale } = useLanguage()
    const money = (n: number) => new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)
    // Typed as they are, left to right in either language, and never translated by the page.
    const typed = (text: string) => text ? <bdi dir="ltr" translate="no">{text}</bdi> : t('profile_none')
    const word = STATUS_WORD[facts.status]
    const items = [
        { label: t('email'), value: typed(facts.email) },
        { label: t('username_label'), value: typed(facts.username) },
        ...(access.role ? [{
            label: t('role_label'),
            value: (
                <>
                    {facts.role}
                    {facts.acting && <span className="ui-detail-note">{facts.acting}</span>}
                </>
            ),
        }] : []),
        ...(access.teamLeader ? [{ label: t('team_leader_label'), value: facts.teamLeader ?? t('team_leader_none') }] : []),
        ...(access.ownTeamLeader ? [{ label: t('team_leader_yours'), value: facts.teamLeader ?? t('team_leader_yours_none') }] : []),
        ...(access.status || access.endContract ? [{
            label: t('status_label'),
            value: (
                <span className="ui-detail-act">
                    <StatusBadge tone={STATUS_TONE[facts.status] ?? 'neutral'}>{word ? t(word) : facts.status}</StatusBadge>
                    {access.endContract && <Button size="sm" onClick={onEndContract}>{facts.status === 'ARCHIVED' ? t('reinstate') : t('end_contract')}</Button>}
                </span>
            ),
        }] : []),
        ...(access.contractStart && facts.contractStart ? [{
            label: t('contract_start_label'),
            value: access.changeContractStart
                ? (
                    <span className="ui-detail-act">
                        {dayLabel(facts.contractStart, locale)}
                        <Button size="sm" onClick={onChangeContractStart} aria-label={t('contract_start_title').replace('{name}', name)}>{t('contract_start_change')}</Button>
                    </span>
                )
                : dayLabel(facts.contractStart, locale),
        }] : []),
        ...(facts.accountMade ? [{ label: t('account_made_label'), value: dayLabel(facts.accountMade, locale) }] : []),
        // Among the owners since a month, to whoever sees them; whether they are, to whoever may add them (PR 426, PR 428).
        ...(access.owner && (facts.ownerSince || access.addOwner) ? [{
            label: t('owner_label'),
            value: (
                <span className="ui-detail-act">
                    {facts.ownerSince ? t('owner_since').replace('{month}', monthLabel(facts.ownerSince, locale)) : t('owner_none')}
                    {(facts.ownerSince ? access.setOwner : access.addOwner) && (
                        <Button size="sm" onClick={onSetOwner}>
                            {t(facts.ownerSince ? 'owner_remove' : 'owner_add')}
                        </Button>
                    )}
                </span>
            ),
        }] : []),
        ...(access.company ? [{ label: t('company_label'), value: facts.company ?? t('profile_none') }] : []),
        { label: t('gender_label'), value: t(facts.gender === 'FEMALE' ? 'female' : 'male') },
        ...(access.salary ? [{ label: t('monthly_base_salary_label'), value: facts.salary ? <span className="ui-num">{money(parseFloat(facts.salary) || 0)}</span> : t('no_data_available') }] : []),
        // An owner has no day-off balance (LATER_CHANGES_PLAN.md §7.3, PR 427).
        ...(access.dayOffCredit && !facts.ownerSince ? [{ label: t('day_off_credit_assigned'), value: countOf(t, locale, parseFloat(facts.dayOffCredit) || 0, 'days') }] : []),
        ...(access.resetPassword ? [{ label: t('password'), value: <Button size="sm" onClick={onResetPassword}>{t('profile_reset_password')}</Button> }] : []),
    ]
    return (
        <Card>
            <PhotoRow name={name} src={photo} canChange={false} uploading={false} error={null} onFiles={noop} onRemove={noop} />
            <Details items={items} />
        </Card>
    )
}

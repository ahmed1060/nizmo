'use client'
import { useState, useEffect, useEffectEvent, useRef, type FormEvent } from 'react'
import useSWR from 'swr'
import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useToast } from '@/context/ToastContext'
import { useLanguage } from '@/context/LanguageContext'
import { HourglassIcon, PencilSimpleIcon } from '@phosphor-icons/react/ssr'
import { useCan, useViewer } from '@/lib/useCan'
import { useFeatures } from '@/lib/features/useFeatures'
import { hasModule, resolveBundles, type PackageFacts } from '@/lib/features/bundles'
import { useAssignableRoles, type AssignableRole } from '@/lib/useAssignableRoles'
import { roleLabel } from '@/lib/role-label'
import { apiErrorText } from "@/lib/api-error-text"
import { changedUsername } from "@/lib/username-rules"
import { ButtonLink, Card, EmptyState, Page } from '@/components/ui'
import { firstError } from '@/lib/form-errors'
import { NameChangeWaiting, ProfileHeader } from '@/components/profile/ProfileFrame'
import { ProfilePhoto } from '@/components/profile/ProfilePhoto'
import { ProfileView } from '@/components/profile/ProfileView'
import { ConfirmPasswordDialog, TemporaryPasswordDialog } from '@/components/profile/PasswordDialogs'
import { ProfileForm, type ProfileValues } from '@/components/profile/ProfileForm'
import { RoleFields, type WaitingRole } from '@/components/profile/RoleFields'
import { RoleRequestDialog, type AskRefusal } from '@/components/profile/RoleRequestDialog'
import { WhatsAppCard } from '@/components/profile/WhatsAppCard'
import PersonDeductionsCard from '@/components/profile/PersonDeductionsCard'
import SalaryAdvancesCard from '@/components/profile/SalaryAdvancesCard'
import { EndContractDialog } from './profile/EndContractDialog'
import { ContractStartDialog } from './profile/ContractStartDialog'
import { OwnerDialog } from './profile/OwnerDialog'
import { TeamHandOffDialog } from './profile/TeamHandOffDialog'
import { handoffRefusal } from '@/lib/end-contract'
import { keepsBothNames, nameAskedFor, profileAccess } from '@/lib/profile-access'
import { missingLanguages, personName } from '@/lib/names'
import { inPageOrder, savedName } from '@/lib/names/name-fields'
import { mistakeText } from '@/lib/new-employee-form'
import { askedNameRefused, dayAfter, PROFILE_FIELDS, profileErrors, refusedField, salaryChanged, salaryMonths, type ProfileField } from '@/lib/profile-form'
import { ownPasswordRefusal, resetRefusal } from '@/lib/profile-password'
import AppraisalCard from '@/components/appraisal/AppraisalCard'
import type { AppraisalProfile } from '@/lib/appraisal'
import { fetcher, fetchRetrying } from '@/lib/swr-fetcher'
import { calendarDateStr, DEFAULT_TIME_ZONE } from '@/lib/time'

type EmployeeProfileFormProps = {
    userId: string
    isViewMode?: boolean
}

/**
 * A person's profile: someone else's, to see (?mode=view) or edit, or one's
 * own, from the account menu. On the building blocks in parts (UI_PLAN.md
 * §5 step 5, the pages left). Part 1, PR 191: its page header, its photo,
 * and a name change waiting (components/profile). Part 2, PR 192: someone
 * else's, seen, as their details (components/profile/ProfileView.tsx), what
 * may be seen and done asked in one place (lib/profile-access.ts), and
 * confirming with one's own password in the building blocks' dialog. Part
 * 3, PR 193: its form (components/profile/ProfileForm.tsx), each field's
 * mistake under it (lib/profile-form.ts). Part 4, PR 194: its role field
 * (components/profile/RoleFields.tsx), given or asked for, and asked for from
 * their details too. Its contract's dialogs follow in the part after.
 */
export default function EmployeeProfileForm({ userId, isViewMode = false }: EmployeeProfileFormProps) {
    const { t, locale } = useLanguage()
    const [firstName, setFirstName] = useState('')
    const [lastName, setLastName] = useState('')
    // Each name in Arabic beside it, where the form keeps both, and what the
    // name as saved has no language for, said at the top of the form until
    // it's saved with both (LATER_CHANGES_PLAN.md §3.1, step 4b, PR 403).
    const [firstNameAr, setFirstNameAr] = useState('')
    const [lastNameAr, setLastNameAr] = useState('')
    const [namesMissing, setNamesMissing] = useState<('en' | 'ar')[]>([])
    // The names as they were loaded into the fields, which one's own asked
    // for is compared with: changed, it's asked for (PR 404).
    const [savedNames, setSavedNames] = useState({ firstName: '', firstNameAr: '', lastName: '', lastNameAr: '' })
    const [email, setEmail] = useState('')
    const [password, setPassword] = useState('')
    const [role, setRole] = useState('')
    // Their kind as loaded: `role` follows the role picked, for what the
    // form shows them, and is never sent.
    const [savedRole, setSavedRole] = useState('')
    // Which of the company's roles they hold (ROLES_PLAN.md §6.4); `role` is
    // its kind, which the rest of the form still reads.
    const [roleId, setRoleId] = useState('')
    const [currentRole, setCurrentRole] = useState<{ id: string; name: string; builtIn?: string | null; companyId: string } | null>(null)
    // An acting role (§6.13): the return date for a new one, and the cover
    // already running, if any.
    const [actingDate, setActingDate] = useState('')
    // The company's calendar, which a return date is read in, as loaded with
    // them; and when the profile was opened, for the day after it.
    const [companyZone, setCompanyZone] = useState<string | null>(null)
    const [openedAt, setOpenedAt] = useState(() => new Date())
    const [acting, setActing] = useState<{ until: string; returnTo: { name: string; builtIn?: string | null } | null } | null>(null)
    const [gender, setGender] = useState('MALE')
    const [salary, setSalary] = useState<string>('')
    // The salary as saved, and which payroll a changed one is for: neither
    // picked for them (LATER_CHANGES_PLAN.md §7.13, PR 437).
    const [savedSalary, setSavedSalary] = useState('')
    const [salaryEffective, setSalaryEffective] = useState('')
    const [baseDayOffCredit, setBaseDayOffCredit] = useState<string>('')
    const [username, setUsername] = useState('')
    // As loaded: the username is sent only when it's been changed.
    const [savedUsername, setSavedUsername] = useState('')
    const [status, setStatus] = useState('OFFLINE')
    const [companyId, setCompanyId] = useState('')
    // Empty string is the select's "no team leader" option; it becomes an
    // explicit null in the payload, because absent means "leave it alone" and
    // an Admin resolving a hand-off needs to be able to say "unassign".
    const [teamLeaderId, setTeamLeaderId] = useState('')
    const [myLeader, setMyLeader] = useState<{ firstName: string; lastName: string } | null>(null)
    const [leaders, setLeaders] = useState<{ id: string; firstName: string; lastName: string }[]>([])
    // Set when the server refuses a change because this person still leads a
    // team. It carries the names, so the modal asks about these people rather
    // than about a count.
    const [handoff, setHandoff] = useState<{ id: string; firstName: string; lastName: string }[] | null>(null)
    // Each with its package, which the Super Admin's session doesn't carry.
    const [companies, setCompanies] = useState<{ id: string, name: string, package?: PackageFacts }[]>([])
    // Nothing to load without a user id; the effect below warns about that
    // case rather than loading anything.
    const [loading, setLoading] = useState(Boolean(userId))
    const [saving, setSaving] = useState(false)
    // Their photo, as saved: changed and removed at once (components/profile/ProfilePhoto.tsx).
    const [avatarUrl, setAvatarUrl] = useState<string | null>(null)
    // Their WhatsApp number, as kept, for its own card (PR 340).
    const [whatsappNumber, setWhatsappNumber] = useState<string | null>(null)
    // The clients they're the responsible accountant for, which that card names (PR 343).
    const [accountantFor, setAccountantFor] = useState<string[]>([])
    // The id is the request's on the Requests page; one just asked for has none yet.
    // Each name in Arabic too, where it was asked with them (PR 404).
    const [pendingRequest, setPendingRequest] = useState<{ id?: string, newFirstName: string, newLastName: string, newFirstNameAr?: string | null, newLastNameAr?: string | null } | null>(null)
    const [originalFirstName, setOriginalFirstName] = useState('')
    const [originalLastName, setOriginalLastName] = useState('')
    const [showEndContract, setShowEndContract] = useState(false)
    // When their contract started, and when their account was made, for the
    // Super Admin's eye alone, as loaded (LATER_CHANGES_PLAN.md §7.2, PR 425).
    const [contractStart, setContractStart] = useState<string | null>(null)
    const [accountMadeAt, setAccountMadeAt] = useState<string | null>(null)
    const [changingStart, setChangingStart] = useState(false)
    // Since when they're an owner, 'YYYY-MM', and the dialog that changes it (LATER_CHANGES_PLAN.md §7.3, PR 426).
    const [ownerSince, setOwnerSince] = useState<string | null>(null)
    const [settingOwner, setSettingOwner] = useState(false)
    const [appraisal, setAppraisal] = useState<{ userId: string; profile: AppraisalProfile } | null>(null)
    // Asking for another role, from their details (RoleRequestDialog).
    const [asking, setAsking] = useState(false)
    // Told by the server a change already waits for them, though it isn't in
    // the list whoever may only ask is given, which holds their own requests:
    // remembered, so nothing more is asked, and the rest still saves.
    const [askedElsewhere, setAskedElsewhere] = useState(false)
    // Bumped after ending or reinstating a contract, so the profile reloads and
    // shows the new status (and the button its opposite action). The view has
    // no save that would otherwise bring it up to date.
    const [reloadKey, setReloadKey] = useState(0)
    const router = useRouter()
    const { data: session, update } = useSession()
    const { showToast } = useToast()
    const userRole = session?.user?.role || ''
    // Each field is offered, and sent, with the permission PUT /api/users
    // checks for it.
    const { can } = useCan()
    const viewer = useViewer()
    // What the company's package includes: pay and a day off balance are HR's.
    const features = useFeatures()
    const canAssignTeam = can('employees.assign_team')

    // What's wrong, under each field, and what isn't a field's, above the buttons.
    const [fieldErrors, setFieldErrors] = useState<Partial<Record<ProfileField, string>>>({})
    const [formError, setFormError] = useState<string | null>(null)
    // The field to focus, once the form can be used again: its fields are off
    // while it's sent. Numbered, so the same field asked for again is focused
    // again (as Add employee's).
    const [focusOn, setFocusOn] = useState<{ field: ProfileField; n: number } | null>(null)
    // Something typed since it was loaded or saved, which a reload or a
    // closed tab would lose.
    const [changed, setChanged] = useState(false)
    // Set once a temporary password has been issued via the reset flow (F-02)
    // — shown to the acting admin exactly once, never persisted or re-fetchable.
    const [issuedTempPassword, setIssuedTempPassword] = useState<string | null>(null)
    // What one's own password is asked for, before it's done: saving the
    // form, or resetting their password (components/profile/PasswordDialogs.tsx).
    const [confirming, setConfirming] = useState<'UPDATE' | 'RESET_PASSWORD' | null>(null)
    // The password it asked for, sent with a new password of one's own
    // (PR 229), and as the saver's own with what could change somebody
    // else's password or email (PR 231), which the server checks. Kept for
    // the save only.
    const confirmed = useRef('')

    useEffect(() => {
        // Prevent default drag and drop behavior globally for this page
        const preventDefault = (e: DragEvent) => {
            e.preventDefault()
            e.stopPropagation()
        }

        window.addEventListener('dragover', preventDefault)
        window.addEventListener('drop', preventDefault)

        return () => {
            window.removeEventListener('dragover', preventDefault)
            window.removeEventListener('drop', preventDefault)
        }
    }, [])

    // Read at the moment it fires, not a reason to fetch again: a language
    // switch should not reload the form under somebody's edits.
    const reportLoadFailure = useEffectEvent(() => showToast(t('error_generic'), 'error'))

    // Keyed on who is signed in, not on the session object. The session is
    // refetched every five minutes and comes back as a new object each time;
    // depending on it re-ran this load and re-seeded every field from the
    // server, throwing away whatever an Admin was halfway through editing.
    const sessionUserId = session?.user?.id

    useEffect(() => {
        const fetchEmployee = async () => {
            if (!sessionUserId) return // Don't fetch if no session (avoids errors on signout)
            try {
                const res = await fetchRetrying(`/api/users?id=${userId}&appraisal=1`, { cache: 'no-store' })
                const result = await res.json()
                if (!result.success) throw new Error(result.error || 'Failed to fetch employee')
                const employee = result.data

                if (employee.firstName) {
                    // Where it keeps both, a name written in Arabic in its English
                    // column is its Arabic, its English to come (PR 403).
                    const own = userId === sessionUserId
                    const both = keepsBothNames(employee.role)
                    const first = both ? savedName(employee.firstName, employee.firstNameAr) : { en: employee.firstName, ar: employee.firstNameAr ?? '' }
                    const last = both ? savedName(employee.lastName, employee.lastNameAr) : { en: employee.lastName, ar: employee.lastNameAr ?? '' }
                    setFirstName(first.en)
                    setLastName(last.en)
                    setFirstNameAr(first.ar)
                    setLastNameAr(last.ar)
                    setSavedNames({ firstName: first.en, firstNameAr: first.ar, lastName: last.en, lastNameAr: last.ar })
                    // One's own asked for is saved as before while a name misses a
                    // language, with no note: it's asked for once the name is
                    // changed (the owner's choice, 2026-11-24, PR 404).
                    setNamesMissing(both && !nameAskedFor(own, employee.role) ? missingLanguages([{ en: employee.firstName, ar: employee.firstNameAr }, { en: employee.lastName, ar: employee.lastNameAr }]) : [])
                    setOriginalFirstName(employee.firstName)
                    setOriginalLastName(employee.lastName)
                } else if (employee.name) {
                    const parts = employee.name.split(' ')
                    setFirstName(parts[0] || '')
                    setLastName(parts.slice(1).join(' ') || '')
                    setOriginalFirstName(parts[0] || '')
                    setOriginalLastName(parts.slice(1).join(' ') || '')
                    setSavedNames({ firstName: parts[0] || '', firstNameAr: '', lastName: parts.slice(1).join(' ') || '', lastNameAr: '' })
                }
                const cleanEmail = employee.email?.split('_DELETED_')[0] || employee.email
                setEmail(cleanEmail)
                setRole(employee.role)
                setSavedRole(employee.role)
                setRoleId(employee.roleId || '')
                setCurrentRole(employee.roleId ? { id: employee.roleId, name: employee.assignedRole?.name ?? '', builtIn: employee.assignedRole?.builtIn ?? null, companyId: employee.companyId } : null)
                setActing(employee.actingUntil ? { until: employee.actingUntil, returnTo: employee.returnRole ?? null } : null)
                setGender(employee.gender || 'MALE')
                setSalary(employee.salary !== undefined && employee.salary !== null ? employee.salary.toString() : '')
                setSavedSalary(employee.salary !== undefined && employee.salary !== null ? employee.salary.toString() : '')
                setBaseDayOffCredit(employee.baseDayOffCredit !== undefined && employee.baseDayOffCredit !== null ? employee.baseDayOffCredit.toString() : '0')
                setCompanyId(employee.companyId || '')
                setCompanyZone(employee.company?.timezone ?? null)
                setUsername(employee.username || '')
                setSavedUsername(employee.username || '')
                setStatus(employee.status || 'OFFLINE')
                setTeamLeaderId(employee.teamLeaderId || '')
                setMyLeader(employee.teamLeader || null)
                setAvatarUrl(employee.avatar || null)
                setWhatsappNumber(employee.whatsappNumber ?? null)
                setContractStart(employee.contractStart ?? null)
                setAccountMadeAt(employee.accountMadeAt ?? null)
                setOwnerSince(employee.ownerSince ?? null)
                setAppraisal(employee.appraisal ? { userId, profile: employee.appraisal } : null)
                setAccountantFor(employee.accountantFor ?? [])

                // Their own name change waiting, asked for by whose it is: the
                // list gives whoever may decide name changes the company's
                // waiting ones otherwise, and the first, whoever's, showed
                // here as theirs (PR 191).
                if (userId === sessionUserId && (employee.role === 'EMPLOYEE' || employee.role === 'TEAM_LEADER')) {
                    const reqRes = await fetchRetrying(`/api/profile-requests?status=PENDING&userId=${encodeURIComponent(userId)}`)
                    if (reqRes.ok) {
                        const result = await reqRes.json()
                        const requestsData = result.data?.data || []
                        if (requestsData.length > 0) {
                            setPendingRequest(requestsData[0])
                        }
                    }
                }
            } catch {
                reportLoadFailure()
            } finally {
                setLoading(false)
            }
        }

        const fetchCompanies = async () => {
            try {
                const res = await fetchRetrying('/api/companies?limit=1000')
                if (res.ok) {
                    const result = await res.json()
                    const data = result.data || {}
                    setCompanies(data.data || [])
                }
            } catch (e) {
                console.error('Failed to fetch companies', e)
            }
        }

        if (userId) {
            fetchEmployee()
        } else {
            console.warn('EmployeeProfileForm: userId is missing')
        }
        // Who this employee could be assigned to. Asked for by role rather
        // than fetched wholesale and filtered here — the browser should not be
        // handed a list it is going to throw most of away.
        const fetchLeaders = async () => {
            try {
                const res = await fetchRetrying('/api/users?role=TEAM_LEADER&limit=1000')
                if (res.ok) {
                    const result = await res.json()
                    setLeaders(result.data?.data || [])
                }
            } catch (e) {
                console.error('Failed to fetch team leaders', e)
            }
        }

        if (userRole === 'SUPER_ADMIN') {
            fetchCompanies()
        }
        if (canAssignTeam) {
            fetchLeaders()
        }
    }, [userId, userRole, sessionUserId, reloadKey, canAssignTeam])

    // Each hands back what's wrong, to say under the password, or null once
    // it's done. The route's refusals are in English, and are said in the
    // page's language (lib/profile-password.ts).
    const resetPassword = async (confirmPassword: string): Promise<string | null> => {
        try {
            const res = await fetch(`/api/users/${userId}/reset-password`, {
                method: 'POST',
                body: JSON.stringify({ confirmPassword }),
                headers: { 'Content-Type': 'application/json' }
            })
            const result = await res.json().catch(() => null)
            if (!res.ok || !result?.success) return t(ownPasswordRefusal(result) ?? resetRefusal(result))
            setConfirming(null)
            // Shown this once, in its own dialog.
            setIssuedTempPassword(result.data.password)
            return null
        } catch {
            return t('profile_reset_failed')
        }
    }

    const confirmAndSave = async (password: string): Promise<string | null> => {
        try {
            const res = await fetch('/api/auth/verify', {
                method: 'POST',
                body: JSON.stringify({ password }),
                headers: { 'Content-Type': 'application/json' }
            })
            const result = await res.json().catch(() => null)
            // Too many wrong tries, said as such; a check that failed
            // otherwise, as when the server does, isn't a wrong password.
            const refused = ownPasswordRefusal(result)
            if (refused) return t(refused)
            if (!res.ok || !result?.success) return t('profile_verify_failed')
            if (!result.data?.valid) return t('incorrect_password')
        } catch {
            return t('profile_verify_failed')
        }
        confirmed.current = password
        setConfirming(null)
        await executeSubmit()
        return null
    }

    // Someone else's profile is under their name as it was loaded, not as it's
    // being typed. Whose it is is known from the first paint, from the layout,
    // before the session hook has loaded.
    const own = userId === viewer?.id
    const name = `${originalFirstName} ${originalLastName}`.trim() || email
    // One's own name changed, in either language, from the names as they were
    // loaded: asked for where it's asked for (PR 404).
    const nameChanged = firstName !== savedNames.firstName || firstNameAr !== savedNames.firstNameAr || lastName !== savedNames.lastName || lastNameAr !== savedNames.lastNameAr
    // The name asked for, waiting, in the page's language.
    const askedName = pendingRequest ? personName({ firstName: pendingRequest.newFirstName, lastName: pendingRequest.newLastName, firstNameAr: pendingRequest.newFirstNameAr, lastNameAr: pendingRequest.newLastNameAr }, locale) : ''
    // What they may see here and do, for the view and the form alike (PR 192).
    const access = profileAccess({ can, has: features.has, viewer, person: { id: userId, role } })
    // Seen, too, where its form would be refused: at the form's address,
    // by someone who may not edit them, as the notice of an acting role
    // held back sends whoever decides roles.
    const seeing = isViewMode || !access.edit
    // The earliest return date offered: tomorrow in the company's calendar,
    // as the server reads it (lib/profile-form.ts), its default while none.
    const tomorrow = dayAfter(openedAt, companyZone ?? DEFAULT_TIME_ZONE)
    // Today in the company's calendar, as the server reads a leaving date: the
    // one ending a contract offers first.
    const today = calendarDateStr(openedAt, companyZone ?? DEFAULT_TIME_ZONE)
    // Whether ending their contract records a settlement: the company's
    // package has Payroll (DESIGN.md §5.5, Dialog). A company's people carry
    // their own in the session; the Super Admin's carries everything, so
    // theirs is the company's own, from the list of companies.
    const settles = userRole === 'SUPER_ADMIN'
        ? hasModule(resolveBundles(companies.find(c => c.id === companyId)?.package), 'PAYROLL')
        : features.has('PAYROLL')
    // The roles to pick from, where a role is picked: the form, or asking
    // from their details (lib/useAssignableRoles.ts). Their details alone
    // don't need them.
    const picksRole = !!access.changeRole && (!seeing || access.changeRole === 'ask')
    const roles = useAssignableRoles(companyId, picksRole)
    // A change of their role waiting for approval, for whoever may only ask:
    // the field and their details say so, and nothing more is asked meanwhile.
    const { data: waitingData, mutate: mutateWaiting } = useSWR(access.changeRole === 'ask' ? `/api/role-requests?userId=${encodeURIComponent(userId)}&status=PENDING` : null, fetcher)
    const waitingRole: WaitingRole | null = waitingData?.data?.[0] ?? null
    // Only a different role is a change, and none is asked for while one
    // waits: one picked before it was known to wait isn't sent.
    // A changed salary asks which payroll it's for, this month's or next month's (PR 437).
    const salaryMoved = access.changeSalary && salaryChanged(salary, savedSalary)
    const roleChange = !!access.changeRole && !(access.changeRole === 'ask' && (waitingRole || askedElsewhere)) && !!roleId && roleId !== currentRole?.id
    const digits = locale === 'ar' ? 'ar-EG' : 'en-GB'
    // Until when they're acting in their role, as their details and the form's role field say it.
    const actingNote = acting ? t('acting_now').replace('{date}', new Date(acting.until).toLocaleDateString(digits, { day: 'numeric', month: 'long', year: 'numeric' })).replace('{role}', roleLabel(acting.returnTo, t)) : null

    // The form's fields are its own (components/profile/ProfileForm.tsx);
    // what's typed is kept here, and sent from here.
    const wrongAt = (errors: Partial<Record<ProfileField, string>>) => {
        setFieldErrors(errors)
        const first = firstError(errors as Record<string, string>, inPageOrder(PROFILE_FIELDS, locale)) as ProfileField | null
        if (first) setFocusOn(f => ({ field: first, n: (f?.n ?? 0) + 1 }))
    }

    useEffect(() => {
        if (!focusOn || saving) return
        // The first field that's wrong takes the focus, which brings it into view.
        document.querySelector<HTMLElement>(`[name="${focusOn.field}"]`)?.focus()
    }, [focusOn, saving])

    // Reloading or closing the tab with something typed asks first, as Add
    // employee does; not while it's being sent.
    useEffect(() => {
        if (!changed || saving || seeing) return
        const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
        window.addEventListener('beforeunload', warn)
        return () => window.removeEventListener('beforeunload', warn)
    }, [changed, saving, seeing])

    const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        setFormError(null)
        setFocusOn(null)
        // In a number field, what the browser can't read ("1e", "-") reads as
        // empty, as though left empty, which is sent as 0: it's asked of the
        // fields themselves, as the form doesn't let the browser check them.
        // The day an acting role ends is picked on the calendar, whole.
        const form = e.currentTarget
        const unreadable = (['salary', 'dayOffCredit'] as const).filter(name => {
            const field = form.elements.namedItem(name)
            return field instanceof HTMLInputElement && field.validity.badInput
        })
        // What's wrong is said under its field before anything is asked or
        // sent; then one's own password (ConfirmPasswordDialog), then the save.
        const wrong = profileErrors({
            firstName, lastName,
            // One's own asked for and left as it is isn't sent, so nothing is asked of it (PR 404).
            names: !access.bothNames ? undefined : !access.nameByRequest || nameChanged ? { first: { en: firstName, ar: firstNameAr }, last: { en: lastName, ar: lastNameAr } } : null,
            password: access.changePassword ? password : '',
            ownPassword: access.own,
            email: access.changeEmail ? email : undefined,
            username: access.changeUsername ? changedUsername(username, savedUsername) : undefined,
            salary: access.changeSalary ? salary : undefined,
            salaryEffective: salaryMoved ? salaryEffective : undefined,
            dayOffCredit: access.changeDayOffCredit ? baseDayOffCredit : undefined,
            actingUntil: roleChange ? actingDate : undefined,
            actingFrom: tomorrow,
            unreadable,
        })
        if (Object.keys(wrong).length > 0) {
            wrongAt(Object.fromEntries(Object.entries(wrong).map(([field, key]) => [field, mistakeText(t, locale, field, key)])))
            return
        }
        setFieldErrors({})
        setConfirming('UPDATE')
    }

    /**
     * Asking for their role to be changed, by whoever may only ask
     * (ROLES_PLAN.md §6.12): from the form, as it's saved, or from their
     * details. Hands back what's wrong, under the role or its date where it's
     * about them, or null once it's asked.
     */
    const askForRole = async (asked: { roleId: string; actingUntil: string }): Promise<AskRefusal | null> => {
        try {
            const res = await fetch('/api/role-requests', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId, roleId: asked.roleId, actingUntil: asked.actingUntil || undefined }),
            })
            if (res.ok) {
                showToast(t('role_requests_sent'), 'success')
                await mutateWaiting()
                return null
            }
            const text = await res.text()
            // Refused, what waits is asked again: a change asked for meanwhile,
            // as from another tab, is what the field shows then.
            void mutateWaiting()
            let answer: { error?: string; code?: string } | null = null
            try { answer = JSON.parse(text) } catch { /* not JSON: said as it came */ }
            if (answer?.code === 'ALREADY_PENDING') setAskedElsewhere(true)
            const refused = refusedField(answer)
            return refused ? { field: refused.field, message: t(refused.key) } : { message: apiErrorText(text, t('error_generic')) }
        } catch {
            return { message: t('error_generic') }
        }
    }

    /**
     * `reassignTo` is the answer to "where does their team go", and is only
     * ever passed on the retry that follows the modal. undefined means nobody
     * has answered, which is what makes the first attempt get refused — the
     * three states have to survive all the way to the server.
     *
     * Hands back why the leader picked to take their team can't, for the
     * hand-off to say under the leader while it stays open, or null once
     * it's done, when the hand-off is closed.
     */
    const executeSubmit = async (reassignTo?: string | null): Promise<string | null> => {
        setSaving(true)
        setFormError(null)
        // Given in the save, by whoever may give it; asked for, it's sent first.
        const roleGiven = access.changeRole === 'assign' && roleChange

        try {
            // Whoever may only ask asks for the role picked before the rest is
            // saved: refused, nothing is, and what's wrong is said under the
            // role or its date.
            if (access.changeRole === 'ask' && roleChange) {
                const problem = await askForRole({ roleId, actingUntil: actingDate })
                if (problem) {
                    if (problem.field) wrongAt({ [problem.field]: problem.message })
                    else setFormError(problem.message)
                    setSaving(false)
                    return null
                }
                // Asked for: they keep their role until it's approved, as the field says now.
                setRoleId(currentRole?.id ?? '')
                setActingDate('')
            }

            // One's own name, on an employee's or a team leader's footing, is
            // asked for (access.nameByRequest), in both languages (PR 404), and
            // the rest saved as usual.
            if (access.nameByRequest && nameChanged) {
                const reqRes = await fetch('/api/profile-requests', {
                    method: 'POST',
                    body: JSON.stringify({ newFirstName: firstName, newFirstNameAr: firstNameAr, newLastName: lastName, newLastNameAr: lastNameAr }),
                    headers: { 'Content-Type': 'application/json' }
                })

                if (!reqRes.ok) {
                    const text = await reqRes.text()
                    let answer: { error?: string; details?: Record<string, unknown> } | null = null
                    try { answer = JSON.parse(text) } catch { /* not JSON: said as it came */ }
                    // A name refused is said under its field, and nothing is saved.
                    const refusedName = askedNameRefused(answer)
                    if (refusedName) {
                        wrongAt({ [refusedName.field]: mistakeText(t, locale, refusedName.field, refusedName.key) })
                        setSaving(false)
                        return null
                    }
                    throw new Error(apiErrorText(text, t('error_generic')))
                }

                showToast(t('name_change_submitted'), 'success')
                setPendingRequest({ newFirstName: firstName, newLastName: lastName, newFirstNameAr: firstNameAr, newLastNameAr: lastNameAr })
                // Asked for, the fields are the names as they are until it's approved.
                setFirstName(savedNames.firstName)
                setFirstNameAr(savedNames.firstNameAr)
                setLastName(savedNames.lastName)
                setLastNameAr(savedNames.lastNameAr)
            }

            const res = await fetch('/api/users', {
                method: 'PUT',
                body: JSON.stringify({
                    id: userId,
                    // Each as the form may change it (lib/profile-access.ts).
                    firstName: access.nameByRequest ? undefined : firstName,
                    lastName: access.nameByRequest ? undefined : lastName,
                    // Each in Arabic too, where it keeps both (PR 403), but
                    // one's own asked for, sent in its request above (PR 404).
                    firstNameAr: access.bothNames && !access.nameByRequest ? firstNameAr : undefined,
                    lastNameAr: access.bothNames && !access.nameByRequest ? lastNameAr : undefined,
                    email: access.changeEmail ? email : undefined,
                    password: access.changePassword && password ? password : undefined,
                    // The one it replaces, checked by the server (PR 229).
                    currentPassword: own && access.changePassword && password ? confirmed.current : undefined,
                    // The saver's own, which the server asks for where their
                    // password or email changes (PR 231).
                    confirmPassword: !own && ((access.changePassword && password) || access.changeEmail) ? confirmed.current : undefined,
                    // Given by whoever may give it, and never by its kind,
                    // which the form follows only for what it shows. The
                    // server refuses what the field wouldn't have offered.
                    roleId: access.changeRole === 'assign' && roleChange ? roleId : undefined,
                    actingUntil: access.changeRole === 'assign' && roleChange && actingDate ? actingDate : undefined,
                    gender,
                    avatar: avatarUrl,
                    salary: access.changeSalary ? parseFloat(salary) || 0 : undefined,
                    salaryEffective: salaryMoved ? salaryEffective : undefined,
                    // The month the choice was shown for: left open past the
                    // 1st, it still means the months it named (PR 437).
                    salaryMonth: salaryMoved ? today.slice(0, 7) : undefined,
                    baseDayOffCredit: access.changeDayOffCredit ? parseFloat(baseDayOffCredit) || 0 : undefined,
                    username: access.changeUsername ? changedUsername(username, savedUsername) : undefined,
                    status: access.status ? status : undefined,
                    // undefined leaves it alone; null unassigns. The empty
                    // option means the second, so it cannot be sent as "".
                    teamLeaderId: access.teamLeader ? (teamLeaderId || null) : undefined,
                    reassignReportsTo: reassignTo
                }),
                headers: { 'Content-Type': 'application/json' }
            })

            if (!res.ok) {
                const text = await res.text()
                let answer: { error?: string; code?: string; details?: Record<string, unknown> } | null = null
                try { answer = JSON.parse(text) } catch { /* not JSON: said as it came */ }
                // Read before the rest, because this one is not an error to
                // report — it is a question to ask.
                const reports = answer?.details?.reports
                if (Array.isArray(reports) && reports.length > 0) {
                    setHandoff(reports)
                    setSaving(false)
                    return null
                }
                // The leader picked to take their team can't: said under the
                // leader, in the hand-off, which stays open.
                const handedOff = reassignTo !== undefined ? handoffRefusal(answer) : null
                if (handedOff) {
                    setSaving(false)
                    return t(handedOff)
                }
                // Anything else is the form's, said above its buttons.
                setHandoff(null)
                // One's own password, refused after the check before the save
                // took it, or too many wrong tries: above the buttons.
                const ownRefused = ownPasswordRefusal(answer)
                // Under the field it's about, where it can be; above the buttons
                // otherwise. About the role, from a save that didn't change it,
                // as the last Admin's status can be: above the buttons, still
                // in the reader's language.
                // The month it named is past: the page names the new months,
                // with nothing picked, and says so under the choice (PR 437).
                if (answer?.code === 'SALARY_MONTH_PASSED') { setOpenedAt(new Date()); setSalaryEffective('') }
                const refused = refusedField(answer)
                if (ownRefused) setFormError(t(ownRefused))
                else if (refused && (refused.field !== 'roleId' || roleGiven)) wrongAt({ [refused.field]: mistakeText(t, locale, refused.field, refused.key) })
                else if (refused) setFormError(t(refused.key))
                else setFormError(apiErrorText(text, t('error_generic')))
                setSaving(false)
                return null
            }

            setHandoff(null)
            // Saved, it's nothing to lose.
            setChanged(false)
            confirmed.current = ''
            // Saved, the salary typed is the one saved, and asks nothing more.
            setSavedSalary(salary)
            setSalaryEffective('')

            // Sync Logic
            if (userId === session?.user?.id) {
                await update({
                    // One's own asked for isn't changed by the save: the session
                    // keeps it as it's kept, not the name asked for, nor an
                    // English field empty as its column held the Arabic
                    // (Codex review on PR 404).
                    firstName: access.nameByRequest ? originalFirstName : firstName,
                    lastName: access.nameByRequest ? originalLastName : lastName,
                    gender,
                    avatar: avatarUrl,
                    image: avatarUrl,
                    picture: avatarUrl
                })
                showToast(t('profile_updated_success'), 'success')
                setSaving(false)
                router.refresh()
            } else {
                showToast(t('employee_updated_success'), 'success')
                setSaving(false)
                setTimeout(() => {
                    router.back()
                    router.refresh()
                }, 1500)
            }
            return null
        } catch (err) {
            // Above the buttons, where it stays to be read, not in a toast that left.
            setHandoff(null)
            setFormError(err instanceof Error && err.message ? err.message : t('error_generic'))
            setSaving(false)
            return null
        }
    }

    // The page's header from the start, and the building blocks' panel where
    // the profile will be (DESIGN.md §5.5, Loading). It was the old spinner,
    // then the panel alone (PR 190).
    if (loading) {
        return (
            <Page>
                <ProfileHeader own={own} editing={!seeing} name={null} />
                <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
            </Page>
        )
    }

    if (seeing) {
        return (
            <Page>
                <ProfileHeader own={own} editing={false} name={name}
                    action={access.edit ? <ButtonLink variant="primary" icon={PencilSimpleIcon} href={`/dashboard/employees/${userId}`} prefetch={false}>{t('edit')}</ButtonLink> : undefined} />
                {pendingRequest && <NameChangeWaiting name={askedName} requestId={pendingRequest.id} />}
                <ProfileView
                    name={name}
                    photo={avatarUrl}
                    access={access}
                    facts={{
                        email,
                        username: savedUsername,
                        gender,
                        company: role === 'SUPER_ADMIN' ? 'SHSD' : companies.find(c => c.id === companyId)?.name ?? null,
                        role: role === 'SUPER_ADMIN' ? t('role_super_admin') : roleLabel(currentRole, t),
                        acting: actingNote,
                        teamLeader: myLeader ? `${myLeader.firstName} ${myLeader.lastName}`.trim() : null,
                        status,
                        salary,
                        dayOffCredit: baseDayOffCredit,
                        contractStart,
                        accountMade: accountMadeAt ? calendarDateStr(new Date(accountMadeAt), companyZone ?? DEFAULT_TIME_ZONE) : null,
                        ownerSince,
                    }}
                    onResetPassword={() => setConfirming('RESET_PASSWORD')}
                    // Ending a contract, or reinstating one, saves through its own
                    // dialog, with the settlement shown first: it's the view's,
                    // never the form's, beside whose Update it read as though
                    // Update would apply it.
                    onEndContract={() => setShowEndContract(true)}
                    // Its own dialog too, as it moves their pay.
                    onChangeContractStart={() => setChangingStart(true)}
                    onSetOwner={() => setSettingOwner(true)}
                    // Whoever may only ask for a role asks from here too, beside
                    // it (ROLES_PLAN.md §6.12): the form isn't everyone's who
                    // may ask.
                    roleAsk={access.changeRole === 'ask' ? { waiting: waitingRole, blocked: askedElsewhere, onAsk: () => setAsking(true) } : undefined}
                />
                {appraisal?.userId === userId && <AppraisalCard key={userId} profile={appraisal.profile} />}
                {/* What's taken from their pay, wherever their salary is shown
                    (LATER_CHANGES_PLAN.md §7.12, step 9b, PR 442). */}
                {access.salary && <PersonDeductionsCard userId={userId} own={own} change={false} />}
                {/* Their salary advances, what's paid back and what's left, where
                    their salary is shown too (LATER_CHANGES_PLAN.md §7.5, step 4). */}
                {access.salary && <SalaryAdvancesCard userId={userId} />}
                {asking && (
                    <RoleRequestDialog
                        name={name}
                        roles={roles}
                        current={currentRole}
                        actingFrom={tomorrow}
                        onCancel={() => setAsking(false)}
                        onSend={async asked => {
                            const problem = await askForRole(asked)
                            if (!problem) setAsking(false)
                            return problem
                        }}
                    />
                )}
                {showEndContract && (
                    <EndContractDialog
                        userId={userId}
                        name={name}
                        status={status}
                        leadsATeam={role === 'TEAM_LEADER'}
                        settles={settles}
                        today={today}
                        onClose={() => setShowEndContract(false)}
                        onDone={() => { setReloadKey(k => k + 1); router.refresh() }}
                    />
                )}
                {changingStart && contractStart && (
                    <ContractStartDialog
                        userId={userId}
                        name={name}
                        current={contractStart}
                        today={today}
                        onClose={() => setChangingStart(false)}
                        onDone={date => { setContractStart(date); setChangingStart(false) }}
                    />
                )}
                {settingOwner && (
                    <OwnerDialog
                        userId={userId}
                        name={name}
                        owner={ownerSince !== null}
                        month={today.slice(0, 7)}
                        onClose={() => setSettingOwner(false)}
                        onDone={owner => { setOwnerSince(owner ? today.slice(0, 7) : null); setSettingOwner(false) }}
                    />
                )}
                <ConfirmPasswordDialog open={confirming === 'RESET_PASSWORD'} onCancel={() => setConfirming(null)} onConfirm={resetPassword} />
                <TemporaryPasswordDialog name={name} password={issuedTempPassword} onClose={() => setIssuedTempPassword(null)} />
            </Page>
        )
    }

    const values: ProfileValues = { firstName, firstNameAr, lastName, lastNameAr, gender, email, username, salary, salaryEffective, dayOffCredit: baseDayOffCredit, password, status, teamLeaderId }
    const setters: Record<keyof ProfileValues, (value: string) => void> = {
        firstName: setFirstName, firstNameAr: setFirstNameAr, lastName: setLastName, lastNameAr: setLastNameAr, gender: setGender, email: setEmail, username: setUsername,
        salary: setSalary, salaryEffective: setSalaryEffective, dayOffCredit: setBaseDayOffCredit, password: setPassword, status: setStatus, teamLeaderId: setTeamLeaderId,
    }
    // Typed again, a field's mistake is gone.
    const set = (field: keyof ProfileValues, value: string) => {
        setters[field](value)
        setChanged(true)
        // Put back to what it was, the salary asks nothing, and a pick is forgotten.
        if (field === 'salary' && !salaryChanged(value, savedSalary)) setSalaryEffective('')
        if (field in fieldErrors && fieldErrors[field as ProfileField]) setFieldErrors(errors => ({ ...errors, [field]: undefined }))
    }
    // Picked again, the role's mistakes are gone, and its date's. Its kind is
    // what the form shows them as, pay and team and all; their own picked
    // back, it's theirs as loaded, though theirs may not be one to give.
    const pickRole = (id: string, chosen: AssignableRole | null) => {
        setRoleId(id)
        setChanged(true)
        setFieldErrors(errors => ({ ...errors, roleId: undefined, actingUntil: undefined }))
        if (access.changeRole === 'assign') setRole(id === currentRole?.id ? savedRole : chosen?.baseRole ?? savedRole)
    }

    return (
        <Page>
            <ProfileHeader own={own} editing name={name} />
            {pendingRequest && <NameChangeWaiting name={askedName} requestId={pendingRequest.id} />}
            <Card>
                <ProfilePhoto userId={userId} name={name} photo={avatarUrl} canChange own={own} onChange={setAvatarUrl} />
                <ProfileForm
                    values={values}
                    set={set}
                    errors={fieldErrors}
                    error={formError}
                    access={access}
                    missing={namesMissing}
                    companyId={viewer?.role === 'SUPER_ADMIN' ? companyId || null : null}
                    salaryMonths={salaryMoved ? salaryMonths(today, locale) : null}
                    company={role === 'SUPER_ADMIN' ? 'SHSD' : companies.find(c => c.id === companyId)?.name ?? null}
                    ownTeamLeader={myLeader ? `${myLeader.firstName} ${myLeader.lastName}`.trim() : null}
                    leaders={leaders.filter(l => l.id !== userId).map(l => ({ id: l.id, name: `${l.firstName} ${l.lastName}`.trim() }))}
                    busy={saving}
                    // Their role, as the form may change it (components/profile/RoleFields.tsx).
                    role={access.role && (
                        <RoleFields
                            how={access.changeRole}
                            superAdmin={role === 'SUPER_ADMIN'}
                            roles={roles}
                            current={currentRole}
                            value={roleId}
                            onChange={pickRole}
                            actingUntil={actingDate}
                            onActingUntil={date => { setActingDate(date); setChanged(true); setFieldErrors(errors => ({ ...errors, actingUntil: undefined })) }}
                            actingFrom={tomorrow}
                            acting={actingNote}
                            waiting={waitingRole}
                            blocked={askedElsewhere}
                            errors={{ roleId: fieldErrors.roleId, actingUntil: fieldErrors.actingUntil }}
                            busy={saving}
                        />
                    )}
                    onSubmit={handleSubmit}
                    cancelHref={`/dashboard/employees/${userId}?mode=view`}
                />
            </Card>
            {appraisal?.userId === userId && <AppraisalCard key={userId} profile={appraisal.profile} />}
            {/* What's taken from their pay, changed by whoever may change their
                salary and saved on its own (§7.12, step 9b, PR 442). */}
            {access.salary && <PersonDeductionsCard userId={userId} own={own} change={access.changeSalary} />}
            {/* And their salary advances, as on their details: one's own profile
                opens here (§7.5, step 4). */}
            {access.salary && <SalaryAdvancesCard userId={userId} />}
            {/* Their WhatsApp number, for their clients, saved on its own
                (CLIENT_PORTAL_PLAN.md §7, PR 340). */}
            {access.whatsapp && <WhatsAppCard userId={userId} saved={whatsappNumber} clients={accountantFor} />}

            {/* Where their team goes, asked before a change that takes a
                leader from it; open until the save with the answer settles. */}
            {handoff && (
                <TeamHandOffDialog
                    leaderId={userId}
                    leaderName={`${firstName} ${lastName}`.trim()}
                    reports={handoff}
                    leaders={leaders}
                    onCancel={() => setHandoff(null)}
                    onConfirm={reassignTo => executeSubmit(reassignTo)}
                />
            )}
            <ConfirmPasswordDialog open={confirming === 'UPDATE'} onCancel={() => setConfirming(null)} onConfirm={confirmAndSave} />
        </Page>
    )
}

'use client'
import { useState, useEffect, useMemo } from 'react'
import { PlusIcon, StorefrontIcon } from '@phosphor-icons/react/ssr'
import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import DateTimePicker from '@/components/DateTimePicker'
import { useLanguage } from '@/context/LanguageContext'
import { useCompany } from '@/context/CompanyContext'
import { useNow } from '@/lib/useNow'
import { earliestDeadline } from '@/lib/deadline'
import { useCan } from '@/lib/useCan'
import { assigneesUrl } from '@/lib/assignees-url'
import AccessDenied from '@/components/AccessDenied'
import { fetchRetrying } from '@/lib/swr-fetcher'
import { useModules } from '@/lib/useModules'
import { firstError } from '@/lib/form-errors'
import AssigneeChecklist, { assigneesByRole } from '@/components/forms/AssigneeChecklist'
import { useClientOptions } from '@/components/locations/useClientOptions'
import { clientPickedIn, type ClientPick } from '@/lib/client-list'
import { Button, ButtonLink, Card, Choice, Field, Page, PageHeader, Select, TextArea, TextInput } from '@/components/ui'

/** The longest an obligation's title and description may be, as this form takes them. */
const TITLE_MAX = 100
const DESCRIPTION_MAX = 500
/** Its fields in the order they're in, for the first one wrong to take the focus. */
// No points: they come from the rating once it's done (LATER_CHANGES_PLAN.md §7.6).
const FIELDS = ['title', 'description', 'clientId', 'assigneeIds', 'deadline'] as const
const RECURRENCES = ['ONE_TIME', 'DAILY', 'WEEKLY', 'MONTHLY'] as const
/** The server's refusals of its client, said under the select (LATER_CHANGES_PLAN.md §7.7, 7a). */
const CLIENT_REFUSALS = ['CLIENT_NOT_FOUND', 'CROSS_COMPANY_CLIENT_FORBIDDEN', 'CLIENT_ARCHIVED']

export default function NewObligationPage() {
    const { t, locale } = useLanguage()
    const modules = useModules()
    // The deadline floor offered to the picker, kept current while the form
    // stays open. See lib/useNow.ts.
    const now = useNow()
    const [title, setTitle] = useState('')
    const [description, setDescription] = useState('')
    const [clientPick, setClientPick] = useState<ClientPick>({ id: '', company: null })
    const [assigneeIds, setAssigneeIds] = useState<string[]>([])
    const [deadline, setDeadline] = useState('')
    const [recurrence, setRecurrence] = useState<(typeof RECURRENCES)[number]>('ONE_TIME')
    const [users, setUsers] = useState<any[]>([])
    // Employees, then team leaders, Admins and Super Admins, each by name, in
    // the page's order (PR 412).
    const ordered = useMemo(() => assigneesByRole(users, locale), [users, locale])
    // Whether the people have come: the list says it's loading until they
    // have, rather than that there's no one, and says so if they couldn't.
    const [people, setPeople] = useState<'loading' | 'loaded' | 'failed'>('loading')
    // Try again asks once more, with the checklist's failure kept, busy, until it's answered.
    const [tries, setTries] = useState(0)
    const [retrying, setRetrying] = useState(false)
    const router = useRouter()

    const { data: session } = useSession()
    const { selectedCompanyId } = useCompany()
    // Creating obligations is a manager's (the list offers the button only to
    // them); anyone else reaching this address by hand is told so, rather
    // than asking for a colleague list they may not read.
    const mayCreate = useCan().can('obligations.create')
    // Its client, for whoever may see clients, as a task's is
    // (LATER_CHANGES_PLAN.md §7.7, 7a); a Super Admin's once a company is
    // picked. Only those in use: an archived client takes no new work.
    const superAdmin = (session?.user as { role?: string } | undefined)?.role === 'SUPER_ADMIN'
    const seesClients = useCan().can('clients.view') && !(superAdmin && !selectedCompanyId)
    const clients = useClientOptions(mayCreate && seesClients)
    // The one picked in the company chosen now, while the select is shown:
    // switching company leaves none, not the last one's (Codex review of PR 435).
    const clientId = seesClients ? clientPickedIn(clientPick, selectedCompanyId ?? null) : ''

    useEffect(() => {
        if (!mayCreate) return
        // The names-only list for adding obligations, already who the server
        // accepts: no See employees needed, and nobody filtered out here
        // (PR 371). A server error, once tried again, is given back rather
        // than thrown: read as an empty list, it said no one matched.
        fetchRetrying(assigneesUrl('obligations.create', selectedCompanyId))
            .then(res => {
                if (!res.ok) throw new Error(`Couldn't load the people (${res.status})`)
                return res.json()
            })
            .then(result => {
                setUsers(Array.isArray(result?.data) ? result.data : [])
                setPeople('loaded')
            })
            .catch(() => setPeople('failed'))
            .finally(() => setRetrying(false))
    }, [session, selectedCompanyId, mayCreate, tries])

    const [error, setError] = useState('')
    const [fieldErrors, setFieldErrors] = useState<{ [key: string]: string }>({})
    const [isSubmitting, setIsSubmitting] = useState(false)
    // A refusal of its client moves the focus to its select once the form
    // can be used again: while it's being sent, the select is off.
    const [clientRefused, setClientRefused] = useState(0)
    useEffect(() => {
        if (clientRefused) document.querySelector<HTMLElement>('#field-clientId select')?.focus()
    }, [clientRefused])

    // Reloading or closing the tab with something typed asks first, as it
    // would lose it; not once it's being sent (Vercel's web interface audit).
    const started = !!(title || description || clientId || assigneeIds.length || deadline || recurrence !== 'ONE_TIME')
    useEffect(() => {
        if (!started || isSubmitting) return
        const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
        window.addEventListener('beforeunload', warn)
        return () => window.removeEventListener('beforeunload', warn)
    }, [started, isSubmitting])

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setFieldErrors({})
        setIsSubmitting(true)
        setError('')

        // Client-side Validation, in the order the fields are in. Who it's
        // for and when were only checked by the server, whose refusal came
        // back above the form rather than under the field.
        const errors: { [key: string]: string } = {}
        if (!title || title.length < 3 || title.length > TITLE_MAX) {
            errors.title = t('task_title_validation')
        }
        if (!description || description.length < 10 || description.length > DESCRIPTION_MAX) {
            errors.description = t('obligation_description_validation')
        }
        if (assigneeIds.length === 0) {
            errors.assigneeIds = t('assignees_required')
        }
        if (!deadline) {
            errors.deadline = t('deadline_required')
        }

        const first = firstError(errors, FIELDS)
        if (first) {
            setFieldErrors(errors)
            setIsSubmitting(false)
            // The first field that's wrong takes the focus, which brings it into view.
            document.querySelector<HTMLElement>(`#field-${first} :is(input, textarea, select, button)`)?.focus()
            return
        }

        try {
            // Attachments removed from creation as per user request

            const res = await fetch('/api/obligations', {
                method: 'POST',
                body: JSON.stringify({
                    title,
                    description,
                    clientId: clientId || null,
                    assigneeIds,
                    deadline,
                    recurrence,
                    attachments: []
                }),
                headers: { 'Content-Type': 'application/json' }
            })

            if (!res.ok) {
                const data = await res.json().catch(() => ({}))
                // Its client archived or gone meanwhile is said under the
                // select, which takes the focus, and the list is asked again.
                // It's taken off, so the select shows what would be sent.
                if (CLIENT_REFUSALS.includes(data.code)) {
                    setClientPick({ id: '', company: selectedCompanyId ?? null })
                    setFieldErrors({ clientId: t('obligation_client_refused') })
                    setIsSubmitting(false)
                    clients.retry()
                    setClientRefused(n => n + 1)
                    return
                }
                // data.error is always a plain string; data.details (when
                // present) is a raw Zod .format() object and must never be
                // used as the message itself — stringifying it renders as
                // literal "[object Object]".
                throw new Error(data.error || `${t('error_generic')} (${res.status})`)
            }

            router.push('/dashboard/obligations')
            router.refresh()
        } catch (err: any) {
            console.error(err)
            setError(err.message || t('error_generic'))
            setIsSubmitting(false)
        }
    }

    const num = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const used = (n: number, max: number) => t('ui_characters_used').replace('{used}', num(n)).replace('{max}', num(max))
    const clearError = (field: string) => { if (fieldErrors[field]) setFieldErrors({ ...fieldErrors, [field]: '' }) }

    if (!mayCreate) return <AccessDenied />

    return (
        <Page>
            <PageHeader title={t('add_obligation')} back={{ href: '/dashboard/obligations', label: modules.label('obligations') }} />

            <Card>
                <form onSubmit={handleSubmit} noValidate className="ui-form">
                    <div id="field-title">
                        <Field label={t('title_label')} hint={used(title.length, TITLE_MAX)} error={fieldErrors.title || undefined}>{p => (
                            <TextInput {...p} name="title" autoComplete="off" dir="auto" value={title} maxLength={TITLE_MAX} disabled={isSubmitting}
                                onChange={e => { setTitle(e.target.value); clearError('title') }} />
                        )}</Field>
                    </div>
                    <div id="field-description">
                        <Field label={t('description_label')} hint={used(description.length, DESCRIPTION_MAX)} error={fieldErrors.description || undefined}>{p => (
                            <TextArea {...p} name="description" dir="auto" value={description} rows={4} maxLength={DESCRIPTION_MAX} disabled={isSubmitting}
                                onChange={e => { setDescription(e.target.value); clearError('description') }} />
                        )}</Field>
                    </div>
                    {/* The client it's done for, optional (DESIGN.md §5.5, An obligation's client). */}
                    {seesClients && (
                        <div id="field-clientId">
                            {clients.failed
                                ? (
                                    <div className="ui-field">
                                        <span className="ui-label">{t('location_client')}</span>
                                        <span className="ui-error" role="alert">{t('records_clients_failed')}</span>
                                        {/* Its own width, not the field's. */}
                                        <div><Button busy={clients.retrying} onClick={clients.retry}>{t('try_again')}</Button></div>
                                    </div>
                                )
                                : (
                                    <Field label={t('location_client')} hint={clients.loading ? t('loading') : t('obligation_client_hint')} error={fieldErrors.clientId || undefined}>{p => (
                                        <Select {...p} icon={StorefrontIcon} name="clientId" value={clientId} disabled={isSubmitting || clients.loading}
                                            onChange={e => { setClientPick({ id: e.target.value, company: selectedCompanyId ?? null }); clearError('clientId') }}
                                            options={[
                                                { value: '', label: t('task_no_client') },
                                                ...clients.clients.filter(c => !c.archived).map(c => ({ value: c.id, label: c.name })),
                                            ]} />
                                    )}</Field>
                                )}
                        </div>
                    )}
                    {/* Who it's for: as many as it needs, found by name (DESIGN.md §5.3). */}
                    <AssigneeChecklist
                        id="field-assigneeIds"
                        people={people === 'loading' ? undefined : people === 'failed' ? null : ordered}
                        onRetry={() => { setRetrying(true); setTries(n => n + 1) }}
                        retrying={retrying}
                        value={assigneeIds}
                        onChange={ids => { setAssigneeIds(ids); clearError('assigneeIds') }}
                        disabled={isSubmitting}
                        error={fieldErrors.assigneeIds || undefined}
                    />
                    <div id="field-deadline">
                        <DateTimePicker
                            label={t('deadline_label')}
                            value={deadline}
                            onChange={v => { setDeadline(v); clearError('deadline') }}
                            min={earliestDeadline(now).toISOString()}
                            error={fieldErrors.deadline || undefined}
                        />
                    </div>
                    {/* How often it comes round: a few options, so radio buttons (DESIGN.md §5.3). */}
                    <Choice
                        legend={t('recurrence_label')}
                        name="recurrence"
                        value={recurrence}
                        onChange={setRecurrence}
                        options={RECURRENCES.map(r => ({ value: r, label: t(`recurrence_${r.toLowerCase()}` as 'recurrence_one_time') }))}
                    />

                    {error && <p className="ui-error" role="alert">{error}</p>}
                    <div className="ui-form-actions">
                        <Button type="submit" variant="primary" icon={PlusIcon} busy={isSubmitting}>
                            {isSubmitting ? t('creating') : t('create_obligation_button')}
                        </Button>
                        <ButtonLink href={'/dashboard/obligations'}>{t('cancel')}</ButtonLink>
                    </div>
                </form>
            </Card>
        </Page>
    )
}

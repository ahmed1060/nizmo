'use client'

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { CircleHalfIcon, InfoIcon, TrayIcon } from "@phosphor-icons/react/ssr"
import { Button, ButtonLink, Card, Details, EmptyState, Field, FilterBar, FormNote, Page, PageHeader, Pager, Row, Rows, SearchInput, Section, Select, StatusBadge, TextArea, TextInput } from "@/components/ui"
import DateRangePicker from "@/components/DateRangePicker"
import { useListAddress, useSearchField } from "@/components/filters/useListAddress"
import TeamOnlyFilter from "@/components/filters/TeamOnlyFilter"
import { useLive } from "@/components/LiveUpdates"
import { useCompany } from "@/context/CompanyContext"
import { useLanguage } from "@/context/LanguageContext"
import { useModules } from "@/lib/useModules"
import { countOf } from "@/lib/plural"
import { useToast } from "@/context/ToastContext"
import { dayWithWeekday } from "@/lib/calendar-text"
import { clientName, clientsInOrder } from "@/lib/client-list"
import { personName, type PersonNames } from "@/lib/names"
import { formatDay } from "@/components/records/types"
import { MAX_TASK_REFERENCE_AMOUNT, TASK_REQUEST_STATES, WAITING_ON_ME, taskReferenceAmountText, taskReferenceAmountValue, taskReferenceMoney, taskRequestClose, taskRequestDecision, taskRequestErrorKey, taskRequestHref, taskRequestSubmit, type LinkedRecord, type TaskRequestFields, type TaskRequestFilters, type TaskRequestRow, type TaskRequestState } from "@/lib/task-request-values"

const BASE = "/dashboard/requests/task-requests"
/** Each state's words and pill, as the approved mockup shows them (canvas KwRyaaZ6ZfZ7yeWRRX5TAf). */
const STATE = {
    waiting: { label: "task_request_state_waiting", tone: "waiting" },
    ready: { label: "task_request_state_ready", tone: "progress" },
    created: { label: "task_request_state_created", tone: "good" },
    not_created: { label: "task_request_state_not_created", tone: "neutral" },
    rejected: { label: "task_request_state_rejected", tone: "problem" },
} as const
type ClientOption = { id: string; name: string; nameAr: string | null }
type Values = TaskRequestFields & { clientName: string | null; clientNameAr: string | null }
type TaskRequest = Values & {
    id: string; state: TaskRequestState; taskId: string | null; mayCreate: boolean; mayDecide: boolean
    /** The day it was sent, "2026-12-17", shown with its weekday to whoever reviews it (§7.55). */
    day: string
    requester: PersonNames; original: Values | null; rejectionReason: string | null; closeReason: string | null
    /** The record it asks to renew (§7.62). */
    record: LinkedRecord | null
}
/** A new request for renewing a record, and that record's client (§7.62). */
type Renewing = { record: LinkedRecord; client: ClientOption }

function StateBadge({ state }: { state: TaskRequestState }) {
    const { t } = useLanguage()
    return <StatusBadge tone={STATE[state].tone}>{t(STATE[state].label)}</StatusBadge>
}

/** A request's client, or that it has none yet. */
function ClientLine({ data }: { data: Pick<Values, "clientName" | "clientNameAr"> }) {
    const { t, locale } = useLanguage()
    return <>{data.clientName ? clientName({ name: data.clientName, nameAr: data.clientNameAr }, locale) : t("task_request_no_client_yet")}</>
}

/** "Commercial register, expired on 2 Dec 2026", with a link to open it where the viewer may (§7.62). */
function RecordLine({ record }: { record: LinkedRecord }) {
    const { t, locale } = useLanguage()
    const when = record.day ? t(record.expired ? "records_expired_on" : "records_expires_on").replace("{date}", formatDay(record.day, locale)) : null
    return <>
        <bdi>{record.content}</bdi>{when && <>{locale === "ar" ? "، " : ", "}{when}</>}
        {record.canOpen && <>{" "}<a href={`/dashboard/records/${encodeURIComponent(record.id)}`}>{t("records_view")}</a></>}
    </>
}

function RequestRow({ row, own = false }: { row: TaskRequestRow; own?: boolean }) {
    const { t, locale } = useLanguage()
    // With its weekday, so a reviewer sees which day it was without counting (§7.55).
    const day = dayWithWeekday(row.day, locale)
    const money = t("task_request_money").replace("{fees}", taskReferenceMoney(row.fees, locale))
        .replace("{cost}", taskReferenceMoney(row.expectedCost, locale))
    return <Row href={taskRequestHref(row.id)} title={row.title}
        detail={own ? day : t("task_request_from").replace("{name}", personName(row.requester, locale)).replace("{date}", day)}
        note={[<ClientLine key="client" data={row} />, money, row.reason && t("task_request_reason_line").replace("{reason}", row.reason)]}
        end={<StateBadge state={row.state} />} />
}

export function TaskRequestList({ filters, counts, rows, total, page, pages, mayAsk, superAdmin = false }: {
    filters: TaskRequestFilters; counts: { waiting: number; ready: number; onMe: number | null }; mayAsk: boolean
    rows: TaskRequestRow[]; total: number; page: number; pages: number
    /** The Super Admin's list follows the company picked in the header, as Requests does. */
    superAdmin?: boolean
}) {
    const { t, locale } = useLanguage()
    const modules = useModules()
    const router = useRouter()
    useLive("requests", () => router.refresh())
    const number = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-EG")
    // One list with a filter bar, like the other pages (§7.55, mockup
    // 7LNsohnhmyYtoRLwpaTMjz): where it stands, the days it was sent
    // between, and words in its title, client or who asked.
    const { picked, listed, go } = useListAddress(BASE)
    const { query, setQuery, clear } = useSearchField(picked.get("search") || "", go)
    const state = picked.get("state") || ""
    const from = picked.get("from") || ""
    const to = picked.get("to") || ""
    // Their team's alone, opened from a number on Home that counted those (§7.74).
    const teamOnly = picked.get("view") === "team"
    const filtersOn = (teamOnly ? 1 : 0) + (state ? 1 : 0) + (from || to ? 1 : 0)
    const resetFilters = () => {
        clear()
        go({ state: "", from: "", to: "", search: "", view: "" })
    }
    // The Super Admin's picked company, which the server reads from the address
    // (found by Codex on PR 532): a company picked in the header narrows the list.
    const { selectedCompanyId } = useCompany()
    useEffect(() => {
        if (superAdmin && (selectedCompanyId ?? "") !== (listed.get("companyId") ?? "")) go({ companyId: selectedCompanyId ?? "" })
    }, [superAdmin, selectedCompanyId, listed, go])
    // Only what waits on someone is counted, as the mockup shows it.
    const counted = (label: string, count: number) => count > 0 ? `${label} (${number.format(count)})` : label
    const stateOption = (item: TaskRequestState) => {
        const count = item === "waiting" ? counts.waiting : item === "ready" ? counts.ready : 0
        return { value: item as string, label: counted(t(STATE[item].label), count) }
    }
    // What waits on them, which Home's number opens (§7.74): for whoever reviews requests or makes tasks of them.
    const onMe = counts.onMe !== null || state === WAITING_ON_ME
        ? [{ value: WAITING_ON_ME as string, label: counted(t("task_requests_state_on_me"), counts.onMe ?? 0) }] : []
    const searchLabel = t("task_requests_search")
    const narrowed = filtersOn > 0 || !!filters.search

    return <Page>
        <PageHeader title={t("task_requests")} back={{ href: "/dashboard/requests", label: modules.label("requests") }}
            action={mayAsk && <ButtonLink variant="primary" href={`${BASE}/new`}>{t("task_request_new")}</ButtonLink>} />
        <FilterBar
            search={<Field label={searchLabel} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={searchLabel} value={query} onChange={e => setQuery(e.target.value)} />}</Field>}
            activeCount={filtersOn}
            onReset={filtersOn > 0 || query ? resetFilters : undefined}
        >
            <TeamOnlyFilter on={teamOnly} onClear={() => go({ view: "" })} />
            <Field label={t("task_requests_state_label")} hideLabel>{p => (
                <Select {...p} icon={CircleHalfIcon} value={state} onChange={e => go({ state: e.target.value })}
                    options={[{ value: "", label: t("task_requests_state_all") }, ...onMe, ...TASK_REQUEST_STATES.map(stateOption)]} />
            )}</Field>
            <DateRangePicker hideLabel label={t("task_requests_sent_between")} dateFrom={from} dateTo={to}
                onChange={(nextFrom, nextTo) => go({ from: nextFrom, to: nextTo })} />
        </FilterBar>
        {rows.length > 0 ? <Rows label={t("task_requests")}>
            {rows.map(row => <RequestRow key={row.id} row={row} />)}
        </Rows> : <EmptyState icon={TrayIcon} title={t(narrowed ? "task_requests_none_match" : "task_requests_empty")} />}
        {total > 0 && <Pager page={page} pageCount={pages} onPage={p => go({ page: String(p) })}
            summary={countOf(t, locale, total, "task_requests")} />}
    </Page>
}

function ValueDetails({ data, record }: { data: Values; record?: LinkedRecord | null }) {
    const { t, locale } = useLanguage()
    return <>
        <Details items={[
            { label: t("location_client"), value: <ClientLine data={data} /> },
            ...(record ? [{ label: t("task_request_linked_record"), value: <RecordLine record={record} /> }] : []),
            { label: t("task_reference_fees"), value: taskReferenceMoney(data.fees, locale) },
            { label: t("task_reference_expected"), value: taskReferenceMoney(data.expectedCost, locale) },
        ]} />
        <p className="ui-prose" dir="auto">{data.description}</p>
    </>
}

function TaskRequestForm({ clients, request, renewing }: { clients: ClientOption[]; request?: TaskRequest; renewing?: Renewing }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const router = useRouter()
    // A renewal starts from its record (§7.62): its title and a description
    // naming the record, its client and when it expired, to change as needed.
    const renewal = renewing && (() => {
        const { record, client: owner } = renewing
        const day = record.day ? formatDay(record.day, locale) : ""
        return {
            title: t("records_renewal_title").replace("{content}", record.content).slice(0, 100),
            description: t(record.expired ? "records_renewal_description_expired" : "records_renewal_description_soon")
                .replace("{content}", record.content).replace("{client}", clientName(owner, locale)).replace("{date}", day).slice(0, 1000),
        }
    })()
    const [title, setTitle] = useState(request?.title ?? renewal?.title ?? "")
    const [description, setDescription] = useState(request?.description ?? renewal?.description ?? "")
    const [clientId, setClientId] = useState(request?.clientId ?? renewing?.client.id ?? "")
    // Empty, with 0 as the placeholder, for the person asking and the reviewer.
    const [fees, setFees] = useState(taskReferenceAmountText(request?.fees))
    const [expectedCost, setExpectedCost] = useState(taskReferenceAmountText(request?.expectedCost))
    const [rejecting, setRejecting] = useState(false)
    const [reason, setReason] = useState("")
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState("")
    const [fields, setFields] = useState<Record<string, string[] | undefined>>({})
    const options = clientsInOrder(clients, locale)
    if (request?.clientId && request.clientName && !options.some(client => client.id === request.clientId)) {
        options.unshift({ id: request.clientId, name: request.clientName, nameAr: request.clientNameAr })
    }
    // The record's client, whoever's accountant they are: a renewal takes it.
    if (renewing && !options.some(client => client.id === renewing.client.id)) options.unshift(renewing.client)

    const submit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault()
        if (busy) return
        const data = { title, description, clientId: clientId || null, fees: taskReferenceAmountValue(fees), expectedCost: taskReferenceAmountValue(expectedCost), ...(renewing && !request ? { recordId: renewing.record.id } : {}) }
        const parsed = request ? taskRequestDecision.safeParse({ ...data, decision: rejecting ? "REJECTED" : "APPROVED", reason })
            : taskRequestSubmit.safeParse(data)
        if (!parsed.success) {
            setFields(parsed.error.flatten().fieldErrors)
            const form = event.currentTarget
            requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
            return
        }
        setFields({})
        setError("")
        setBusy(true)
        try {
            const payload = { headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.data) }
            const res = request
                ? await fetch(`/api/requests/task-requests/${encodeURIComponent(request.id)}`, { ...payload, method: "PATCH" })
                : await fetch("/api/requests/task-requests", { ...payload, method: "POST" })
            const body = await res.json()
            if (!res.ok) {
                setError(t(taskRequestErrorKey(body.code)))
                if (body.code === "TASK_REQUEST_DECIDED") router.refresh()
                return
            }
            if (!request) {
                showToast(t("request_submitted_success"), "success")
                router.replace(taskRequestHref(body.data.id))
            } else {
                showToast(t("request_action_success"), "success")
            }
            router.refresh()
        } catch {
            setError(t("error_generic"))
        } finally {
            setBusy(false)
        }
    }

    // A renewal's client is its record's, shown and not chosen.
    const client = renewing && !request ? <Field label={t("location_client")}>{p =>
        <TextInput {...p} value={clientName(renewing.client, locale)} readOnly />
    }</Field> : <Field label={t("task_request_client_optional")}>{p =>
        <Select {...p} value={clientId} onChange={e => setClientId(e.target.value)} disabled={busy}
            options={[{ value: "", label: t("task_no_client") }, ...options.map(option => ({ value: option.id, label: clientName(option, locale) }))]} />
    }</Field>

    return <form onSubmit={submit} noValidate className="ui-form">
        {/* The record it renews, and its client, first, as the approved mockup has them (§7.62). */}
        {renewing && !request && <>
            <Details items={[{ label: t("task_request_linked_record"), value: <RecordLine record={renewing.record} /> }]} />
            {client}
        </>}
        <Field label={t("title_label")} error={fields.title && t("task_title_validation")}>{p =>
            <TextInput {...p} dir="auto" value={title} maxLength={100} onChange={e => setTitle(e.target.value)} disabled={busy} />
        }</Field>
        <Field label={t("description_label")} error={fields.description && t("task_description_validation")}>{p =>
            <TextArea {...p} dir="auto" value={description} rows={4} maxLength={1000} onChange={e => setDescription(e.target.value)} disabled={busy} />
        }</Field>
        {/* The mockup puts the client beside the money when reviewing, and above it when asking. */}
        {!request && !renewing && client}
        <div className="ui-field-row">
            {request && client}
            <Field label={t("task_reference_fees_egp")} error={fields.fees && t("task_reference_amount_error")}>{p =>
                <TextInput {...p} type="number" min={0} max={MAX_TASK_REFERENCE_AMOUNT} step="0.01" inputMode="decimal" placeholder="0" value={fees} onChange={e => setFees(e.target.value)} disabled={busy} />
            }</Field>
            <Field label={t("task_reference_expected_egp")} error={fields.expectedCost && t("task_reference_amount_error")}>{p =>
                <TextInput {...p} type="number" min={0} max={MAX_TASK_REFERENCE_AMOUNT} step="0.01" inputMode="decimal" placeholder="0" value={expectedCost} onChange={e => setExpectedCost(e.target.value)} disabled={busy} />
            }</Field>
        </div>
        {rejecting && <Field label={t("task_request_rejection_reason")} error={fields.reason && t("task_request_reason_required")}>{p =>
            <TextArea {...p} value={reason} maxLength={500} rows={3} onChange={e => setReason(e.target.value)} disabled={busy} />
        }</Field>}
        {error && <p role="alert" className="ui-error">{error}</p>}
        <div className="ui-form-actions">
            {request && <Button disabled={busy} onClick={() => setRejecting(!rejecting)}>{t(rejecting ? "cancel" : "task_request_reject_with_reason")}</Button>}
            <Button type="submit" variant={rejecting ? "danger" : "primary"} busy={busy}>
                {t(!request ? "requests_send" : rejecting ? "reject_button" : "approve_button")}
            </Button>
            {!request && <ButtonLink href={BASE}>{t("cancel")}</ButtonLink>}
        </div>
        {request && !rejecting && <FormNote icon={InfoIcon}>
            <strong>{t("task_request_after_title")}</strong> {t("task_request_after_body")}
        </FormNote>}
    </form>
}

/** Closing an approved request nobody will make a task for, with a reason the person who asked is told. */
function CloseRequest({ request }: { request: TaskRequest }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const router = useRouter()
    const [open, setOpen] = useState(false)
    const [reason, setReason] = useState("")
    const [invalid, setInvalid] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState("")

    const submit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault()
        if (busy) return
        const parsed = taskRequestClose.safeParse({ reason })
        setInvalid(!parsed.success)
        if (!parsed.success) return
        setError("")
        setBusy(true)
        try {
            const res = await fetch(`/api/requests/task-requests/${encodeURIComponent(request.id)}/close`, {
                method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.data),
            })
            const body = await res.json()
            if (!res.ok) {
                setError(t(taskRequestErrorKey(body.code)))
                router.refresh()
                return
            }
            showToast(t("task_request_closed_success"), "success")
            router.refresh()
        } catch {
            setError(t("error_generic"))
        } finally {
            setBusy(false)
        }
    }

    if (!open) return <div className="ui-form-actions"><Button onClick={() => setOpen(true)}>{t("task_request_close_action")}</Button></div>
    return <Card>
        <form onSubmit={submit} noValidate className="ui-form">
            <Field label={t("task_request_close_reason")} hint={t("task_request_close_hint").replace("{name}", personName(request.requester, locale))}
                error={invalid ? t("task_request_reason_required") : undefined}>{p =>
                <TextArea {...p} value={reason} maxLength={500} rows={3} onChange={e => setReason(e.target.value)} disabled={busy} />
            }</Field>
            {error && <p role="alert" className="ui-error">{error}</p>}
            <div className="ui-form-actions">
                <Button disabled={busy} onClick={() => setOpen(false)}>{t("cancel")}</Button>
                <Button type="submit" variant="danger" busy={busy}>{t("task_request_close_action")}</Button>
            </div>
        </form>
    </Card>
}

export function TaskRequestScreen({ clients, request, mine = [], renewing }: { clients: ClientOption[]; request?: TaskRequest; mine?: TaskRequestRow[]; renewing?: Renewing }) {
    const { t, locale } = useLanguage()
    const router = useRouter()
    useLive("requests", () => router.refresh())
    const deciding = !!request?.mayDecide

    return <Page>
        <PageHeader title={t(!request ? "task_request_new" : deciding ? "task_request_review_title" : "task_request")}
            subtitle={!request ? t("task_request_new_hint") : deciding ? t("task_request_review_hint").replace("{name}", personName(request.requester, locale)) : request.title}
            back={{ href: BASE, label: t("task_requests") }} action={request && <StateBadge state={request.state} />} />
        <Card>
            {/* When it was sent, with its weekday, so a reviewer sees which day it was before deciding (§7.55). */}
            {request && <Details items={[{ label: t("requested_on"), value: dayWithWeekday(request.day, locale) }]} />}
            {/* The record it renews, above the reviewer's form (§7.62). */}
            {request?.mayDecide && request.record && <Details items={[{ label: t("task_request_linked_record"), value: <RecordLine record={request.record} /> }]} />}
            {!request || request.mayDecide ? <TaskRequestForm key={request?.id ?? "new"} clients={clients} request={request} renewing={renewing} />
                : <ValueDetails data={request} record={request.record} />}
            {request?.rejectionReason && <Details items={[{ label: t("task_request_rejection_reason"), value: request.rejectionReason }]} />}
            {request?.closeReason && <Details items={[{ label: t("task_request_close_reason_shown"), value: request.closeReason }]} />}
        </Card>
        {request?.original && request.state !== "waiting" && <Card>
            <details>
                <summary>{t("task_request_original")}</summary>
                <Details items={[{ label: t("title_label"), value: request.original.title }]} />
                <ValueDetails data={request.original} />
            </details>
        </Card>}
        {request && (request.mayCreate || request.taskId) && <div className="ui-form-actions">
            {request.mayCreate && <ButtonLink variant="primary" href={`/dashboard/tasks/new?requestId=${encodeURIComponent(request.id)}`}>{t("create_task_button")}</ButtonLink>}
            {request.taskId && <ButtonLink href={`/dashboard/tasks/${encodeURIComponent(request.taskId)}`}>{t("task_request_view_task")}</ButtonLink>}
        </div>}
        {request?.mayCreate && <CloseRequest key={request.id} request={request} />}
        {!request && mine.length > 0 && <Section title={t("task_request_yours")}>
            <Rows label={t("task_request_yours")}>{mine.map(row => <RequestRow key={row.id} row={row} own />)}</Rows>
        </Section>}
    </Page>
}

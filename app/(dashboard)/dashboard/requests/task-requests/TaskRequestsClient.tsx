'use client'

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { TrayIcon } from "@phosphor-icons/react/ssr"
import { Button, ButtonLink, Card, Details, EmptyState, Field, Page, PageHeader, Row, Rows, Select, StatusBadge, TabLinks, TextArea, TextInput } from "@/components/ui"
import { useLive } from "@/components/LiveUpdates"
import { useCompany } from "@/context/CompanyContext"
import { useLanguage } from "@/context/LanguageContext"
import { useToast } from "@/context/ToastContext"
import { clientName, clientsInOrder } from "@/lib/client-list"
import { personName, type PersonNames } from "@/lib/names"
import { MAX_TASK_REFERENCE_AMOUNT, taskReferenceMoney, taskRequestDecision, taskRequestErrorKey, taskRequestFields, taskRequestHref, type TaskRequestFields, type TaskRequestQueue } from "@/lib/task-request-values"

const BASE = "/dashboard/requests/task-requests"
const QUEUE_LABELS = { mine: "requests_tab_mine", review: "requests_tab_review", create: "task_requests_ready" } as const
const REQUEST_STATUS = {
    PENDING: { label: "status_pending", tone: "waiting" },
    APPROVED: { label: "status_approved", tone: "good" },
    REJECTED: { label: "status_rejected", tone: "problem" },
} as const
type Status = keyof typeof REQUEST_STATUS
type ClientOption = { id: string; name: string; nameAr: string | null }
type Values = TaskRequestFields & { clientName: string | null; clientNameAr: string | null }
type TaskRequest = Values & {
    id: string; status: Status; taskCreated: boolean; taskId: string | null; mayCreate: boolean; mayDecide: boolean
    original: Values | null; rejectionReason: string | null
}

function RequestStatus({ status }: { status: Status }) {
    const { t } = useLanguage()
    return <StatusBadge tone={REQUEST_STATUS[status].tone}>{t(REQUEST_STATUS[status].label)}</StatusBadge>
}

function CreationStatus({ created }: { created: boolean }) {
    const { t } = useLanguage()
    return <StatusBadge tone={created ? "good" : "neutral"}>{t(created ? "task_request_created" : "task_request_not_created")}</StatusBadge>
}

export function TaskRequestList({ queues, queue, rows, page, pages, mayAsk, done, companyId, superAdmin = false }: {
    queues: Record<TaskRequestQueue, boolean>; queue: TaskRequestQueue; mayAsk: boolean
    rows: { id: string; title: string; status: Status; taskCreated: boolean; requester: PersonNames }[]
    page: number; pages: number; done: boolean; companyId?: string
    /** The Super Admin's list follows the company picked in the header, as Requests does. */
    superAdmin?: boolean
}) {
    const { t, locale } = useLanguage()
    const router = useRouter()
    useLive("requests", () => router.refresh())
    const tabs = (Object.keys(queues) as TaskRequestQueue[]).filter(item => queues[item])
    const href = (next: TaskRequestQueue, nextPage = 1, history = false) => `${BASE}?${new URLSearchParams({
        queue: next, ...(nextPage > 1 ? { page: String(nextPage) } : {}),
        ...(history ? { done: "true" } : {}), ...(companyId ? { companyId } : {}),
    })}`
    // The Super Admin's picked company, which the server reads from the address
    // (found by Codex on PR 532): a company picked in the header narrows the list.
    const { selectedCompanyId } = useCompany()
    useEffect(() => {
        if (!superAdmin || (selectedCompanyId ?? "") === (companyId ?? "")) return
        router.replace(`${BASE}?${new URLSearchParams({
            queue, ...(done ? { done: "true" } : {}), ...(selectedCompanyId ? { companyId: selectedCompanyId } : {}),
        })}`)
    }, [superAdmin, selectedCompanyId, companyId, queue, done, router])

    return <Page>
        <PageHeader title={t("task_requests")} back={{ href: "/dashboard/requests", label: t("requests_tabs_label") }}
            action={mayAsk && <ButtonLink variant="primary" href={`${BASE}/new`}>{t("task_request_new")}</ButtonLink>} />
        {tabs.length > 1 && <TabLinks label={t("task_requests")} items={tabs.map(item => ({
            href: href(item), label: t(QUEUE_LABELS[item]), current: queue === item,
        }))} />}
        {queue === "review" && <TabLinks label={t("requests_show_label")} items={[
            { href: href(queue), label: t("requests_show_waiting"), current: !done },
            { href: href(queue, 1, true), label: t("requests_show_done"), current: done },
        ]} />}
        {rows.length > 0 ? <Rows label={t(QUEUE_LABELS[queue])}>
            {rows.map(row => <Row key={row.id} href={taskRequestHref(row.id)} title={row.title}
                detail={queue === "mine" ? undefined : personName(row.requester, locale)}
                end={<><RequestStatus status={row.status} />{row.status === "APPROVED" && <CreationStatus created={row.taskCreated} />}</>} />)}
        </Rows> : <EmptyState icon={TrayIcon} title={t("task_requests_empty")} />}
        {pages > 1 && <div className="ui-form-actions">
            {page > 1 && <ButtonLink href={href(queue, page - 1, done)}>{t("task_request_previous_page")}</ButtonLink>}
            {page < pages && <ButtonLink href={href(queue, page + 1, done)}>{t("task_request_next_page")}</ButtonLink>}
        </div>}
    </Page>
}

function ValueDetails({ data }: { data: Values }) {
    const { t, locale } = useLanguage()
    const name = data.clientName ? clientName({ name: data.clientName, nameAr: data.clientNameAr }, locale) : t("task_no_client")

    return <>
        <Details items={[
            { label: t("location_client"), value: name },
            { label: t("task_reference_fees"), value: taskReferenceMoney(data.fees, locale) },
            { label: t("task_reference_expected"), value: taskReferenceMoney(data.expectedCost, locale) },
        ]} />
        <p className="ui-prose" dir="auto">{data.description}</p>
    </>
}

function TaskRequestForm({ clients, request }: { clients: ClientOption[]; request?: TaskRequest }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const router = useRouter()
    const [title, setTitle] = useState(request?.title ?? "")
    const [description, setDescription] = useState(request?.description ?? "")
    const [clientId, setClientId] = useState(request?.clientId ?? "")
    const [fees, setFees] = useState(String(request?.fees ?? 0))
    const [expectedCost, setExpectedCost] = useState(String(request?.expectedCost ?? 0))
    const [rejecting, setRejecting] = useState(false)
    const [reason, setReason] = useState("")
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState("")
    const [fields, setFields] = useState<Record<string, string[] | undefined>>({})
    const options = clientsInOrder(clients, locale)
    if (request?.clientId && request.clientName && !options.some(client => client.id === request.clientId)) {
        options.unshift({ id: request.clientId, name: request.clientName, nameAr: request.clientNameAr })
    }

    const submit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault()
        if (busy) return
        const data = { title, description, clientId: clientId || null, fees: Number(fees), expectedCost: Number(expectedCost) }
        const parsed = request ? taskRequestDecision.safeParse({ ...data, decision: rejecting ? "REJECTED" : "APPROVED", reason })
            : taskRequestFields.safeParse(data)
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

    return <form onSubmit={submit} noValidate className="ui-form">
        <Field label={t("title_label")} error={fields.title && t("task_title_validation")}>{p =>
            <TextInput {...p} dir="auto" value={title} maxLength={100} onChange={e => setTitle(e.target.value)} disabled={busy} />
        }</Field>
        <Field label={t("description_label")} error={fields.description && t("task_description_validation")}>{p =>
            <TextArea {...p} dir="auto" value={description} rows={4} maxLength={1000} onChange={e => setDescription(e.target.value)} disabled={busy} />
        }</Field>
        <Field label={t("task_request_client_optional")}>{p =>
            <Select {...p} value={clientId} onChange={e => setClientId(e.target.value)} disabled={busy}
                options={[{ value: "", label: t("task_no_client") }, ...options.map(client => ({ value: client.id, label: clientName(client, locale) }))]} />
        }</Field>
        <Field label={t("task_reference_fees_egp")} error={fields.fees && t("task_reference_amount_error")}>{p =>
            <TextInput {...p} type="number" min={0} max={MAX_TASK_REFERENCE_AMOUNT} step="0.01" inputMode="decimal" value={fees} onChange={e => setFees(e.target.value)} disabled={busy} />
        }</Field>
        <Field label={t("task_reference_expected_egp")} error={fields.expectedCost && t("task_reference_amount_error")}>{p =>
            <TextInput {...p} type="number" min={0} max={MAX_TASK_REFERENCE_AMOUNT} step="0.01" inputMode="decimal" value={expectedCost} onChange={e => setExpectedCost(e.target.value)} disabled={busy} />
        }</Field>
        {rejecting && <Field label={t("task_request_rejection_reason")} error={fields.reason && t("task_request_reason_required")}>{p =>
            <TextArea {...p} value={reason} maxLength={500} rows={3} onChange={e => setReason(e.target.value)} disabled={busy} />
        }</Field>}
        {error && <p role="alert" className="ui-error">{error}</p>}
        <div className="ui-form-actions">
            {request && <Button disabled={busy} onClick={() => setRejecting(!rejecting)}>{t(rejecting ? "cancel" : "reject_button")}</Button>}
            <Button type="submit" variant={rejecting ? "danger" : "primary"} busy={busy}>
                {t(!request ? "requests_send" : rejecting ? "reject_button" : "approve_button")}
            </Button>
            {!request && <ButtonLink href={BASE}>{t("cancel")}</ButtonLink>}
        </div>
    </form>
}

export function TaskRequestScreen({ clients, request }: { clients: ClientOption[]; request?: TaskRequest }) {
    const { t } = useLanguage()
    const router = useRouter()
    useLive("requests", () => { if (request) router.refresh() })

    return <Page>
        <PageHeader title={t(!request ? "task_request_new" : request.mayDecide ? "task_request_review" : "task_request")}
            subtitle={request?.title} back={{ href: BASE, label: t("task_requests") }} />
        {request && <Card>
            <Details items={[
                { label: t("task_request_status"), value: <RequestStatus status={request.status} /> },
                { label: t("task_request_creation_status"), value: <CreationStatus created={request.taskCreated} /> },
            ]} />
        </Card>}
        <Card>
            {!request || request.mayDecide ? <TaskRequestForm key={request?.id ?? "new"} clients={clients} request={request} />
                : <ValueDetails data={request} />}
            {request?.rejectionReason && <Details items={[{ label: t("task_request_rejection_reason"), value: request.rejectionReason }]} />}
        </Card>
        {request?.original && request.status !== "PENDING" && <Card>
            <details>
                <summary>{t("task_request_original")}</summary>
                <Details items={[{ label: t("title_label"), value: request.original.title }]} />
                <ValueDetails data={request.original} />
            </details>
        </Card>}
        {request && <div className="ui-form-actions">
            {request.mayCreate && <ButtonLink variant="primary" href={`/dashboard/tasks/new?requestId=${encodeURIComponent(request.id)}`}>{t("create_task_button")}</ButtonLink>}
            {request.taskId && <ButtonLink href={`/dashboard/tasks/${encodeURIComponent(request.taskId)}`}>{t("task_request_view_task")}</ButtonLink>}
        </div>}
    </Page>
}

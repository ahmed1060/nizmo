'use client'

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { CaretDownIcon, CaretUpIcon, PlusIcon } from "@phosphor-icons/react/ssr"
import { useLanguage } from "@/context/LanguageContext"
import { useModules } from "@/lib/useModules"
import { useLive } from "@/components/LiveUpdates"
import { Button, Card, Details, Dialog, Page, PageHeader, StatusBadge, taskStatusTone } from "@/components/ui"
import SafeDate from "@/components/SafeDate"
import { TaskForm } from "@/components/tasks/TaskCreationForm"
import { isApproved } from "@/lib/rating"
import { RATING_ANCHOR } from "@/lib/notice-target"
import { apiErrorText } from "@/lib/api-error-text"
import { useBusyAction } from "@/lib/useBusyAction"
import type { TranslationKey } from "@/lib/translations"

type TaskCard = { id: string; title: string; status: string; original: boolean; mine: boolean; content: ReactNode }
type VisibleOriginal = { id: string; title: string; createdAt: string; finishedAt: string | null }

// The address's #, as a rating notice sets it (lib/notice-target.ts,
// ratingCard): nothing on the server, so the page is drawn the same there
// and in the browser before it's read.
const onHashChange = (changed: () => void) => {
    window.addEventListener("hashchange", changed)
    return () => window.removeEventListener("hashchange", changed)
}
const hashNow = () => window.location.hash
const noHash = () => ""

/**
 * The task being worked on, the only one open as the page opens (the owner's
 * word, 22 December): the one the address is of, or the viewer's own under
 * way, then any under way, then the first not approved. None once all are.
 */
export function workedOn(tasks: Pick<TaskCard, "id" | "status" | "mine">[], viewed: string | null): string | null {
    const underWay = tasks.filter(task => task.status === "IN_PROGRESS")
    const picked = tasks.find(task => task.id === viewed) ?? underWay.find(task => task.mine) ?? underWay[0]
        ?? tasks.find(task => !isApproved(task.status))
    return picked?.id ?? null
}

export default function NestedTaskPage({ standalone = false, viewed = null, original, tasks, addTo, mayFinish, approvalsNeeded }: {
    standalone?: boolean
    /** The linked task the address is of, unless it's the original's. */
    viewed?: string | null
    original: VisibleOriginal | null
    tasks: TaskCard[]
    addTo: { id: string; companyId: string; client?: { id: string; name: string; nameAr: string | null } | null } | null
    mayFinish: boolean
    approvalsNeeded: number | null
}) {
    const { t, locale } = useLanguage()
    const modules = useModules()
    const router = useRouter()
    const action = useBusyAction()
    const [expanded, setExpanded] = useState<Record<string, { status: string; open: boolean }>>({})
    // Kept while it isn't approved, so handing it in doesn't fold it away.
    const [first] = useState(() => workedOn(tasks, viewed))
    const working = tasks.some(task => task.id === first && (task.id === viewed || !isApproved(task.status))) ? first : workedOn(tasks, viewed)
    const [adding, setAdding] = useState(false)
    const [confirming, setConfirming] = useState(false)
    const [error, setError] = useState("")
    useLive(["tasks", "costs", "requests"], () => router.refresh())
    // A rating notice opens the task it's about, folded or not, on its rating.
    const hash = useSyncExternalStore(onHashChange, hashNow, noHash)
    const rated = hash.startsWith(`#${RATING_ANCHOR}`) ? hash.slice(RATING_ANCHOR.length + 1) : null
    useEffect(() => {
        if (rated) document.getElementById(`${RATING_ANCHOR}${rated}`)?.scrollIntoView({ block: "start" })
    }, [rated])

    async function finish() {
        if (!original) return
        try {
            const response = await fetch(`/api/tasks/${encodeURIComponent(original.id)}/nested`, { method: "PATCH" })
            if (!response.ok) {
                setError(apiErrorText(await response.text(), t("nested_finish_failed")))
            } else {
                setError("")
            }
        } catch {
            setError(t("nested_finish_failed"))
        }
        setConfirming(false)
        router.refresh()
    }

    const format = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-GB")
    return <Page>
        {!standalone && <PageHeader title={
            <span className="ui-title-with-badge">
                <bdi>{original?.title ?? t("nested_tasks")}</bdi>
                {original && <StatusBadge tone={original.finishedAt ? "good" : "progress"}>
                    {t(original.finishedAt ? "nested_finished" : "status_in_progress")}
                </StatusBadge>}
            </span>
        } back={{ href: "/dashboard/tasks", label: modules.label("tasks") }} />}

        {original && <Card>
            <Details items={[
                { label: t("nested_first_created"), value: <SafeDate date={original.createdAt} locale={locale} /> },
                ...(original.finishedAt ? [{ label: t("nested_finished_at"), value: <SafeDate date={original.finishedAt} locale={locale} /> }] : []),
            ]} />
        </Card>}

        {tasks.map(task => {
            const choice = expanded[task.id]
            const open = standalone || (choice?.status === task.status ? choice.open : task.id === rated || task.id === working)
            const contentId = `nested-task-${task.id}`
            const Arrow = open ? CaretUpIcon : CaretDownIcon
            // Keep the keyed card and its content in place when the first linked task arrives.
            return <section className={standalone ? undefined : "ui-nested-task"} key={task.id}>
                {!standalone && <h2 className="ui-nested-task-heading">
                    <button type="button" className="ui-nested-task-toggle" aria-expanded={open} aria-controls={contentId}
                        onClick={() => setExpanded({ ...expanded, [task.id]: { status: task.status, open: !open } })}>
                        <span>
                            <bdi>{task.title}</bdi>
                            {task.original && <small>{t("nested_original_task")}</small>}
                        </span>
                        <StatusBadge tone={taskStatusTone(task.status)}>{t(`status_${task.status.toLowerCase()}` as TranslationKey)}</StatusBadge>
                        <Arrow size={16} aria-hidden="true" />
                    </button>
                </h2>}
                <div id={contentId} hidden={!open}>{task.content}</div>
            </section>
        })}

        {adding && addTo && !original?.finishedAt && <TaskForm nested={{ ...addTo, onClose: () => setAdding(false) }} />}
        {(addTo || mayFinish) && !original?.finishedAt && <div className="ui-page-actions">
            {addTo && !adding && <Button icon={PlusIcon} onClick={() => setAdding(true)}>{t("nested_add_task")}</Button>}
            {mayFinish && <Button variant="primary" disabled={approvalsNeeded !== 0} onClick={() => setConfirming(true)}>
                {t("nested_finish_action")}
            </Button>}
        </div>}
        {mayFinish && !original?.finishedAt && approvalsNeeded !== null && approvalsNeeded > 0 &&
            <p className="ui-hint">{t("nested_approvals_needed").replace("{count}", format.format(approvalsNeeded))}</p>}
        {error && <p className="ui-error" role="alert">{error}</p>}

        {confirming && !original?.finishedAt && <Dialog open title={t("nested_finish_confirm_title")}
            onClose={() => { if (!action.running) setConfirming(false) }}
            actions={<>
                <Button disabled={action.running} onClick={() => setConfirming(false)}>{t("cancel")}</Button>
                <Button variant="primary" busy={action.running} disabled={approvalsNeeded !== 0 || !mayFinish || action.running}
                    onClick={() => { void action.run("finish", finish) }}>{t("nested_finish_action")}</Button>
            </>}>
            <p>{t(approvalsNeeded === 0 ? "nested_finish_confirm_body" : "nested_finish_changed")}</p>
        </Dialog>}
    </Page>
}

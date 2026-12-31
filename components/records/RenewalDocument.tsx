'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import DatePickerSingle from '@/components/DatePickerSingle'
import { Button, Choice, Dialog, Field, FileChip, FileChips, FilePicker, TextArea } from '@/components/ui'
import { RECORD_FILES_FOLDER, RECORD_FILES_MAX, RECORD_FILE_ACCEPT, type RecordFile } from '@/lib/record-files'
import { discardUploads as discard } from './discard-uploads'
import type { RecordItem } from './types'
import type { RecordSectionKind } from '@/lib/record-sections'
import { RECORD_TEXT_MAX } from '@/lib/validations/record.schema'
import { shownFileName } from '@/lib/file-kind'
import { fileToSend, pickMaxBytes, pickMaxText } from '@/lib/smaller-file'

const KINDS = RECORD_FILE_ACCEPT.split(',')

/** A renewed record as it's sent: its new expiry date and its files, or, for a text record, its text (CLIENTS_PLAN.md §9.1). */
export type RenewalDocument = { expiryDate: string; files: RecordFile[]; content?: string }

/** The record being renewed: what its section holds, and its text now. */
export type RenewedRecord = { kind: RecordSectionKind; content: string }

/**
 * The new expiry date and file of a renewed document (LATER_CHANGES_PLAN.md
 * §7.62), both needed, for completing a renewal and for finishing its task.
 * The files upload once it's sent, and what it uploaded that wasn't saved is
 * removed again when it closes, as a record's form does. A text record has
 * its new date and its text, to change where it needs to, and no file
 * (CLIENTS_PLAN.md §9.1).
 */
export function useRenewalDocument(busy: boolean, record: RenewedRecord) {
    const isText = record.kind === 'TEXT'
    const [content, setContent] = useState(record.content)
    const { t, locale } = useLanguage()
    const [expiryDate, setExpiryDate] = useState('')
    const [uploaded, setUploaded] = useState<RecordFile[]>([])
    const [picked, setPicked] = useState<File[]>([])
    const [errors, setErrors] = useState<{ date?: string; files?: string; content?: string }>({})
    const unsaved = useRef<string[]>([])
    // A save on its way, and whether it has closed since it began, as a
    // record's form keeps them (Codex on PR 558).
    const inFlight = useRef(false)
    const closed = useRef(false)
    useEffect(() => {
        const list = unsaved.current
        closed.current = false
        return () => {
            closed.current = true
            // A save still on its way may yet keep them: it decides once it hears back.
            if (!inFlight.current) discard(list.splice(0))
        }
    }, [])

    const addFiles = (files: File[]) => {
        const room = RECORD_FILES_MAX - uploaded.length - picked.length
        const ok: File[] = []
        let problem: string | undefined
        for (const f of files) {
            const kind = f.name.slice(f.name.lastIndexOf('.')).toLowerCase()
            if (!KINDS.includes(kind)) problem = t('records_file_wrong_kind').replace('{name}', shownFileName(f.name))
            else if (f.size > pickMaxBytes(f)) problem = t('records_file_too_large').replace('{name}', shownFileName(f.name)).replace('{max}', pickMaxText(f, locale))
            else if (ok.length >= room) problem = t('records_too_many_files')
            else ok.push(f)
        }
        setPicked(p => [...p, ...ok])
        setErrors(e => ({ ...e, files: problem }))
        return ok
    }

    const upload = async (file: File): Promise<RecordFile> => {
        const form = new FormData()
        const sent = await fileToSend(file, t, locale)
        form.append('file', sent)
        form.append('folder', RECORD_FILES_FOLDER)
        const res = await fetch('/api/upload', { method: 'POST', body: form })
        const body = await res.json().catch(() => null)
        if (!res.ok || !body?.data?.url) throw new Error(body?.error || t('records_upload_failed').replace('{name}', shownFileName(file.name)))
        return { url: body.data.url, name: sent.name, size: sent.size, type: sent.type || 'application/octet-stream', uploadedAt: new Date().toISOString() }
    }

    /** Checked, and its files uploaded; null when something is missing, which is marked. Throws when an upload fails. */
    const collect = async (): Promise<RenewalDocument | null> => {
        const found = {
            date: expiryDate ? undefined : t('records_renewal_date_required'),
            files: isText || uploaded.length + picked.length ? undefined : t('records_renewal_file_required'),
            content: isText && !content.trim() ? t('records_text_required') : undefined,
        }
        setErrors(found)
        if (found.date || found.files || found.content) return null
        if (isText) return { expiryDate, files: [], content: content.trim() }
        // Each upload is kept at once, so a failed save isn't uploaded again.
        let files = uploaded
        for (const file of picked) {
            const done = await upload(file)
            unsaved.current.push(done.url)
            files = [...files, done]
            setUploaded(files)
            setPicked(p => p.filter(f => f !== file))
        }
        return { expiryDate, files }
    }

    /** Once saved, its files are the record's and stay; any taken off again before it go. */
    const saved = (kept: RecordFile[]) => {
        const keep = new Set(kept.map(f => f.url))
        discard(unsaved.current.splice(0).filter(url => !keep.has(url)))
    }

    /** A save, from its uploads to the server's answer: closed meanwhile, what it uploaded and didn't save goes once it ends. */
    const run = async (save: () => Promise<void>) => {
        inFlight.current = true
        try {
            await save()
        } finally {
            inFlight.current = false
            if (closed.current) discard(unsaved.current.splice(0))
        }
    }

    const fields = <>
        <DatePickerSingle label={t('records_new_expiry_date')} value={expiryDate} onChange={setExpiryDate} disabled={busy} error={errors.date} />
        {isText ? (
            <Field label={t('records_text')} error={errors.content}>{p => (
                <TextArea {...p} value={content} onChange={e => setContent(e.target.value)} maxLength={RECORD_TEXT_MAX} rows={4} disabled={busy} />
            )}</Field>
        ) : <div className="ui-field">
            <span className="ui-label">{t('records_new_file')}</span>
            {(uploaded.length > 0 || picked.length > 0) && (
                <FileChips label={t('records_new_file')}>
                    {/* No link yet: a file opens once the record that carries it is saved. */}
                    {uploaded.map(f => <FileChip key={f.url} name={f.name} size={f.size} onRemove={busy ? undefined : () => setUploaded(k => k.filter(x => x.url !== f.url))} />)}
                    {picked.map((f, i) => <FileChip key={`${f.name}-${i}`} name={f.name} size={f.size} onRemove={busy ? undefined : () => setPicked(p => p.filter((_, j) => j !== i))} />)}
                </FileChips>
            )}
            <FilePicker label={t('records_attach_file')} hint={t('records_renewal_file_hint')} accept={RECORD_FILE_ACCEPT} onFiles={addFiles} disabled={busy || uploaded.length + picked.length >= RECORD_FILES_MAX} />
            {errors.files && <span className="ui-error" role="alert">{errors.files}</span>}
        </div>}
    </>

    return { fields, collect, saved, run }
}

/**
 * Completing a renewal whose document came after its task was finished
 * (§7.62): the record's new expiry date and file, for whoever adds and edits
 * records.
 */
export default function RenewalDialog({ record, onClose, onSaved }: { record: RecordItem | null; onClose: () => void; onSaved: () => void }) {
    if (!record) return null
    return <Complete key={record.id} record={record} onClose={onClose} onSaved={onSaved} />
}

function Complete({ record, onClose, onSaved }: { record: RecordItem; onClose: () => void; onSaved: () => void }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const formId = useId()
    const [saving, setSaving] = useState(false)
    const doc = useRenewalDocument(saving, { kind: record.section.kind, content: record.content })
    const client = locale === 'ar' && record.client.nameAr ? record.client.nameAr : record.client.name

    const save = async (e: React.FormEvent) => {
        e.preventDefault()
        if (saving) return
        setSaving(true)
        try {
            await doc.run(async () => {
                const sent = await doc.collect()
                if (!sent) return
                const res = await fetch('/api/records/renewal', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id: record.id, ...sent }),
                })
                const body = await res.json().catch(() => null)
                if (!res.ok) {
                    showToast(body?.error || t('error_generic'), 'error')
                    if (res.status === 409 || res.status === 404) onSaved()
                    return
                }
                doc.saved(sent.files)
                showToast(t('records_renewal_completed'), 'success')
                onSaved()
                onClose()
            })
        } catch (error) {
            showToast(error instanceof Error && error.message ? error.message : t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Dialog
            open
            onClose={() => { if (!saving) onClose() }}
            title={t('records_complete_renewal')}
            actions={<>
                <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
                <Button type="submit" form={formId} variant="primary" busy={saving}>{t('save')}</Button>
            </>}
        >
            <form id={formId} onSubmit={save} className="ui-dialog-body" noValidate>
                {/* Which record, as the mockup names it under the title. */}
                <p className="ui-hint"><bdi>{record.content}</bdi>{locale === 'ar' ? '، ' : ', '}<bdi>{client}</bdi></p>
                {doc.fields}
            </form>
        </Dialog>
    )
}

/** How a renewal task's hand-in settles its record (§7.62). */
export type RenewalChoiceSent = { issued: false } | ({ issued: true } & RenewalDocument)

/**
 * Finishing a renewal task, for its one assignee who adds and edits records
 * (§7.62): the new document goes on the record now, or the record waits for
 * it. Someone who can't renew the record hands the task in as any other, and
 * the record waits for its document.
 */
export function FinishRenewalDialog({ open, record, onClose, onFinish }: {
    open: boolean
    /** The record it renews. */
    record: RenewedRecord
    onClose: () => void
    /** The hand-in with the choice; true once it's done. */
    onFinish: (renewal: RenewalChoiceSent) => Promise<boolean>
}) {
    if (!open) return null
    return <Finish record={record} onClose={onClose} onFinish={onFinish} />
}

function Finish({ record, onClose, onFinish }: { record: RenewedRecord; onClose: () => void; onFinish: (renewal: RenewalChoiceSent) => Promise<boolean> }) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const formId = useId()
    const [issued, setIssued] = useState<'yes' | 'no'>('yes')
    const [saving, setSaving] = useState(false)
    const doc = useRenewalDocument(saving, record)
    const isText = record.kind === 'TEXT'

    const finish = async (e: React.FormEvent) => {
        e.preventDefault()
        if (saving) return
        setSaving(true)
        try {
            await doc.run(async () => {
                let renewal: RenewalChoiceSent = { issued: false }
                if (issued === 'yes') {
                    const sent = await doc.collect()
                    if (!sent) return
                    renewal = { issued: true, ...sent }
                }
                if (await onFinish(renewal)) {
                    // Handed in without the document, what it uploaded goes.
                    doc.saved(renewal.issued ? renewal.files : [])
                    onClose()
                }
            })
        } catch (error) {
            showToast(error instanceof Error && error.message ? error.message : t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Dialog
            open
            onClose={() => { if (!saving) onClose() }}
            title={t('renewal_finish_title')}
            actions={<>
                <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
                <Button type="submit" form={formId} variant="primary" busy={saving}>{t(issued === 'yes' ? 'renewal_save_and_finish' : 'renewal_finish_task')}</Button>
            </>}
        >
            <form id={formId} onSubmit={finish} className="ui-dialog-body" noValidate>
                <Choice legend={t(isText ? 'renewal_text_state' : 'renewal_document_state')} name={`${formId}-issued`} value={issued} onChange={setIssued}
                    options={[{ value: 'yes', label: t(isText ? 'renewal_text_done' : 'renewal_issued'), disabled: saving }, { value: 'no', label: t(isText ? 'renewal_text_not_done' : 'renewal_not_issued'), disabled: saving }]} />
                {issued === 'yes' ? doc.fields : <p className="ui-hint">{t('renewal_not_issued_hint')}</p>}
            </form>
        </Dialog>
    )
}

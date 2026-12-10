'use client'

import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import DatePickerSingle from '@/components/DatePickerSingle'
import { Button, Choice, Dialog, DialogActions, Field, Select, TextInput } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { countOf } from '@/lib/plural'
import { ABSENCE_MULTIPLIERS, DAY_OFF_MONTHS, MISSION_PAYS, PERMISSION_TYPES, PERMISSION_WHEN, type MissionAllowance, type PolicyBody } from '@/lib/attendance/policy'
import { rebaseOnDate, startFromStale, type Based } from '@/lib/attendance/rebase'
import { firstOfNextMonth } from '@/components/attendance-calendar/hours-form'
import { focusFirstWrong } from '@/components/attendance-calendar/focus'
import { MISSION_AMOUNT_MAX, MISSION_AMOUNT_MIN, bodyFromForm, dayCost, formFromBody, type FieldError, type FormErrors, type PolicyForm } from './policy-form'
import RuleFields from './RuleFields'
import FaceFields from './FaceFields'
import Simulation from './Simulation'

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6]
const RATES = { workday: 'attendance_rate_workday', restDay: 'attendance_rate_restDay', holiday: 'attendance_rate_holiday' } as const
const KINDS = { LATE_ARRIVAL: 'attendance_permission_type_LATE_ARRIVAL', EARLY_LEAVE: 'attendance_permission_type_EARLY_LEAVE', MIDDAY: 'attendance_permission_type_MIDDAY' } as const

/**
 * The attendance policy's rules, changed (ATTENDANCE_PLAN.md §6). For a
 * company it asks "from when?" (§6.1) and can preview the draft on last month
 * (§6.7); for a template (§6.8) it has neither, a template being a starting
 * point, and shows the template's own fields above the rules.
 *
 * On the building blocks (UI_PLAN.md §5 step 5, company settings part 3b):
 * the building blocks' dialog and fields, each number checked under its field
 * before anything is sent, and the focus on the first that's wrong.
 */
export default function PolicyDialog({ title, start, startOn, replacesOn, defaultFrom, today, companyId, weekdayName, header, checkHeader, onClose, onSave }: {
    title: string
    start: PolicyBody
    /** The policy in force on a date, which the draft follows when its date moves; none from a template. */
    startOn?: (date: string) => PolicyBody | null
    /** What saving from a date replaces, said under the date; none from a template. */
    replacesOn?: (date: string) => string | null
    /** "From when?": left out for a template, which has no date. */
    defaultFrom?: string
    today?: string
    /** The company whose days a draft is replayed over; none for a template. */
    companyId?: string
    weekdayName: (d: number) => string
    /** A template's own fields. */
    header?: ReactNode
    /** Whether the template's own fields are right; they say what's wrong under them. */
    checkHeader?: () => boolean
    onClose: () => void
    onSave: (effectiveFrom: string, policy: PolicyBody) => Promise<void>
}) {
    const { t, locale } = useLanguage()
    const intl = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const formRef = useRef<HTMLFormElement>(null)
    const allowanceHintId = useId()
    const [form, setForm] = useState<PolicyForm>(() => formFromBody(start))
    const [from, setFrom] = useState(defaultFrom ?? '')
    const [errors, setErrors] = useState<FormErrors>({})
    const [saving, setSaving] = useState(false)

    // What the draft started from, and the policy in force on a date it was moved to after editing (review on #64).
    const [base, setBase] = useState<PolicyForm>(() => formFromBody(start))
    const [stale, setStale] = useState<PolicyForm | null>(null)
    const rebased = (next: Based<PolicyForm>) => { setBase(next.base); setForm(next.current); setStale(next.stale) }

    /** Clears the errors a change answers: a field's, and those of the fields within it. */
    const clear = (paths: string[]) => setErrors(e => {
        const left = Object.fromEntries(Object.entries(e).filter(([key]) => !paths.some(p => key === p || key.startsWith(`${p}.`))))
        return Object.keys(left).length === Object.keys(e).length ? e : left
    })
    const edit = (change: (f: PolicyForm) => PolicyForm, ...paths: string[]) => { setForm(f => change(f)); clear(paths) }

    const changeFrom = (date: string) => {
        setFrom(date)
        clear(['from'])
        const based = { base, current: form, stale }
        if (!startOn || !date) return
        const inForce = startOn(date)
        rebased(rebaseOnDate(based, inForce ? formFromBody(inForce) : null))
    }

    const number = (n: number) => n.toLocaleString(intl, { maximumFractionDigits: 2 })
    const message = (e?: FieldError) => e && t(e.key).replace('{min}', number(e.min ?? 0)).replace('{max}', number(e.max ?? 0))
    const errorOf = (path: string) => message(errors[path])
    const fraction = (f: number) => dayCost(t, locale, f, number)

    /**
     * The policy, or null having said under each field what's wrong and moved
     * the focus to the first. The preview needs no date; saving does.
     */
    const check = (needsDate: boolean): PolicyBody | null => {
        const found: FormErrors = {}
        if (needsDate && defaultFrom !== undefined && !from) found.from = { key: 'attendance_date_required' }
        const result = bodyFromForm(form, start)
        if (!result.ok) Object.assign(found, result.errors)
        const headerRight = checkHeader ? checkHeader() : true
        setErrors(found)
        if (!result.ok || !headerRight || Object.keys(found).length > 0) {
            focusFirstWrong(formRef.current)
            return null
        }
        return result.body
    }

    const submit = async (e: FormEvent) => {
        e.preventDefault()
        const body = check(true)
        if (!body) return
        setSaving(true)
        try {
            await onSave(from, body)
        } finally {
            setSaving(false)
        }
    }

    const o = form.overtime
    const ph = form.permissionHours
    // The mission allowance (§6.10, PR 286): what one day is worth is asked once either kind pays.
    const m = form.missions
    const missionPays = m.days > 0 || m.hours > 0
    const paysOptions = MISSION_PAYS.map(pays => ({ value: String(pays), label: pays === 0 ? t('attendance_mission_pays_none') : pays > 1 ? countOf(t, locale, pays, 'days') : fraction(pays) }))
    const setMissions = (change: Partial<PolicyForm['missions']>, ...paths: string[]) => edit(f => ({ ...f, missions: { ...f.missions, ...change } }), ...paths)
    const absences = [...new Set([...ABSENCE_MULTIPLIERS, form.absence.multiplier])].sort((a, b) => a - b)

    return (
        // Not closed while it saves: closing then would hide the answer.
        <Dialog open onClose={() => { if (!saving) onClose() }} title={title}>
            <form ref={formRef} className="ui-form" noValidate onSubmit={submit}>
                {header}

                {defaultFrom !== undefined && (
                    <div className="ui-field">
                        <DatePickerSingle label={t('attendance_from_when')} value={from} error={message(errors.from)} hint={t('attendance_policy_from_hint')} onChange={changeFrom} />
                        {today && (
                            <div className="ui-form-actions">
                                <Button size="sm" variant="quiet" onClick={() => changeFrom(today)}>{t('attendance_from_today')}</Button>
                                <Button size="sm" variant="quiet" onClick={() => changeFrom(firstOfNextMonth(today))}>{t('attendance_from_next_month')}</Button>
                            </div>
                        )}
                        {replacesOn && from && replacesOn(from) && (
                            <p className="ui-hint" role="status">{replacesOn(from)}</p>
                        )}
                        {stale && (
                            <p className="ui-hint" role="status">
                                {t('attendance_base_changed')}{' '}
                                <Button size="sm" variant="quiet" onClick={() => rebased(startFromStale({ base, current: form, stale }))}>{t('attendance_base_use')}</Button>
                            </p>
                        )}
                    </div>
                )}

                <fieldset className="ui-field ui-fieldset">
                    <legend className="ui-label">{t('attendance_work_week')}</legend>
                    <div className="ui-weekdays">
                        {WEEKDAYS.map(d => (
                            <label key={d} className="ui-choice">
                                <input type="checkbox" className="ui-check" checked={form.workWeek.includes(d)}
                                    onChange={e => edit(f => ({ ...f, workWeek: e.target.checked ? [...f.workWeek, d].sort() : f.workWeek.filter(x => x !== d) }), 'workWeek')} />
                                {weekdayName(d)}
                            </label>
                        ))}
                    </div>
                    {errors.workWeek && <span className="ui-error">{message(errors.workWeek)}</span>}
                </fieldset>

                {/* A day is read first and last; scans close together count as one (§6.9, PR 273). */}
                <Field label={t('attendance_scan_window')} hint={t('attendance_scan_window_hint')} error={errorOf('scanWindowMinutes')}>{p => (
                    <TextInput {...p} type="number" inputMode="numeric" autoComplete="off" min={1} max={60} name="scanWindowMinutes" value={form.scanWindowMinutes}
                        onChange={e => edit(f => ({ ...f, scanWindowMinutes: e.target.value }), 'scanWindowMinutes')} />
                )}</Field>

                {/* Early leave longer than this waits to be confirmed (§6.9, PR 274). */}
                <Field label={t('attendance_departure_threshold')} hint={t('attendance_departure_threshold_hint')} error={errorOf('departureThresholdMinutes')}>{p => (
                    <TextInput {...p} type="number" inputMode="numeric" autoComplete="off" min={1} max={720} name="departureThresholdMinutes" value={form.departureThresholdMinutes}
                        onChange={e => edit(f => ({ ...f, departureThresholdMinutes: e.target.value }), 'departureThresholdMinutes')} />
                )}</Field>

                {(['lateness', 'earlyLeave'] as const).map(name => (
                    <RuleFields key={name} name={name} rule={form[name]} errorOf={errorOf} fraction={fraction} number={number}
                        onChange={(rule, paths) => edit(f => ({ ...f, [name]: rule }), ...paths)} />
                ))}

                <fieldset className="ui-fieldset">
                    <legend className="ui-subsection-title">{t('attendance_overtime')}</legend>
                    <div className="ui-field-group">
                        <label className="ui-choice">
                            <input type="checkbox" className="ui-check" checked={o.enabled} onChange={e => edit(f => ({ ...f, overtime: { ...f.overtime, enabled: e.target.checked } }), 'overtime')} />
                            {t('attendance_overtime_on')}
                        </label>
                        {o.enabled && (
                            <>
                                <div className="ui-field-row">
                                    <Field label={t('attendance_overtime_minimum')} error={errorOf('overtime.minimumMinutes')}>{p => (
                                        <TextInput {...p} type="number" inputMode="numeric" autoComplete="off" min={0} max={24 * 60} name="overtime.minimumMinutes" value={o.minimumMinutes}
                                            onChange={e => edit(f => ({ ...f, overtime: { ...f.overtime, minimumMinutes: e.target.value } }), 'overtime.minimumMinutes')} />
                                    )}</Field>
                                    {(['workday', 'restDay', 'holiday'] as const).map(kind => (
                                        <Field key={kind} label={t(RATES[kind])} error={errorOf(`overtime.multipliers.${kind}`)}>{p => (
                                            <TextInput {...p} type="number" inputMode="decimal" autoComplete="off" min={1} max={5} step={0.05} name={`overtime.multipliers.${kind}`} value={o.multipliers[kind]}
                                                onChange={e => edit(f => ({ ...f, overtime: { ...f.overtime, multipliers: { ...f.overtime.multipliers, [kind]: e.target.value } } }), `overtime.multipliers.${kind}`)} />
                                        )}</Field>
                                    ))}
                                </div>
                                <label className="ui-choice">
                                    <input type="checkbox" className="ui-check" checked={o.requiresApproval}
                                        onChange={e => edit(f => ({ ...f, overtime: { ...f.overtime, requiresApproval: e.target.checked } }))} />
                                    {t('attendance_overtime_approval')}
                                </label>
                            </>
                        )}
                    </div>
                </fieldset>

                <Field label={t('attendance_absence_label')}>{p => (
                    <Select {...p} value={String(form.absence.multiplier)}
                        options={absences.map(m => ({ value: String(m), label: m === 0 ? t('attendance_absence_none') : countOf(t, locale, m, 'days') }))}
                        onChange={e => edit(f => ({ ...f, absence: { multiplier: Number(e.target.value) } }))} />
                )}</Field>

                {/* How far ahead a day off may be asked for (LATER_CHANGES_PLAN.md §7.4, 4a). */}
                <Field label={t('attendance_day_off_ahead')} hint={t('attendance_day_off_ahead_hint')}>{p => (
                    <Select {...p} value={String(form.dayOffMonthsAhead)}
                        options={DAY_OFF_MONTHS.map(m => ({ value: String(m), label: t('attendance_day_off_ahead_option').replace('{months}', countOf(t, locale, m, 'months')) }))}
                        onChange={e => edit(f => ({ ...f, dayOffMonthsAhead: Number(e.target.value) }))} />
                )}</Field>

                <fieldset className="ui-fieldset">
                    <legend className="ui-subsection-title">{t('attendance_permission_hours')}</legend>
                    <div className="ui-field-group">
                        <label className="ui-choice">
                            <input type="checkbox" className="ui-check" checked={ph.enabled}
                                onChange={e => edit(f => ({ ...f, permissionHours: { ...f.permissionHours, enabled: e.target.checked } }), 'permissionHours')} />
                            {t('attendance_permission_on')}
                        </label>
                        {ph.enabled && (
                            <>
                                <div className="ui-field-row">
                                    <Field label={t('attendance_permission_allowance')} error={errorOf('permissionHours.allowanceHours')}>{p => (
                                        <TextInput {...p} type="number" inputMode="decimal" autoComplete="off" min={0} max={60} step={0.5} name="permissionHours.allowanceHours" value={ph.allowanceHours}
                                            // The longest permission is checked against the month's hours.
                                            onChange={e => edit(f => ({ ...f, permissionHours: { ...f.permissionHours, allowanceHours: e.target.value } }), 'permissionHours.allowanceHours', 'permissionHours.maxPerRequestMinutes')} />
                                    )}</Field>
                                    <Field label={t('attendance_permission_min')} error={errorOf('permissionHours.minPerRequestMinutes')}>{p => (
                                        <TextInput {...p} type="number" inputMode="numeric" autoComplete="off" min={1} max={24 * 60} name="permissionHours.minPerRequestMinutes" value={ph.minPerRequestMinutes}
                                            onChange={e => edit(f => ({ ...f, permissionHours: { ...f.permissionHours, minPerRequestMinutes: e.target.value } }), 'permissionHours.minPerRequestMinutes', 'permissionHours.maxPerRequestMinutes')} />
                                    )}</Field>
                                    <Field label={t('attendance_permission_max')} error={errorOf('permissionHours.maxPerRequestMinutes')}>{p => (
                                        <TextInput {...p} type="number" inputMode="numeric" autoComplete="off" min={1} max={24 * 60} name="permissionHours.maxPerRequestMinutes" value={ph.maxPerRequestMinutes}
                                            onChange={e => edit(f => ({ ...f, permissionHours: { ...f.permissionHours, maxPerRequestMinutes: e.target.value } }), 'permissionHours.maxPerRequestMinutes')} />
                                    )}</Field>
                                    <Field label={t('attendance_permission_max_requests')} hint={t('attendance_no_cap_hint')} error={errorOf('permissionHours.maxRequestsPerMonth')}>{p => (
                                        <TextInput {...p} type="number" inputMode="numeric" autoComplete="off" min={1} max={31} name="permissionHours.maxRequestsPerMonth" value={ph.maxRequestsPerMonth}
                                            onChange={e => edit(f => ({ ...f, permissionHours: { ...f.permissionHours, maxRequestsPerMonth: e.target.value } }), 'permissionHours.maxRequestsPerMonth')} />
                                    )}</Field>
                                </div>
                                {/* When they may be asked for (LATER_CHANGES_PLAN.md §7.4, 4b): a choice between two; the hours after only around the day. */}
                                <Choice legend={t('attendance_permission_when')} name="permissionHours.when" value={ph.when}
                                    onChange={when => edit(f => ({ ...f, permissionHours: { ...f.permissionHours, when } }), 'permissionHours.afterTheFactHours')}
                                    options={PERMISSION_WHEN.map(w => ({ value: w, label: w === 'ANY_DAY'
                                        ? <span className="ui-choice-text">{t('attendance_permission_when_ANY_DAY')}<span className="ui-hint">{t('attendance_permission_when_any_hint')}</span></span>
                                        : t('attendance_permission_when_AROUND_THE_DAY') }))} />
                                {ph.when === 'AROUND_THE_DAY' && (
                                    <div className="ui-field-row">
                                        <Field label={t('attendance_permission_after')} hint={t('attendance_permission_after_hint')} error={errorOf('permissionHours.afterTheFactHours')}>{p => (
                                            <TextInput {...p} type="number" inputMode="numeric" autoComplete="off" min={0} max={24 * 7} name="permissionHours.afterTheFactHours" value={ph.afterTheFactHours}
                                                onChange={e => edit(f => ({ ...f, permissionHours: { ...f.permissionHours, afterTheFactHours: e.target.value } }), 'permissionHours.afterTheFactHours')} />
                                        )}</Field>
                                    </div>
                                )}
                                <Field label={t('attendance_permission_carry')}>{p => (
                                    <Select {...p} value={ph.carryOver}
                                        options={[{ value: 'LAPSE', label: t('attendance_carry_lapse') }, { value: 'CARRY_ONCE', label: t('attendance_carry_once') }]}
                                        onChange={e => edit(f => ({ ...f, permissionHours: { ...f.permissionHours, carryOver: e.target.value as PolicyForm['permissionHours']['carryOver'] } }))} />
                                )}</Field>
                                <fieldset className="ui-field ui-fieldset">
                                    <legend className="ui-label">{t('attendance_permission_types')}</legend>
                                    <div className="ui-weekdays">
                                        {PERMISSION_TYPES.map(type => (
                                            <label key={type} className="ui-choice">
                                                <input type="checkbox" className="ui-check" checked={ph.types.includes(type)}
                                                    onChange={e => edit(f => ({
                                                        ...f,
                                                        permissionHours: { ...f.permissionHours, types: e.target.checked ? [...f.permissionHours.types, type] : f.permissionHours.types.filter(x => x !== type) },
                                                    }), 'permissionHours.types')} />
                                                {t(KINDS[type])}
                                            </label>
                                        ))}
                                    </div>
                                    {errors['permissionHours.types'] && <span className="ui-error">{errorOf('permissionHours.types')}</span>}
                                </fieldset>
                            </>
                        )}
                    </div>
                </fieldset>

                {/*
                  * Missions (ATTENDANCE_PLAN.md §6.10): whether they can be asked for
                  * (decision 11, PR 283), and their allowance (decisions 6 and 12,
                  * PR 286). The allowance isn't inside the switch: a mission approved
                  * before asking was turned off still counts.
                  */}
                <fieldset className="ui-fieldset">
                    <legend className="ui-subsection-title">{t('attendance_missions')}</legend>
                    <div className="ui-field-group">
                        <label className="ui-choice">
                            <input type="checkbox" className="ui-check" checked={m.enabled}
                                onChange={e => setMissions({ enabled: e.target.checked })} />
                            {t('attendance_missions_on')}
                        </label>
                        <fieldset className="ui-field ui-fieldset" aria-describedby={allowanceHintId}>
                            <legend className="ui-label">{t('attendance_mission_allowance')}</legend>
                            <p className="ui-hint" id={allowanceHintId}>{t('attendance_mission_allowance_hint')}</p>
                            {/* One under the other: their labels are sentences, and a hint under one alone would put a row out of line. */}
                            <div className="ui-field-group">
                                <Field label={t('attendance_mission_days_pays')} hint={t('attendance_mission_days_pays_hint')}>{p => (
                                    <Select {...p} name="missions.days" value={String(m.days)} options={paysOptions}
                                        onChange={e => setMissions({ days: Number(e.target.value) as MissionAllowance['days'] }, 'missions.amount')} />
                                )}</Field>
                                <Field label={t('attendance_mission_hours_pays')}>{p => (
                                    <Select {...p} name="missions.hours" value={String(m.hours)} options={paysOptions}
                                        onChange={e => setMissions({ hours: Number(e.target.value) as MissionAllowance['hours'] }, 'missions.amount')} />
                                )}</Field>
                                {missionPays && (
                                    <Field label={t('attendance_mission_day_worth')}>{p => (
                                        <Select {...p} name="missions.dayWorth" value={m.dayWorth}
                                            options={[{ value: 'OWN_PAY', label: t('attendance_mission_worth_own') }, { value: 'AMOUNT', label: t('attendance_mission_worth_amount') }]}
                                            onChange={e => setMissions({ dayWorth: e.target.value as MissionAllowance['dayWorth'] }, 'missions.amount')} />
                                    )}</Field>
                                )}
                                {missionPays && m.dayWorth === 'AMOUNT' && (
                                    <Field label={t('attendance_mission_amount')} error={errorOf('missions.amount')}>{p => (
                                        <TextInput {...p} type="number" inputMode="decimal" autoComplete="off" min={MISSION_AMOUNT_MIN} max={MISSION_AMOUNT_MAX} step={0.01} name="missions.amount" value={m.amount}
                                            onChange={e => setMissions({ amount: e.target.value }, 'missions.amount')} />
                                    )}</Field>
                                )}
                            </div>
                        </fieldset>
                    </div>
                </fieldset>

                {companyId && (
                    <FaceFields companyId={companyId} available={form.faceVerificationAvailable} months={form.faceReverifyMonths} error={errorOf('faceReverifyMonths')}
                        onChange={change => edit(f => ({ ...f, ...change }), 'faceReverifyMonths')} />
                )}

                {companyId && <Simulation companyId={companyId} formKey={JSON.stringify(form)} draft={() => check(false)} />}

                <DialogActions>
                    <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
                    <Button type="submit" variant="primary" busy={saving}>{t('save')}</Button>
                </DialogActions>
            </form>
        </Dialog>
    )
}

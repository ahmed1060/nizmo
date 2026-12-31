'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { UsersIcon } from '@phosphor-icons/react/ssr'
import { Button, ButtonLink, Dialog, EmptyState, LineCard, Panel, Person, Row, Rows, StatusBadge, Tabs, type StatusTone } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { dayWithWeekday } from '@/lib/calendar-text'
import { personName } from '@/lib/names'
import type { TeamToday, TodayKind, TodayNames } from '@/lib/services/attendance-today.service'
import { fetcher } from '@/lib/swr-fetcher'
import type { TranslationKey } from '@/lib/translations'

const KINDS: { kind: TodayKind; tone: StatusTone; word: TranslationKey; nobody: TranslationKey }[] = [
    { kind: 'came', tone: 'good', word: 'home_attendance_came', nobody: 'home_attendance_came_none' },
    { kind: 'onLeave', tone: 'neutral', word: 'audit_value_LEAVE', nobody: 'home_attendance_leave_none' },
    { kind: 'onMission', tone: 'neutral', word: 'audit_value_MISSION', nobody: 'home_attendance_mission_none' },
    { kind: 'notYet', tone: 'waiting', word: 'home_attendance_not_yet', nobody: 'home_attendance_not_yet_none' },
]

/**
 * Attendance today on Home (LATER_CHANGES_PLAN.md §7.74; DESIGN.md §5.5): how
 * many have come, are away and haven't punched yet, each opening a dialog with
 * the names behind it, a tab for each number. The names are read as it opens,
 * by the server, as far as its reader sees others' attendance; with those who
 * came, when each did, and the way to their punches.
 */
export default function TodayAttendance({ team, punchesHref, companyId }: {
    team: TeamToday
    /** Today's punches, of the same people. */
    punchesHref: string
    /** The company the Super Admin looks at; nobody else says one. */
    companyId: string | null
}) {
    const { t, locale } = useLanguage()
    const [open, setOpen] = useState<TodayKind | null>(null)
    const company = companyId ? `companyId=${encodeURIComponent(companyId)}` : ''
    const { data, error, isValidating, mutate } = useSWR<{ data: TodayNames }>(open ? `/api/attendance/today?${company}` : null, fetcher)
    const names = data?.data
    const num = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    // The wall clock's time where it was made, as in one's own punch.
    const clock = (at: string) => new Date(`${at}Z`).toLocaleTimeString(locale === 'ar' ? 'ar-EG' : 'en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' })
    const count = (kind: TodayKind) => names ? names.people[kind].length : team[kind]
    // A mission only on a day with one.
    const kinds = KINDS.filter(k => k.kind !== 'onMission' || count(k.kind) > 0 || open === k.kind)
    const shown = KINDS.find(k => k.kind === open)
    const people = names && open ? names.people[open].map(p => ({ id: p.id, name: personName(p, locale), at: p.at })) : null
    // Those who came are in the order they did, as the server has them; anyone else's names are in the page's order.
    if (open !== 'came') people?.sort((a, b) => a.name.localeCompare(b.name, locale))
    // Someone who came opens their punches today; anyone else, their days.
    const theirs = (id: string) => {
        const query = open === 'came' ? new URLSearchParams(punchesHref.split('?')[1]) : new URLSearchParams({ tab: 'days', ...(companyId ? { companyId } : {}) })
        query.set(open === 'came' ? 'punchesOf' : 'daysOf', id)
        return `/dashboard/attendance?${query}`
    }

    return (
        <>
            <LineCard title={t('home_attendance_today')} items={KINDS.filter(k => k.kind !== 'onMission' || team.onMission > 0).map(({ kind, tone, word }) => ({
                key: kind,
                content: (
                    <button type="button" className="ui-line-card-link" aria-haspopup="dialog" onClick={() => setOpen(kind)}>
                        <StatusBadge tone={team[kind] > 0 ? tone : 'neutral'}>{t(word)} {num(team[kind])}</StatusBadge>
                    </button>
                ),
            }))} />
            <Dialog open={open !== null} onClose={() => setOpen(null)} closable className="ui-today-dialog"
                title={<>{t('home_attendance_today')}{names && <span className="ui-reports-period">{dayWithWeekday(names.date, locale)}</span>}</>}
                actions={open === 'came' && people?.length ? <ButtonLink href={punchesHref}>{t('home_attendance_punches')}</ButtonLink> : undefined}>
                <Tabs<TodayKind> label={t('home_attendance_today')} idPrefix="today-tab" value={open ?? 'came'} onChange={setOpen}
                    items={kinds.map(({ kind, word }) => ({ value: kind, controls: 'today-panel', label: <>{t(word)} <span className="ui-tab-count">{num(count(kind))}</span></> }))} />
                <div role="tabpanel" id="today-panel" className="ui-today-people" aria-labelledby={`today-tab-${open}`}>
                    {people && shown
                        ? people.length
                            ? <Rows label={t(shown.word)}>
                                {people.map(p => <Row key={p.id} href={theirs(p.id)} title={<Person names={[p.name]} />} end={p.at && <bdi>{clock(p.at)}</bdi>} />)}
                            </Rows>
                            : <Panel><EmptyState icon={UsersIcon} title={t(shown.nobody)} /></Panel>
                        : error
                            ? <p role="status">{t('home_attendance_failed')} <Button size="sm" busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button></p>
                            : <p role="status">{t('loading')}</p>}
                </div>
            </Dialog>
        </>
    )
}

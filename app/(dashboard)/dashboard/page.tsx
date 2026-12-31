import { getServerSession } from "next-auth"
import { redirect } from "next/navigation"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import {
    BuildingsIcon, CalendarBlankIcon, CheckSquareIcon, ClockIcon, PlusIcon, PushPinIcon, UserPlusIcon, UsersIcon,
} from "@phosphor-icons/react/ssr"
import {
    ButtonLink, Columns, DonutChart, DueDate, EmptyState, Icon, LineCard, Page, PageHeader, Panel, Row, Rows, Section, SectionLink, StatusBadge, type StatusTone,
    TotalTiles, taskStatusTone,
} from "@/components/ui"
import { countOf } from "@/lib/plural"
import { countsAsShown, TASKS_LEFT_UNRATED } from "@/lib/completed-work"
import { usedDayOffCredit } from "@/lib/day-off-credit"
import { carriedInto } from "@/lib/services/day-off-carry.service"
import { DUE_WEEK, DUE_WEEK_OR_LATE } from "@/lib/due-week"
import { WITH_ARCHIVE } from "@/lib/work-archive"
import { obligationsListHref, tasksListHref } from "@/lib/work-lists"
import { DayOffCreditDonut } from "@/components/DayOffCreditDonut"
import { cookies, headers } from "next/headers"
import type { TranslationKey } from "@/lib/translations"
import { resolveLocale } from "@/lib/locale"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"
import { getSuperAdminOverviewStats } from "@/lib/services/dashboard-stats.service"
import { modulesFrom } from "@/lib/modules"
import { SCOPED_COMPANY_COOKIE, scopedCompanyId } from "@/lib/company-scope"
import { CompanyService } from "@/lib/services/company.service"
import { scopesToTeam, assignedToTeamWhere, teamMemberWhere, and } from '@/lib/team-scope'
import { can } from '@/lib/permissions/can'
import { homeScope, seenAt } from '@/lib/permissions/home'
import { accountRefusal } from "@/lib/account-refusal"
import { sessionHasModule } from "@/lib/features/require"
import type { Module } from "@/lib/features/bundles"
import AccessDenied from "@/components/AccessDenied"
import TopPerformers from "@/components/appraisal/TopPerformers"
import TodayAttendance from "@/components/attendance/TodayAttendance"
import CompanyReports from "@/components/reports/CompanyReports"
import { isNamedPeriod, OPENING_PERIOD, withPeriod } from "@/lib/appraisal-period"
import { AppraisalService } from "@/lib/services/appraisal.service"
import { personName } from "@/lib/names"
import { RatingService } from "@/lib/services/rating.service"
import { RecordService } from "@/lib/services/record.service"
import { CompanyReportService } from "@/lib/services/company-report.service"
import { DECISION_LABELS } from "@/lib/decisions"
import { decidesAnything, waitingForDecision } from "@/lib/services/decisions.service"
import { overdueFor, type OverdueList } from "@/lib/services/overdue.service"
import { myWeek } from "@/lib/services/my-week.service"
import type { TeamToday } from "@/lib/attendance-today"
import { attendanceToday, type OwnState, type OwnToday } from "@/lib/services/attendance-today.service"
import { filterTimeZone } from "@/lib/services/filter-zone"
import { calendarDateStr } from "@/lib/time"
import { RatingSegments } from "@/components/rating/RatingSegments"

export const dynamic = 'force-dynamic'

/** Every task status, in the order a task moves through them. */
const TASK_STATUSES = ['PENDING', 'IN_PROGRESS', 'PENDING_CONFIRMATION', 'APPROVED', 'AWAITING_RATING', 'COMPLETED', 'REJECTED'] as const

/** One's own attendance today, in a word. */
const OWN_STATES: Record<OwnState, [StatusTone, TranslationKey]> = {
    NONE: ['waiting', 'home_punch_none'],
    IN_REVIEW: ['waiting', 'home_punch_in_review'],
    ON_TIME: ['good', 'home_punch_on_time'],
    LATE: ['waiting', 'home_punch_late'],
    HERE: ['good', 'home_punch_here'],
    LEAVE: ['neutral', 'audit_value_LEAVE'],
    REST: ['neutral', 'audit_value_REST'],
    HOLIDAY: ['neutral', 'audit_value_HOLIDAY'],
    MISSION: ['good', 'audit_value_MISSION'],
}

export default async function DashboardPage(props: { searchParams: Promise<{ company?: string; period?: string }> }) {
    const session = await getServerSession(authOptions)
    const viewer = session?.user
    // A page can render after the session ends, even if the layout had a viewer.
    if (!viewer?.id) redirect(SESSION_ENDED_PATH)
    const { id: userId, role: userRole } = viewer

    // Refused as the APIs refuse it: suspended, archived, banned, lapsed or under
    // maintenance, before anything is read (found after PR 139).
    if (accountRefusal(viewer)) return <AccessDenied />
    const searchParams = await props.searchParams
    // What the company's package includes (DESIGN.md §5.5, Page layout): a
    // part of a module it leaves out isn't shown, and what that part would
    // count isn't read. The Super Admin's holds everything.
    const has = (module: Module) => sessionHasModule({ user: viewer }, module)
    const tasks = has('TASKS')
    const pay = has('PAYROLL')
    const leave = has('DAY_OFF')
    // Which sections their role's Home has, and how far each counts (§7.74):
    // the company picks both for each role, and no role's name decides.
    const shows = {
        punch: homeScope(viewer, 'dashboard.punch'),
        decisions: homeScope(viewer, 'dashboard.decisions'),
        overdue: homeScope(viewer, 'dashboard.overdue'),
        week: homeScope(viewer, 'dashboard.my_week'),
        records: homeScope(viewer, 'dashboard.records'),
        attendance: homeScope(viewer, 'dashboard.attendance'),
        top: homeScope(viewer, 'dashboard.top_performers'),
        status: homeScope(viewer, 'dashboard.task_status'),
        leave: homeScope(viewer, 'dashboard.leave'),
        ratings: homeScope(viewer, 'dashboard.ratings'),
        pay: homeScope(viewer, 'dashboard.pay'),
    }

    // Server-side localization
    // Awaited since Next 15: cookies(), headers() and draftMode() are async,
    // because a request's store is now resolved when it is asked for rather
    // than assumed to be already there.
    const cookieStore = await cookies()
    const locale = resolveLocale(cookieStore.get('NEXT_LOCALE')?.value, (await headers()).get('accept-language'))
    const dict = locale === 'ar' ? ar : en
    const t = (key: TranslationKey) => dict[key] || en[key]

    // This company's names and icons for its modules. Resolved exactly the way
    // the dashboard layout resolves the sidebar's — same cookie, same role
    // check, same loader — so a heading here and its sidebar entry cannot end
    // up describing different companies. Falls through to the session for
    // everyone who is not a Super Admin scoped to one company.
    const scopeId = scopedCompanyId(userRole, cookieStore.get(SCOPED_COMPANY_COOKIE)?.value)
    const scopedBranding = scopeId ? await CompanyService.getBranding(scopeId) : null
    const modules = modulesFrom(scopedBranding ?? viewer, t)

    // Numbers, dates and counts in the page's language (DESIGN.md §3.3, §7).
    const numLocale = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const num = (n: number) => n.toLocaleString(numLocale)
    const day = (d: Date | string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }) =>
        new Date(d).toLocaleDateString(numLocale, opts)
    const days = (n: number) => countOf(t, locale, n, 'days')
    const payAdjustments = (dayCount: number, fixed: number) => {
        if (!fixed) return days(dayCount)
        const amount = `${fixed.toLocaleString(numLocale, { minimumFractionDigits: 2 })} ${t('egp')}`
        return dayCount ? `${days(dayCount)} + ${amount}` : amount
    }
    const percent = (part: number, whole: number) =>
        new Intl.NumberFormat(numLocale, { style: 'percent' }).format(whole > 0 ? part / whole : 0)
    const statusWord = (status: string) => t(`status_${status.toLowerCase()}` as TranslationKey)
    const badge = (status: string) => <StatusBadge tone={taskStatusTone(status)}>{statusWord(status)}</StatusBadge>
    // Tasks by status as a donut: every status, in the order a task moves
    // through them, each with its word, count and share, linking to those tasks.
    // Its rows open the tasks it counted: everyone's, a team's, or their own (`mine`).
    const byStatus = (counts: { status: string; _count: number }[], label: string, { teamOnly = false, mine = false } = {}) => {
        const count = (status: string) => counts.find(c => c.status === status)?._count ?? 0
        const all = counts.reduce((acc, c) => acc + c._count, 0)
        return (
            <DonutChart
                label={label}
                parts={TASK_STATUSES.map(status => ({
                    key: status,
                    label: statusWord(status),
                    value: count(status),
                    count: num(count(status)),
                    share: percent(count(status), all),
                    tone: taskStatusTone(status),
                    href: tasksListHref({ status, teamOnly, mine: mine ? viewer : null }),
                }))}
                total={num(all)}
                totalLabel={t('total_label')}
                emptyLabel={t('no_data_available')}
                compact
            />
        )
    }

    // Someone's ratings this month, by their company's day (LATER_CHANGES_PLAN.md
    // §7.6): the month's name, the points they add up to and from how many,
    // and the last few, each its title, its ten segments and its points.
    // Nothing for someone not rated this month.
    const ratingsMonth = async (timeZone: string) => {
        const month = await RatingService.monthFor(userId, timeZone)
        if (month.count === 0) return null
        const monthName = new Date(Date.UTC(month.year, month.month - 1, 1)).toLocaleDateString(numLocale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
        // All of it is their own performance, on their page, where the company has it on.
        const settings = viewer.companyId ? await AppraisalService.settings(viewer.companyId) : null
        return (
            <Section title={t('rating_month_title')} action={settings?.employeeAppraisal ? <SectionLink href={`/dashboard/employees/${userId}?mode=view`}>{t('view_all')}</SectionLink> : undefined}>
                <Rows label={t('rating_month_title')}>
                    <Row title={monthName} end={<span>{t('rating_month_summary').replace('{points}', countOf(t, locale, month.points, 'points')).replace('{count}', num(month.count))}</span>} />
                    {month.recent.map((r, i) => (
                        <Row
                            key={`${r.taskId ?? r.obligationId}-${i}`}
                            href={r.taskId ? `/dashboard/tasks/${r.taskId}` : `/dashboard/obligations/${r.obligationId}`}
                            title={r.title}
                            end={<>
                                <RatingSegments points={r.points} small />
                                <span className="ui-badge ui-badge-good">{t('rating_points_gained').replace('{points}', countOf(t, locale, r.points, 'points'))}</span>
                            </>}
                        />
                    ))}
                </Rows>
            </Section>
        )
    }

    let companyId: string | undefined = undefined
    if (searchParams.company) {
        const comp = await prisma.company.findUnique({ where: { name: searchParams.company } })
        if (comp) companyId = comp.id
    }

    // The company it's about: one's own, or the one the Super Admin picked in
    // the top bar, whose Home it then is (§7.74). With none picked, theirs is the system's.
    const superAdmin = userRole === 'SUPER_ADMIN'
    const recordCompanyId = superAdmin ? companyId ?? scopeId : viewer.companyId
    const expiryCounts = shows.records && (recordCompanyId || !superAdmin) && has('RECORDS') && can(viewer, 'records.view', { companyId: recordCompanyId })
        ? await RecordService.expiryAlertCounts({ user: viewer }, recordCompanyId)
        : null
    const expiryLink = (state: 'soon' | 'expired') => {
        const params = new URLSearchParams({ expiry: state })
        if (superAdmin && recordCompanyId) params.set('companyId', recordCompanyId)
        return `/dashboard/records?${params}`
    }
    // One line, both numbers (the owner, 24 December): each opens its list.
    const recordExpiryCard = expiryCounts && (expiryCounts.soon > 0 || expiryCounts.expired > 0) ? (
        <LineCard title={t('home_client_records')} items={[
            { key: 'expired', content: <StatusBadge tone={expiryCounts.expired > 0 ? 'problem' : 'neutral'}>{t('records_expiry_expired')} {num(expiryCounts.expired)}</StatusBadge>, href: expiryLink('expired') },
            { key: 'soon', content: <StatusBadge tone={expiryCounts.soon > 0 ? 'waiting' : 'neutral'}>{t('records_expiry_soon')} {num(expiryCounts.soon)}</StatusBadge>, href: expiryLink('soon') },
        ]} />
    ) : null

    // What waits for this person's own decision (LATER_CHANGES_PLAN.md §7.74),
    // on the overview and on their own dashboard: someone may decide without
    // seeing others' tasks (review on PR 457). A queue with none waiting isn't
    // shown; with none in any, one line says so. Nothing for whoever decides nothing.
    const needsDecision = async (id?: string | null) => {
        if (!shows.decisions) return null
        const queues = await waitingForDecision(viewer, id, shows.decisions)
        if (queues.length === 0) return null
        const waiting = queues.filter(q => q.count > 0)
        if (waiting.length === 0) return <LineCard title={t('home_needs_decision')} items={[{ key: 'none', content: t('home_needs_decision_none') }]} />
        return (
            <Section title={t('home_needs_decision')}>
                <TotalTiles compact items={waiting.map(q => ({ label: t(DECISION_LABELS[q.key]), value: num(q.count), href: q.href }))} />
            </Section>
        )
    }

    // What's overdue, how many and the longest overdue, tasks beside
    // obligations (§7.74), or one's own alone. A kind with none isn't shown; with neither, one line says so.
    const overdueWorkOf = async (id: string | null | undefined, zone: Promise<string> | null) => {
        if (!shows.overdue) return null
        // One's own opens the lists as far as the person sees them, so it's asked as themselves.
        const mine = shows.overdue === 'OWN'
        const [{ tasks: lateTasks, obligations: lateObligations }, timeZone] = await Promise.all([overdueFor(mine ? viewer : seenAt(viewer, shows.overdue), id, 3, new Date(), mine), zone])
        if (!lateTasks && !lateObligations) return null
        const kinds: { key: string; title: string; path: string; list: OverdueList }[] = []
        if (lateTasks?.count) kinds.push({ key: 'tasks', title: t('overdue_tasks'), path: '/dashboard/tasks', list: lateTasks })
        if (lateObligations?.count) kinds.push({ key: 'obligations', title: t('home_overdue_obligations'), path: '/dashboard/obligations', list: lateObligations })
        if (kinds.length === 0) return <LineCard title={t('home_overdue_work')} items={[{ key: 'none', content: t('home_overdue_none') }]} />
        return (
            <Columns>
                {kinds.map(({ key, title, path, list }) => (
                    <Section
                        key={key}
                        title={<>{title} <span className="ui-section-count">{num(list.count)}</span></>}
                        action={<SectionLink href={list.href}>{t('view_all')}</SectionLink>}
                    >
                        <Rows label={title}>
                            {list.oldest.map(item => (
                                <Row
                                    key={item.id}
                                    href={`${path}/${item.id}`}
                                    title={item.title}
                                    tone="overdue"
                                    end={<DueDate overdue>{day(item.due, { day: 'numeric', month: 'short', year: 'numeric', timeZone: timeZone ?? undefined })}</DueDate>}
                                />
                            ))}
                        </Rows>
                    </Section>
                ))}
            </Columns>
        )
    }

    // Over the period picked, one of the named ones (§7.72): a custom one is the Employees page's.
    const period = isNamedPeriod(searchParams.period) ? searchParams.period : OPENING_PERIOD
    const topPerformers = async (id: string | null | undefined) => {
        const rows = id && shows.top ? await AppraisalService.top(seenAt(viewer, shows.top), id, period, new Date(), { teamOnly: shows.top === 'TEAM' }) : null
        if (!rows) return null
        // As the approved mockup draws it (§7.38): each one's place, a way to everyone's scores, and what ranks them.
        // That way is only for whoever sees others' performance there: anyone else's list has none.
        return <TopPerformers period={period} allEmployees={can(viewer, 'employees.view') && can(viewer, 'employees.view_appraisal')}>
            {rows.length > 0 ? <Rows label={t('appraisal_top')}>
                {rows.map((row, i) => <Row key={row.id}
                    href={row.link ? withPeriod(`/dashboard/employees/${row.id}?mode=view`, period) : undefined}
                    title={<span className="ui-appraisal-ranked">
                        <span className="ui-appraisal-rank" aria-label={t('appraisal_rank').replace('{rank}', num(i + 1))}>{num(i + 1)}</span>
                        {personName(row.name, locale)}
                    </span>}
                    detail={t('appraisal_points_count').replace('{points}', countOf(t, locale, row.points, 'points')).replace('{count}', num(row.count))}
                    end={<strong>{percent(row.points, row.count * 10)}</strong>} />)}
            </Rows> : <Panel><EmptyState icon={UsersIcon} title={t('appraisal_top_empty')} /></Panel>}
            <p className="ui-hint">{t('appraisal_top_note')}</p>
        </TopPerformers>
    }

    // What's one's own to do in the next seven days, tasks and obligations
    // together (§7.74). Where the overdue list above is others' too, or isn't
    // there, their own overdue come first, and with nothing of their own it
    // isn't there. Anyone else is told there's none.
    const weekOf = async (late: boolean, timeZone: string) => {
        const week = await myWeek({ ...viewer, id: userId }, { late, timeZone })
        if (!week) return null
        const title = t('home_my_week')
        if (week.items.length === 0) return late ? null : <LineCard title={title} items={[{ key: 'none', content: t('home_my_week_none') }]} />
        const dayThere = (d: Date, opts: Intl.DateTimeFormatOptions) => day(d, { ...opts, timeZone })
        const today = calendarDateStr(new Date(), timeZone)
        // Two lists hold them, so with both there, each has its link, opening
        // what's here of it: with their overdue, where those come first.
        const status = week.items.some(item => item.late) ? DUE_WEEK_OR_LATE : DUE_WEEK
        const lists = [
            ...(tasks ? [{ key: 'tasks', label: modules.label('tasks'), href: tasksListHref({ status, teamOnly: false, mine: viewer }) }] : []),
            ...(has('OBLIGATIONS') ? [{ key: 'obligations', label: modules.label('obligations'), href: obligationsListHref(viewer, status, { mine: true }) }] : []),
        ]
        return (
            <Section title={title} action={<span className="ui-section-actions">
                {lists.map(l => <SectionLink key={l.key} href={l.href}>{lists.length === 1 ? t('view_all') : l.label}</SectionLink>)}
            </span>}>
                <Rows label={title}>
                    {week.items.map(item => (
                        <Row
                            key={`${item.kind}-${item.id}`}
                            href={item.kind === 'task' ? `/dashboard/tasks/${item.id}` : `/dashboard/obligations/${item.id}`}
                            title={<><Icon icon={item.kind === 'task' ? CheckSquareIcon : PushPinIcon} size={16} label={modules.label(item.kind === 'task' ? 'tasks' : 'obligations')} /> {item.title}</>}
                            tone={item.late ? 'overdue' : undefined}
                            end={<>
                                {badge(item.status)}
                                {item.late
                                    ? <DueDate overdue>{dayThere(item.due, { day: 'numeric', month: 'short', year: 'numeric' })}</DueDate>
                                    : <DueDate>{calendarDateStr(item.due, timeZone) === today ? t('today') : dayThere(item.due, { weekday: 'short', day: 'numeric', month: 'short' })}</DueDate>}
                            </>}
                        />
                    ))}
                </Rows>
                {week.moreLate > 0 && <p className="ui-hint">{t('home_my_week_more_late').replace('{count}', num(week.moreLate))}</p>}
            </Section>
        )
    }

    // Attendance's Punches on a day, or its Days in that day's month.
    const attendanceOn = (date: string, tab: 'punches' | 'days' = 'punches') => {
        const [year, month, dayOfMonth] = date.split('-').map(Number)
        return new URLSearchParams({ tab, year: String(year), month: String(month), ...(tab === 'punches' ? { day: String(dayOfMonth) } : {}) })
    }

    // One's own punch today (the owner, 24 December): when they came, when
    // they left once they have, and how the day reads. All of it opens the
    // punches it's read from, theirs picked out for whoever's list has other
    // people's too: Days has no today until it's over. A night shift's are the
    // evening before's; once they've left in the morning, no one day's punches
    // has both, and Days has the shift, whole.
    const punchCard = (own: OwnToday, timeZone: string) => {
        // The wall clock's time where it was made, whatever the server's zone.
        const clock = (at: string) => new Date(`${at}Z`).toLocaleTimeString(numLocale, { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' })
        const [tone, word] = OWN_STATES[own.state]
        const date = own.arrived?.slice(0, 10) ?? calendarDateStr(new Date(), timeZone)
        const overnight = !!own.arrived && !!own.left && own.left.slice(0, 10) !== date
        const theirs = attendanceOn(date, overnight ? 'days' : 'punches')
        if (can(viewer, 'attendance.view_team')) theirs.set(overnight ? 'daysOf' : 'punchesOf', userId)
        return <LineCard title={t('home_punch')} icon={ClockIcon} href={`/dashboard/attendance?${theirs}`} items={[
            ...(own.arrived || own.left ? [
                { key: 'arrived', content: <>{t('home_punch_arrived')}: <strong>{own.arrived ? clock(own.arrived) : '—'}</strong></> },
                { key: 'left', content: <>{t('home_punch_left')}: <strong>{own.left ? clock(own.left) : '—'}</strong></> },
            ] : []),
            { key: 'state', content: <StatusBadge tone={tone}>{t(word).replace('{minutes}', countOf(t, locale, own.lateMinutes, 'minutes'))}</StatusBadge> },
        ]} />
    }

    // How many have come today, of those someone sees (§7.74), each number
    // opening the names behind it.
    const attendanceLine = (team: TeamToday, timeZone: string) => {
        if (team.came + team.onLeave + team.onMission + team.notYet === 0) return <LineCard title={t('home_attendance_today')} items={[{ key: 'none', content: t('home_attendance_nobody') }]} />
        const punches = attendanceOn(calendarDateStr(new Date(), timeZone))
        if (superAdmin && recordCompanyId) punches.set('companyId', recordCompanyId)
        // A team's count, for whoever sees everyone's, opens the team's (review on PR 615).
        if (shows.attendance === 'TEAM' && !scopesToTeam(viewer, 'attendance.view_team')) punches.set('punchesOf', 'team')
        return <TodayAttendance team={team} punchesHref={`/dashboard/attendance?${punches}`} companyId={superAdmin ? recordCompanyId ?? null : null} />
    }

    // One's own history, on one of its tabs: what the credit came from, or the pay behind the month's.
    const ownHistory = (tab: 'day-off' | 'salary') => `/dashboard/employees/${userId}/history?tab=${tab}`

    // One's day off credit, with their latest request under it: the only other
    // way to see where it stands is opening the Requests page.
    const leaveOf = async () => {
        const [currentUser, latest, carried] = await Promise.all([
            // The credit left and the year's allowance, for "used".
            prisma.user.findUnique({ where: { id: userId }, select: { dayOffCredit: true, baseDayOffCredit: true } }),
            prisma.dayOffRequest.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } }),
            // Days carried in from last year are this year's too (LATER_CHANGES_PLAN.md §7.82).
            carriedInto(prisma, userId),
        ])
        const remainingCredit = currentUser?.dayOffCredit || 0
        const usedCredits = usedDayOffCredit(currentUser?.baseDayOffCredit, currentUser?.dayOffCredit, carried)
        const dayOffTone = (status: string) => status === 'APPROVED' ? 'good' : status === 'REJECTED' ? 'problem' : 'neutral'
        return (
            <Section title={t('credit_overview')} action={<SectionLink href={ownHistory('day-off')}>{t('view_all')}</SectionLink>}>
                <DayOffCreditDonut remaining={remainingCredit} used={usedCredits} t={t} locale={locale} href={ownHistory('day-off')} compact />
                {latest && <Rows label={t('my_day_off_request')}>
                    <Row
                        href={`/dashboard/requests?tab=mine&kind=dayOff&highlight=${latest.id}`}
                        title={t('home_latest_day_off').replace('{type}', t(`${latest.type.toLowerCase()}_day_off` as TranslationKey))}
                        detail={latest.endDate && day(latest.endDate) !== day(latest.date) ? `${day(latest.date)} – ${day(latest.endDate)}` : day(latest.date)}
                        detailIcon={CalendarBlankIcon}
                        end={<StatusBadge tone={dayOffTone(latest.status)}>{statusWord(latest.status)}</StatusBadge>}
                    />
                </Rows>}
            </Section>
        )
    }

    // The month's bonuses and deductions, on one line: everyone's, or one's own,
    // opening the month's payroll, for whoever sees it, or their own salary history.
    const payLine = (title: string, sums: { bonusDays?: unknown; fixedBonus?: unknown; deductions?: unknown; fixedDeduction?: unknown } | null | undefined, href?: string) => (
        <LineCard title={title} href={href} items={[
            { key: 'bonuses', content: <>{t('home_bonuses')}: <strong>{payAdjustments(Number(sums?.bonusDays || 0), Number(sums?.fixedBonus || 0))}</strong></> },
            { key: 'deductions', content: <>{t('payroll_deductions')}: <strong>{payAdjustments(Number(sums?.deductions || 0), Number(sums?.fixedDeduction || 0))}</strong></> },
        ]} />
    )
    const currentMonth = new Date().getMonth() + 1
    const currentYear = new Date().getFullYear()

    // The Super Admin's own Home, with no company picked: what needs them
    // first, then the counts, which change slowly (§7.74).
    if (superAdmin && !recordCompanyId) {
        // Recomputed here (not returned with the stats below) only for the
        // audit-log link's date boundary: a moment's difference from the
        // query's own doesn't matter for that. A Server Component renders once
        // per request, so there's no later render for the clock to disagree with.
        // eslint-disable-next-line react-hooks/purity -- server-rendered once per request
        const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)

        // Read fresh, in one batch transaction: its 30-second cache was
        // read again after the page was sent, which Vercel froze mid-way
        // (PR 268; lib/services/dashboard-stats.service.ts).
        const { totalCompanies, totalUsers, totalTasks, totalClients, taskStats, systemErrors24h, expiringSubscriptions, bannedCompanies } = await getSuperAdminOverviewStats()

        return (
            <Page>
                <PageHeader
                    title={t('system_overview')}
                    subtitle={t('dashboard_subtitle' as any)}
                    action={<>
                        <ButtonLink href="/dashboard/companies" variant="primary" icon={BuildingsIcon}>{t('manage_companies')}</ButtonLink>
                        <ButtonLink href="/dashboard/all-users" icon={UsersIcon}>{t('view_all_users')}</ButtonLink>
                    </>}
                    actionsPaired
                />

                <Section title={t('needs_attention')}>
                    <TotalTiles compact items={[
                        { label: t('system_errors_24h'), value: num(systemErrors24h), href: `/dashboard/audit-logs?action=SYSTEM_API_ERROR&startDate=${encodeURIComponent(oneDayAgo.toISOString())}` },
                        { label: t('expiring_subscriptions'), value: num(expiringSubscriptions), href: '/dashboard/companies' },
                        { label: t('banned_companies'), value: num(bannedCompanies), href: '/dashboard/companies?show=banned' },
                    ]} />
                </Section>

                <TotalTiles items={[
                    { label: t('total_companies'), value: num(totalCompanies), href: '/dashboard/companies?show=all' },
                    { label: t('total_users'), value: num(totalUsers), href: '/dashboard/all-users' },
                    { label: t('total_tasks'), value: num(totalTasks), href: `/dashboard/tasks?archive=${WITH_ARCHIVE}` },
                    { label: t('clients'), value: num(totalClients), href: '/dashboard/clients' },
                ]} />

                <Section title={t('global_task_status')}>
                    {byStatus(taskStats, t('global_task_status'))}
                </Section>
            </Page>
        )
    }

    // Someone in no company has no role, so no sections.
    if (!recordCompanyId) {
        return (
            <Page>
                <PageHeader title={t('unauthorized')} />
                <Panel>
                    <EmptyState icon={BuildingsIcon} title={t('no_company_assigned')} />
                </Panel>
            </Page>
        )
    }

    // The donut counts everyone's tasks, a team's or one's own, as picked and
    // as far as View tasks reaches; without it, one's own.
    const statusViewer = seenAt(viewer, shows.status ?? 'OWN')
    const ownStatus = shows.status === 'OWN' || !can(statusViewer, 'tasks.view')
    const teamStatus = !ownStatus && scopesToTeam(statusViewer, 'tasks.view')
    const counted: any = ownStatus ? { assignees: { some: { id: userId } } } : { companyId: recordCompanyId }
    if (teamStatus) and(counted, assignedToTeamWhere(userId))
    // Others' bonuses and deductions are their pay: shown with Salary view, as
    // far as it reaches (the owner, 29 Nov); without it, or picked for oneself, one's own.
    const payViewer = seenAt(viewer, shows.pay ?? 'OWN')
    const teamPay = pay && !!shows.pay && shows.pay !== 'OWN' && can(payViewer, 'salary.view')
    // The Super Admin has no work, leave or pay of their own.
    const ownPay = !superAdmin && pay && !!shows.pay && !teamPay
    // Whether the overdue list is their own alone: it's then not said again in their week.
    const ownOverdue = shows.overdue === 'OWN' || (!!shows.overdue && !can(viewer, 'tasks.view') && !can(viewer, 'obligations.view'))

    // What goes by the company's day: one's own week and ratings, which are of
    // tasks and obligations, so none without either; and today's attendance.
    const byTheirDay = async (zone: Promise<string> | null) => {
        const work = tasks || has('OBLIGATIONS')
        const today = has('ATTENDANCE') && !!(shows.punch || shows.attendance)
        if (!zone || (!today && !(work && (shows.week || shows.ratings)))) return [null, null, null, null]
        const timeZone = await zone
        const [ownWeek, ratings, attendance] = await Promise.all([
            work && shows.week ? weekOf(!ownOverdue, timeZone) : null,
            work && shows.ratings ? ratingsMonth(timeZone) : null,
            today ? attendanceToday({ ...viewer, id: userId }, recordCompanyId, timeZone, new Date(), { own: !!shows.punch, team: shows.attendance }) : { own: null, team: null },
        ])
        return [ownWeek, ratings, attendance.own && punchCard(attendance.own, timeZone), attendance.team && attendanceLine(attendance.team, timeZone)]
    }

    // Every day said of tasks, obligations and attendance is the company's, so
    // one overdue both among everyone's and among one's own has one date.
    const zone = tasks || has('OBLIGATIONS') || has('ATTENDANCE') ? filterTimeZone(recordCompanyId) : null

    // Each part asks for its own permission, and what it can't show it doesn't
    // read. Together, so the page waits for the slowest alone.
    const [decisions, overdue, [week, myRatings, punch, attendance], top, taskStats, daysOff, teamSums, ownSums, getsReports] = await Promise.all([
        needsDecision(recordCompanyId),
        overdueWorkOf(recordCompanyId, zone),
        byTheirDay(zone),
        topPerformers(recordCompanyId),
        // By the status each task shows, as the list each part opens has it (UI_PLAN.md §4.9).
        tasks && shows.status ? Promise.all([
            prisma.task.groupBy({ where: counted, by: ['status'], _count: true }),
            prisma.task.count({ where: { AND: [counted, TASKS_LEFT_UNRATED] } }),
        ]).then(([counts, leftUnrated]) => countsAsShown(counts, leftUnrated)) : [],
        leave && shows.leave ? leaveOf() : null,
        // Bonuses and deductions this month, as far as Salary view reaches.
        teamPay ? prisma.salaryRecord.aggregate({
            where: {
                month: currentMonth,
                year: currentYear,
                user: scopesToTeam(payViewer, 'salary.view')
                    ? { companyId: recordCompanyId, ...teamMemberWhere(userId) }
                    : { companyId: recordCompanyId },
            },
            _sum: { bonusDays: true, deductions: true, fixedBonus: true, fixedDeduction: true },
        }) : null,
        ownPay ? prisma.salaryRecord.findUnique({
            where: { userId_month_year: { userId, month: currentMonth, year: currentYear } },
        }) : null,
        CompanyReportService.reads(viewer),
    ])

    const mayAdd = can(viewer, 'employees.create')
    const mayCreateTask = tasks && can(viewer, 'tasks.create')
    // The company reports' button (§7.73), where the package leaves them something to say, whatever their Home shows.
    const reports = getsReports && (tasks || has('OBLIGATIONS') || (has('RECORDS') && can(viewer, 'records.view')) || decidesAnything(viewer, recordCompanyId))
    const newReports = reports ? await CompanyReportService.unopened(viewer.companyId as string, userId) : []
    const statusTitle = ownStatus ? t('task_distribution') : t('home_task_status')
    const donut = tasks && shows.status ? <Section title={statusTitle}>{byStatus(taskStats, statusTitle, { teamOnly: teamStatus, mine: ownStatus })}</Section> : null
    // One order for everyone (the owner, 24 December), what a role's Home
    // doesn't have closing up: one's own punch, what needs a decision and what's late,
    // one's own week, then performance, leave and ratings, and the money last.
    return (
        <Page>
            <PageHeader
                title={superAdmin ? t('admin_overview') : t('hello_name').replace('{name}', viewer.firstName ?? '')}
                subtitle={t('dashboard_subtitle' as any)}
                action={mayCreateTask || mayAdd || reports ? <>
                    {mayCreateTask && <ButtonLink href="/dashboard/tasks/new" variant="primary" icon={PlusIcon}>{t('create_new_task')}</ButtonLink>}
                    {mayAdd && <ButtonLink href="/dashboard/employees/new" icon={UserPlusIcon}>{t('add_employee')}</ButtonLink>}
                    {reports && <CompanyReports unopened={newReports} />}
                </> : undefined}
                actionsPaired
            />

            {punch}
            {decisions}
            {overdue}
            {week}
            {(recordExpiryCard || attendance) && <Columns>{recordExpiryCard}{attendance}</Columns>}

            {top && donut && <Columns>{top}{donut}</Columns>}
            {(daysOff || myRatings || !top !== !donut) && <Columns>
                {!(top && donut) && <>{top}{donut}</>}
                {daysOff}
                {myRatings}
            </Columns>}

            {teamPay && payLine(t('home_pay_month'), teamSums?._sum, can(viewer, 'payroll.view') ? `/dashboard/payroll?year=${currentYear}&month=${currentMonth}` : undefined)}
            {ownPay && payLine(t('home_my_pay_month'), ownSums, ownHistory('salary'))}
        </Page>
    )
}

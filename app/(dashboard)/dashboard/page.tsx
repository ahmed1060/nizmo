import { getServerSession } from "next-auth"
import { redirect } from "next/navigation"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { byCountingDeadline, countingDeadline, countingWithin, pastCounting } from "@/lib/deadline-extension"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import {
    BuildingsIcon, CalendarBlankIcon, CheckCircleIcon, ClipboardTextIcon, PlusIcon, UserPlusIcon, UsersIcon,
} from "@phosphor-icons/react/ssr"
import {
    ButtonLink, Card, Columns, DonutChart, DueDate, EmptyState, Page, PageHeader, Panel, Row, Rows, Section, SectionLink, StatusBadge,
    TotalTiles, taskStatusTone,
} from "@/components/ui"
import { countOf } from "@/lib/plural"
import { usedDayOffCredit } from "@/lib/day-off-credit"
import { tasksListHref } from "./tasks/list-href"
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
import { can, grantFor } from '@/lib/permissions/can'
import { accountRefusal } from "@/lib/account-refusal"
import { sessionHasModule } from "@/lib/features/require"
import type { Module } from "@/lib/features/bundles"
import AccessDenied from "@/components/AccessDenied"
import TopPerformers from "@/components/appraisal/TopPerformers"
import { isNamedPeriod, OPENING_PERIOD, withPeriod } from "@/lib/appraisal-period"
import { AppraisalService } from "@/lib/services/appraisal.service"
import { personName } from "@/lib/names"
import { RatingService } from "@/lib/services/rating.service"
import { RecordService } from "@/lib/services/record.service"
import { ObligationService } from "@/lib/services/obligation.service"
import { filterTimeZone } from "@/lib/services/filter-zone"
import { RatingSegments } from "@/components/rating/RatingSegments"

export const dynamic = 'force-dynamic'

/** Every task status, in the order a task moves through them. */
const TASK_STATUSES = ['PENDING', 'IN_PROGRESS', 'PENDING_CONFIRMATION', 'APPROVED', 'AWAITING_RATING', 'COMPLETED', 'REJECTED'] as const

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
    // A Team Leader's task numbers are their team's; their links say so.
    const tasksTeamOnly = grantFor(viewer, 'tasks.view') === 'TEAM'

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
    const share = (part: number, whole: number) => t('ui_completed_share').replace('{share}', percent(part, whole))
    const statusWord = (status: string) => t(`status_${status.toLowerCase()}` as TranslationKey)
    const badge = (status: string) => <StatusBadge tone={taskStatusTone(status)}>{statusWord(status)}</StatusBadge>
    // Tasks by status as a donut: every status, in the order a task moves
    // through them, each with its word, count and share, linking to those tasks.
    // On someone's own dashboard (`mine`), each status opens their own tasks in it.
    const byStatus = (counts: { status: string; _count: number }[], label: string, mine = false) => {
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
                    href: tasksListHref({ status, teamOnly: tasksTeamOnly, mine }),
                }))}
                total={num(all)}
                totalLabel={t('total_label')}
                emptyLabel={t('no_data_available')}
            />
        )
    }

    // Someone's ratings this month, by their company's day (LATER_CHANGES_PLAN.md
    // §7.6): the month's name, the points they add up to and from how many,
    // and the last few, each its title, its ten segments and its points.
    // Nothing for someone not rated this month.
    const ratingsMonth = async () => {
        // Rated work is tasks and obligations: none to rate without either.
        if (userRole === 'SUPER_ADMIN' || !(has('TASKS') || has('OBLIGATIONS'))) return null
        const month = await RatingService.monthFor(userId, await filterTimeZone(viewer.companyId))
        if (month.count === 0) return null
        const monthName = new Date(Date.UTC(month.year, month.month - 1, 1)).toLocaleDateString(numLocale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
        return (
            <Section title={t('rating_month_title')}>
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

    const recordCompanyId = userRole === 'SUPER_ADMIN' ? companyId ?? scopeId : viewer.companyId
    const expiryCounts = viewer.id && has('RECORDS') && can(viewer, 'records.view', { companyId: recordCompanyId })
        ? await RecordService.expiryAlertCounts({ user: viewer }, recordCompanyId)
        : null
    const expiryLink = (state: 'soon' | 'expired') => {
        const params = new URLSearchParams({ expiry: `alert-${state}` })
        if (userRole === 'SUPER_ADMIN' && recordCompanyId) params.set('companyId', recordCompanyId)
        return `/dashboard/records?${params}`
    }
    const recordExpiryCard = expiryCounts && (expiryCounts.soon > 0 || expiryCounts.expired > 0) ? (
        <Card title={t('records_dashboard_expiry')}>
            <TotalTiles items={[
                { label: t('records_expiry_soon'), value: <StatusBadge tone="waiting">{num(expiryCounts.soon)}</StatusBadge>, href: expiryLink('soon') },
                { label: t('records_expiry_expired'), value: <StatusBadge tone="problem">{num(expiryCounts.expired)}</StatusBadge>, href: expiryLink('expired') },
            ]} />
        </Card>
    ) : null

    // How many wait for this person's rating, tasks and obligations they may
    // rate (§7.6), on the overview or on their own dashboard: someone may rate
    // an obligation without seeing others' tasks (review on PR 457).
    const ratesTasks = tasks && userRole !== 'SUPER_ADMIN' && !!grantFor(viewer, 'tasks.rate')
    const ratesObligations = has('OBLIGATIONS') && userRole !== 'SUPER_ADMIN' && !!grantFor(viewer, 'obligations.rate')
    const waitingForRating = () => ratesTasks || ratesObligations ? RatingService.waitingFor(viewer) : Promise.resolve({ tasks: 0, obligations: 0 })
    const ratingTiles = (waiting: { tasks: number; obligations: number }) => [
        ...(ratesTasks ? [{ label: t('rating_waiting_tasks'), value: num(waiting.tasks), href: tasksListHref({ status: 'AWAITING_RATING', teamOnly: tasksTeamOnly }) }] : []),
        // Seen for a team, the list opens on one's own, never what waits for one's rating: the team's tab (review on PR 457).
        ...(ratesObligations ? [{ label: t('rating_waiting_obligations'), value: num(waiting.obligations), href: grantFor(viewer, 'obligations.view') === 'TEAM' ? '/dashboard/obligations?view=active&status=AWAITING_RATING' : '/dashboard/obligations?status=AWAITING_RATING' }] : []),
    ]
    // How many handed-in obligations wait for this person's approval (§7.33,
    // 33a), beside Task reviews; a Team Leader's open on the team's tab.
    const approvesObligations = has('OBLIGATIONS') && userRole !== 'SUPER_ADMIN' && !!grantFor(viewer, 'obligations.approve')
    const obligationApprovals = () => approvesObligations ? ObligationService.waitingForApproval(viewer) : Promise.resolve(0)
    const approvalTiles = (count: number) => approvesObligations
        ? [{ label: t('obligation_approvals'), value: num(count), href: grantFor(viewer, 'obligations.view') === 'TEAM' ? '/dashboard/obligations?view=active&status=PENDING_CONFIRMATION' : '/dashboard/obligations?status=PENDING_CONFIRMATION' }]
        : []

    // Over the period picked, one of the named ones (§7.72): a custom one is the Employees page's.
    const period = isNamedPeriod(searchParams.period) ? searchParams.period : OPENING_PERIOD
    const topPerformers = async (id: string | null | undefined) => {
        const rows = id ? await AppraisalService.top(viewer, id, period) : null
        if (!rows) return null
        // As the approved mockup draws it (§7.38): each one's place, a way to everyone's scores, and what ranks them.
        return <TopPerformers period={period} allEmployees={can(viewer, 'employees.view')}>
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

    const currentMonth = new Date().getMonth() + 1
    const currentYear = new Date().getFullYear()

    // The overview is for whoever sees others' tasks — company-wide or, for a
    // Team Leader, their team's. Everyone else gets their own dashboard below.
    // Holding View tasks alone isn't managing anyone: a company may give it to
    // its Employee role so they see the company's tasks, and they keep their
    // own dashboard (production, 28 Nov). The overview is for whoever reviews
    // others' work or sees others in the company.
    const managesOthers = can(viewer, 'tasks.view') && (can(viewer, 'tasks.review') || can(viewer, 'employees.view'))
    if (managesOthers) {
        // Super Admin System Overview (when no specific company is selected)
        if (userRole === 'SUPER_ADMIN' && !companyId) {
            // "Needs Attention" — the things a super admin would otherwise
            // only find by opening each page individually. Recomputed here
            // (not returned with the stats below) only for the audit-log
            // link's date boundary — a moment's difference from the query's
            // own doesn't matter for that.
            // A Server Component: this renders once per request and never
            // again, so there is no later render for the clock to disagree
            // with — which is what the purity rule guards against, and why it
            // is a client-component rule that has no way to know this file
            // runs on the server.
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
                    />

                    <TotalTiles items={[
                        { label: t('total_companies'), value: num(totalCompanies), href: '/dashboard/companies' },
                        { label: t('total_users'), value: num(totalUsers), href: '/dashboard/all-users' },
                        { label: t('total_tasks'), value: num(totalTasks) },
                        { label: t('clients'), value: num(totalClients) },
                    ]} />

                    {recordExpiryCard}

                    <Columns>
                        <Section title={t('needs_attention')}>
                            <TotalTiles items={[
                                { label: t('system_errors_24h'), value: num(systemErrors24h), href: `/dashboard/audit-logs?action=SYSTEM_API_ERROR&startDate=${encodeURIComponent(oneDayAgo.toISOString())}` },
                                { label: t('expiring_subscriptions'), value: num(expiringSubscriptions), href: '/dashboard/companies' },
                                { label: t('banned_companies'), value: num(bannedCompanies), href: '/dashboard/companies' },
                            ]} />
                        </Section>
                        <Section title={t('global_task_status')}>
                            {byStatus(taskStats as any, t('global_task_status'))}
                        </Section>
                    </Columns>
                </Page>
            )
        }

        // Regular Admin/Team Leader view
        const userCompanyId = viewer.companyId

        // Determine final company ID: Non-super admins are FORCED to their own company
        const finalCompanyId = userRole === 'SUPER_ADMIN' ? companyId : userCompanyId

        // If a non-super admin has no company, they see nothing
        if (userRole !== 'SUPER_ADMIN' && !userCompanyId) {
            // Return early or show empty dashboard
            return (
                <Page>
                    <PageHeader title={t('unauthorized')} />
                    <Panel>
                        <EmptyState icon={BuildingsIcon} title={t('no_company_assigned')} />
                    </Panel>
                </Page>
            )
        }

        // The counters a Team Leader sees are their team's, not the company's.
        // The card above them has always been titled "Team Performance" for
        // this role — the label was a promise the query did not keep, and the
        // numbers would otherwise disagree with the lists underneath them.
        const baseWhere: any = finalCompanyId ? { companyId: finalCompanyId } : {}
        // Others' bonuses and deductions are their pay: shown with Salary
        // view, as far as it reaches (the owner, 29 Nov). A role may view the
        // company's tasks and only its team's salaries, or none.
        const teamPay = pay && can(viewer, 'salary.view')
        if (scopesToTeam(viewer, 'tasks.view')) and(baseWhere, assignedToTeamWhere(userId))

        // "Needs Your Review" — approval queues this person can act on: each
        // count is asked of the permission its approval route checks. A Team
        // Leader holds neither, so sees only task reviews. A Super Admin
        // looking at one company holds both, and now sees that company's
        // queues too — they used to be left out by a check that named ADMIN.
        // Below runs everything together instead of as 4-5 sequential
        // round trips: taskStats/salaryStats/overdueTasks never depended on
        // each other, and the two counts it may not act on just resolve to 0
        // instead of skipping the query entirely when the role doesn't
        // apply, so the whole page can still await one Promise.all.
        const [waiting, myRatings, approvals, top] = await Promise.all([waitingForRating(), ratingsMonth(), obligationApprovals(), topPerformers(finalCompanyId)])
        const [taskStats, salaryStats, overdueTasks, pendingDayOffRequests, pendingProfileRequests] = await Promise.all([
            // Optimized status counts using groupBy
            tasks ? prisma.task.groupBy({
                where: baseWhere,
                by: ['status'],
                _count: true
            }) : Promise.resolve([]),
            // Salary aggregates for the company
            teamPay ? prisma.salaryRecord.aggregate({
                where: {
                    month: currentMonth,
                    year: currentYear,
                    user: scopesToTeam(viewer, 'salary.view')
                        ? { companyId: finalCompanyId, ...teamMemberWhere(userId) }
                        : (finalCompanyId ? { companyId: finalCompanyId } : {})
                },
                _sum: {
                    bonusDays: true,
                    deductions: true,
                    fixedBonus: true,
                    fixedDeduction: true
                }
            }) : Promise.resolve(null),
            // Overdue: past deadline, not in a final state — same idea as the
            // employee "due today" list, but for this admin's whole team.
            // Past the date that counts, its extension once extended (§7.34, 34a-2), and still
            // being worked on, as the Tasks list marks overdue: one handed in or decided isn't.
            tasks ? prisma.task.findMany({
                where: and({ ...baseWhere, status: { in: ['PENDING', 'IN_PROGRESS'] } }, pastCounting(new Date())),
                orderBy: { deadline: 'asc' },
                take: 5,
                select: { id: true, title: true, deadline: true, extendedTo: true, status: true }
            }) : Promise.resolve([]),
            leave && can(viewer, 'dayoff.approve')
                ? prisma.dayOffRequest.count({ where: { status: 'PENDING', user: { companyId: finalCompanyId } } })
                : Promise.resolve(0),
            can(viewer, 'profile_requests.review')
                ? prisma.profileUpdateRequest.count({ where: { status: 'PENDING', user: { companyId: finalCompanyId } } })
                : Promise.resolve(0)
        ])

        const totalTasks = taskStats.reduce((acc, s) => acc + s._count, 0)
        const completedTasks = taskStats.find(s => s.status === 'COMPLETED')?._count || 0
        const reviewTasks = taskStats.find(s => s.status === 'PENDING_CONFIRMATION')?._count || 0
        const mayAdd = can(viewer, 'employees.create')
        const mayCreateTask = tasks && can(viewer, 'tasks.create')
        const totals = [
            ...(tasks ? [{ label: t('task_completion'), value: `${num(completedTasks)}/${num(totalTasks)}`, note: share(completedTasks, totalTasks), href: tasksListHref({ teamOnly: tasksTeamOnly }) }] : []),
            ...(teamPay ? [
                { label: t('team_bonuses'), value: payAdjustments(Number(salaryStats?._sum.bonusDays || 0), Number(salaryStats?._sum.fixedBonus || 0)), note: t('total_this_month') },
                { label: t('team_deductions'), value: payAdjustments(Number(salaryStats?._sum.deductions || 0), Number(salaryStats?._sum.fixedDeduction || 0)), note: t('total_this_month') },
            ] : []),
        ]
        // The queues this person can act on in the package; a section left
        // with none goes (DESIGN.md §5.5, Page layout).
        const queues = [
            ...(tasks ? [{ label: t('pending_task_reviews'), value: num(reviewTasks), href: tasksListHref({ status: 'PENDING_CONFIRMATION', teamOnly: tasksTeamOnly }) }] : []),
            ...approvalTiles(approvals),
            ...(leave && can(viewer, 'dayoff.approve') ? [{ label: t('pending_day_off_requests'), value: num(pendingDayOffRequests), href: '/dashboard/requests?tab=review&kind=dayOff&show=waiting' }] : []),
            ...(can(viewer, 'profile_requests.review') ? [{ label: t('pending_profile_requests'), value: num(pendingProfileRequests), href: '/dashboard/requests?tab=review&kind=nameChange&show=waiting' }] : []),
            ...ratingTiles(waiting),
        ]

        return (
            <Page>
                <PageHeader
                    title={tasksTeamOnly ? t('team_performance') : t('admin_overview')}
                    subtitle={t('dashboard_subtitle' as any)}
                    action={mayCreateTask || mayAdd ? <>
                        {mayCreateTask && <ButtonLink href="/dashboard/tasks/new" variant="primary" icon={PlusIcon}>{t('create_new_task')}</ButtonLink>}
                        {mayAdd && <ButtonLink href="/dashboard/employees/new" icon={UserPlusIcon}>{t('add_employee')}</ButtonLink>}
                    </> : undefined}
                />

                {recordExpiryCard}

                {totals.length > 0 && <TotalTiles items={totals} />}

                {queues.length > 0 && (
                    <Section title={t('needs_your_review')}>
                        <TotalTiles items={queues} />
                    </Section>
                )}

                {top}
                {myRatings}

                {tasks && <Columns>
                    <Section title={t('overdue_tasks')}>
                        {overdueTasks.length === 0 ? (
                            <Panel><EmptyState icon={CheckCircleIcon} title={t('no_overdue_tasks')} /></Panel>
                        ) : (
                            <Rows label={t('overdue_tasks')}>
                                {overdueTasks.map(task => (
                                    <Row
                                        key={task.id}
                                        href={`/dashboard/tasks/${task.id}`}
                                        title={task.title}
                                        tone="overdue"
                                        end={<DueDate overdue>{day(countingDeadline(task))}</DueDate>}
                                    />
                                ))}
                            </Rows>
                        )}
                    </Section>
                    <Section title={t('team_workload')}>
                        {byStatus(taskStats as any, t('team_workload'))}
                    </Section>
                </Columns>}
            </Page>
        )
    } else {
        const today = new Date()
        today.setHours(0, 0, 0, 0)
        const tomorrow = new Date(today)
        tomorrow.setDate(tomorrow.getDate() + 1)
        const weekFromNow = new Date(today)
        weekFromNow.setDate(weekFromNow.getDate() + 7)

        // Optimized Employee View: Use groupBy for stats and targeted fetch
        // for today's focus. All of these are independent of each other —
        // previously fired as sequential awaits, so this page paid for a
        // separate round trip to Postgres for each before it could render.
        // Running them together costs one round trip's worth of latency.
        const obligations = has('OBLIGATIONS')
        const [waiting, myRatings, approvals, top] = await Promise.all([waitingForRating(), ratingsMonth(), obligationApprovals(), topPerformers(viewer.companyId)])
        const toRate = [...approvalTiles(approvals), ...ratingTiles(waiting)]
        const [taskStats, currentUser, salaryRecord, myObligations, myLatestDayOffRequest, upcomingTasks] = await Promise.all([
            tasks ? prisma.task.groupBy({
                where: {
                    assignees: { some: { id: userId } }
                },
                by: ['status'],
                _count: true
            }) : Promise.resolve([]),
            // The credit left and the year's allowance, for "used".
            leave ? prisma.user.findUnique({
                where: { id: userId },
                select: { dayOffCredit: true, baseDayOffCredit: true }
            }) : Promise.resolve(null),
            // Salary record for current month
            pay ? prisma.salaryRecord.findUnique({
                where: {
                    userId_month_year: {
                        userId: userId,
                        month: currentMonth,
                        year: currentYear
                    }
                }
            }) : Promise.resolve(null),
            // The open ones only, nearest deadline first (§7.33, 33a).
            obligations ? ObligationService.openOf(userId) : Promise.resolve([]),
            // My latest day-off request — otherwise the only way to see where
            // a request stands is opening the requests page.
            leave ? prisma.dayOffRequest.findFirst({
                where: { userId },
                orderBy: { createdAt: 'desc' }
            }) : Promise.resolve(null),
            // Widened from "due today" to "due this week" — a same-day-only
            // view means this section is empty most days.
            tasks ? prisma.task.findMany({
                where: {
                    assignees: { some: { id: userId } },
                    // Due this week by the date that counts (§7.34, 34a-2).
                    ...countingWithin(today, weekFromNow),
                    status: { notIn: ['COMPLETED', 'APPROVED', 'AWAITING_RATING'] }
                },
                orderBy: { deadline: 'asc' },
                include: {
                    assignees: { select: { id: true, firstName: true, lastName: true } }
                }
            }) : Promise.resolve([])
        ])

        const totalTasks = taskStats.reduce((acc, s) => acc + s._count, 0)
        const completedTasks = taskStats.find(s => s.status === 'COMPLETED')?._count || 0
        const remainingCredit = currentUser?.dayOffCredit || 0
        const usedCredits = usedDayOffCredit(currentUser?.baseDayOffCredit, currentUser?.dayOffCredit)
        const dayOffWord = (type: string) => t(`${type.toLowerCase()}_day_off` as TranslationKey)
        const dayOffTone = (status: string) => status === 'APPROVED' ? 'good' : status === 'REJECTED' ? 'problem' : 'neutral'

        return (
            <Page>
                <PageHeader title={t('hello_name').replace('{name}', viewer.firstName ?? '')} subtitle={t('dashboard_subtitle' as any)} />

                {recordExpiryCard}

                {(tasks || pay) && <TotalTiles items={[
                    ...(tasks ? [{ label: t('overall_progress'), value: `${num(completedTasks)}/${num(totalTasks)}`, note: share(completedTasks, totalTasks), href: tasksListHref({ teamOnly: tasksTeamOnly, mine: true }) }] : []),
                    ...(pay ? [
                        { label: t('bonus'), value: payAdjustments(Number(salaryRecord?.bonusDays || 0), Number(salaryRecord?.fixedBonus || 0)), note: t('extra_earnings') },
                        { label: t('payroll_deductions'), value: payAdjustments(Number(salaryRecord?.deductions || 0), Number(salaryRecord?.fixedDeduction || 0)), note: t('total_lost_days') },
                    ] : []),
                ]} />}

                {toRate.length > 0 && (
                    <Section title={t('needs_your_review')}>
                        <TotalTiles items={toRate} />
                    </Section>
                )}

                {(tasks || leave) && <Columns>
                    {tasks && <Section title={t('task_distribution')}>
                        {byStatus(taskStats as any, t('task_distribution'), true)}
                    </Section>}
                    {leave && <Section title={t('credit_overview')}>
                        <DayOffCreditDonut remaining={remainingCredit} used={usedCredits} t={t} locale={locale} href="/dashboard/requests?tab=mine&kind=dayOff" />
                    </Section>}
                </Columns>}

                {top}
                {myRatings}

                {tasks && <Section title={t('due_this_week')} action={<SectionLink href={tasksListHref({ teamOnly: tasksTeamOnly, mine: true })}>{t('view_all')}</SectionLink>}>
                    {upcomingTasks.length === 0 ? (
                        <Panel><EmptyState icon={CheckCircleIcon} title={t('no_pending_tasks_week')} /></Panel>
                    ) : (
                        <Rows label={t('due_this_week')}>
                            {byCountingDeadline(upcomingTasks).map((task: any) => (
                                <Row
                                    key={task.id}
                                    href={`/dashboard/tasks/${task.id}`}
                                    title={task.title}
                                    end={<>
                                        {badge(task.status)}
                                        <DueDate>{countingDeadline(task) < tomorrow ? t('today') : day(countingDeadline(task), { weekday: 'short', day: 'numeric', month: 'short' })}</DueDate>
                                    </>}
                                />
                            ))}
                        </Rows>
                    )}
                </Section>}

                {(myLatestDayOffRequest || obligations) && <Columns>
                    {myLatestDayOffRequest && (
                        <Section title={t('my_day_off_request')} action={<SectionLink href="/dashboard/requests?tab=mine&kind=dayOff">{t('view_all')}</SectionLink>}>
                            <Rows label={t('my_day_off_request')}>
                                <Row
                                    href={`/dashboard/requests?tab=mine&kind=dayOff&highlight=${myLatestDayOffRequest.id}`}
                                    title={dayOffWord(myLatestDayOffRequest.type)}
                                    detail={myLatestDayOffRequest.endDate && day(myLatestDayOffRequest.endDate) !== day(myLatestDayOffRequest.date)
                                        ? `${day(myLatestDayOffRequest.date)} – ${day(myLatestDayOffRequest.endDate)}`
                                        : day(myLatestDayOffRequest.date)}
                                    detailIcon={CalendarBlankIcon}
                                    end={<StatusBadge tone={dayOffTone(myLatestDayOffRequest.status)}>{statusWord(myLatestDayOffRequest.status)}</StatusBadge>}
                                />
                            </Rows>
                        </Section>
                    )}
                    {obligations && <Section title={modules.label('obligations')} action={<SectionLink href="/dashboard/obligations">{t('view_all')}</SectionLink>}>
                        {myObligations.length === 0 ? (
                            <Panel><EmptyState icon={ClipboardTextIcon} title={t('no_obligations_assigned')} /></Panel>
                        ) : (
                            <Rows label={modules.label('obligations')}>
                                {myObligations.map(ob => (
                                    <Row
                                        key={ob.id}
                                        href={`/dashboard/obligations/${ob.id}`}
                                        title={ob.title}
                                        // The date that counts, its extension once extended (LATER_CHANGES_PLAN.md §7.34, 34a-1).
                                        detail={`${t('due_by')} ${day(countingDeadline(ob))}`}
                                        detailIcon={CalendarBlankIcon}
                                        end={<>
                                            {badge(ob.status)}
                                        </>}
                                    />
                                ))}
                            </Rows>
                        )}
                    </Section>}
                </Columns>}
            </Page>
        )
    }
}

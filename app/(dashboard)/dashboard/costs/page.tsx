import { prisma } from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { SESSION_ENDED_PATH } from '@/lib/session-ended'
import { accountRefusal } from '@/lib/account-refusal'
import AccessDenied from '@/components/AccessDenied'
import { redirect } from 'next/navigation'
import CostsClient from './CostsClient'
import { mayRecordClientExpenses } from '@/lib/client-expenses'
import ClientExpensesTab from '@/components/expenses/ClientExpensesTab'
import { can, canCompanyWide } from '@/lib/permissions/can'
import { costNameOf, pendingCostsSnapshot, pendingCostsWhere } from '@/lib/services/costs-query'
import { costsDue, namedParts } from '@/lib/costs-total'
import { costNamed } from '@/lib/saved-lists'
import CostsTabs from '@/components/charges/CostsTabs'
import { costsPageTabs } from '@/lib/costs-page-tabs'
import ChargesTab from '@/components/charges/ChargesTab'
import CashAdvancesTab from '@/components/cash-advances/CashAdvancesTab'
import { CashAdvanceService } from '@/lib/services/cash-advance.service'
import { askedPage, pageRedirect } from '@/lib/list-page'
import ExpensesTab from '@/components/expenses/ExpensesTab'
import MyCosts from '@/components/expenses/MyCosts'
import { ExpenseService } from '@/lib/services/expense.service'

export default async function CostsPage(props: { searchParams: Promise<{
        company?: string,
        page?: string,
        limit?: string,
        employeeId?: string,
        dateFrom?: string,
        dateTo?: string,
        search?: string,
        clientId?: string,
        locationId?: string,
        costNameId?: string,
        tab?: string,
        expense?: string,
        companyId?: string
    }> }) {
    // Next 15 hands a page its dynamic segments and query string as
    // promises rather than plain objects, so they are awaited here and
    // the rest of the function reads them exactly as it did before.
    const searchParams = await props.searchParams

    const session = await getServerSession(authOptions)
    if (!session) {
        redirect(SESSION_ENDED_PATH)
    }
    // Refused as the APIs refuse it: suspended, archived, banned, lapsed or under
    // maintenance, before anything is read (found after PR 139).
    if (accountRefusal(session.user)) return <AccessDenied />

    // Its tabs (CLIENTS_PLAN.md §6.4, §7.5): Employee costs, for paying them,
    // which takes tasks.pay; Charged to clients, which takes charges.view;
    // and Cash advances, which takes cash_advances.view, in a company that
    // uses them.
    const pays = can(session.user as any, 'tasks.pay')
    const seesCharges = can(session.user as any, 'charges.view')
    const seesAdvances = can(session.user as any, 'cash_advances.view') && await CashAdvanceService.usedBy(session.user as any)
    // Expenses (LATER_CHANGES_PLAN.md §7.25): the tab for whoever approves or
    // pays them back; Add cost for whoever adds their own or pays them back;
    // and My costs for whoever adds their own without the Expenses tab, the
    // whole page or a tab of its own beside the rest (Codex on PR 460).
    const seesExpenses = can(session.user as any, 'expenses.approve') || can(session.user as any, 'expenses.pay')
    const addsExpenses = can(session.user as any, 'expenses.add_own') || can(session.user as any, 'expenses.pay')
    const seesClientExpenses = mayRecordClientExpenses(session.user) || canCompanyWide(session.user, 'charges.view')
    const tabsOf = costsPageTabs({ pays, seesCharges, seesAdvances, seesExpenses, seesClientExpenses, addsOwn: can(session.user as any, 'expenses.add_own') }, searchParams.tab)
    if (tabsOf === 'mine-only') return <MyCosts />
    if (!tabsOf) redirect('/dashboard')
    const { shown, tab } = tabsOf
    const waiting = seesExpenses ? await ExpenseService.waitingCount(session as any, searchParams.company) : 0
    if (tab === 'charges') return <ChargesTab tabs={shown} waiting={waiting} />
    if (tab === 'advances') return <CashAdvancesTab tabs={shown} waiting={waiting} />
    if (tab === 'expenses') return <ExpensesTab tabs={shown} waiting={waiting} adds={addsExpenses} />
    if (tab === 'client-expenses') return <ClientExpensesTab tabs={shown} waiting={waiting} expenseId={searchParams.expense} linkedCompanyId={session.user.role === 'SUPER_ADMIN' ? searchParams.companyId : undefined} />
    if (tab === 'mine') return <MyCosts tabs={shown} />
    const tabs = shown.length > 1 ? <CostsTabs current="employee" tabs={shown} waiting={waiting} /> : null

    const { asked, page } = askedPage(searchParams.page)
    const limit = parseInt(searchParams.limit || '10')
    const skip = (page - 1) * limit

    // The same query "Mark all as paid" runs, so it pays the list shown.
    const where = await pendingCostsWhere(session.user as any, searchParams)
    if (!where) {
        return <CostsClient tabs={tabs} tasksWithCosts={[]} total={0} page={1} totalPages={0} totalDue={0} toPay={null} />
    }

    // A saved cost name (CLIENTS_PLAN.md §5.9): each task's costs of it, which
    // its cards and the total show, rather than every share.
    const named = searchParams.costNameId ? await costNameOf(session.user as any, searchParams) : null
    const namedCosts = named ? { costs: { where: costNamed(named), select: { authorId: true, amount: true, fromAdvance: true } } } : {}

    // Fetch tasks and total count, and what every page of them still owes.
    const [tasksWithCosts, total, owed, ofName] = await Promise.all([
        (prisma.task as any).findMany({
            where,
            select: {
                id: true,
                title: true,
                totalCost: true,
                memberCosts: true,
                memberPaymentStatus: true,
                status: true,
                updatedAt: true,
                assignees: {
                    // In Arabic too, for the page's language (LATER_CHANGES_PLAN.md §3.1, 8m).
                    select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        firstNameAr: true,
                        lastNameAr: true,
                    }
                },
                ...namedCosts,
            },
            orderBy: {
                updatedAt: 'desc'
            },
            skip,
            take: limit
        }),
        (prisma.task as any).count({ where }),
        // What Mark all as paid would pay, as it's confirmed (CLIENTS_PLAN.md §4.1):
        // with an employee picked, their shares, as the button pays then.
        pendingCostsSnapshot(where, searchParams.employeeId),
        // Every page's costs of the name, for the total.
        named ? prisma.task.findMany({ where, select: { id: true, memberCosts: true, memberPaymentStatus: true, ...namedCosts } }) : null,
    ])
    const totalDue = ofName
        ? Math.round(namedParts(ofName as any[], searchParams.employeeId).reduce((sum, p) => sum + p.amount, 0) * 100) / 100
        : costsDue(owed.rows, searchParams.employeeId)

    const totalPages = Math.ceil(total / limit)
    // A page past the last, as when its last task is paid elsewhere, goes to the last there is now.
    const elsewhere = pageRedirect('/dashboard/costs', searchParams, asked, totalPages)
    if (elsewhere) redirect(elsewhere)

    // What each person's cash advance paid of their costs on each task, shown beside what's to pay back (CLIENTS_PLAN.md §7.5).
    const advanced = tasksWithCosts.length === 0 ? [] : await prisma.taskCost.groupBy({
        by: ['taskId', 'authorId'],
        where: { taskId: { in: tasksWithCosts.map((task: any) => task.id) }, fromAdvance: { gt: 0 } },
        _sum: { fromAdvance: true },
    })
    const memberAdvance = (taskId: string) => Object.fromEntries(advanced
        .filter(a => a.taskId === taskId && a.authorId)
        .map(a => [a.authorId, Number(a._sum.fromAdvance ?? 0)]))

    // totalCost is a Prisma.Decimal (F-07) — Server Components can only pass
    // plain serializable values to Client Components, so this has to become
    // a plain number here rather than downstream in CostsClient.
    const serializedTasks = tasksWithCosts.map((task: any) => ({
        ...task,
        totalCost: Number(task.totalCost),
        memberAdvance: memberAdvance(task.id),
        ...(task.costs ? { costs: task.costs.map((c: any) => ({ authorId: c.authorId, amount: Number(c.amount), fromAdvance: Number(c.fromAdvance) })) } : {}),
    }))

    return (
        <CostsClient
            tabs={tabs}
            tasksWithCosts={serializedTasks}
           
            total={total}
            page={page}
            totalPages={totalPages}
            totalDue={totalDue}
            // Not with a cost name: a payment is a share of a task, not one of its costs (§5.9).
            toPay={searchParams.costNameId ? null : { count: owed.count, amount: owed.amount, digest: owed.digest }}
            costName={named?.name ?? null}
        />
    )
}

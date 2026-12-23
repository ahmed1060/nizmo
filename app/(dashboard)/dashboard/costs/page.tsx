import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { SESSION_ENDED_PATH } from '@/lib/session-ended'
import { accountRefusal } from '@/lib/account-refusal'
import AccessDenied from '@/components/AccessDenied'
import { redirect } from 'next/navigation'
import CostsClient from './CostsClient'
import { mayRecordClientExpenses } from '@/lib/client-expenses'
import { mayDeleteWaitingCosts } from '@/lib/waiting-costs'
import ClientExpensesTab from '@/components/expenses/ClientExpensesTab'
import { can, canCompanyWide } from '@/lib/permissions/can'
import { costNameOf } from '@/lib/services/costs-query'
import { paidCostsList, taskCostPaymentQuote } from '@/lib/services/task-cost-payment-query'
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
    // Delete before approval (§7.66) shows both tabs, with what waits in each.
    const deletesWaiting = mayDeleteWaitingCosts(session.user)
    const tabsOf = costsPageTabs({ pays, seesCharges, seesAdvances, seesExpenses, seesClientExpenses, deletesWaiting, addsOwn: can(session.user as any, 'expenses.add_own') }, searchParams.tab)
    if (tabsOf === 'mine-only') return <MyCosts />
    if (!tabsOf) redirect('/dashboard')
    const { shown, tab } = tabsOf
    const waiting = seesExpenses || deletesWaiting ? await ExpenseService.waitingCount(session as any, searchParams.company) : 0
    if (tab === 'charges') return <ChargesTab tabs={shown} waiting={waiting} />
    if (tab === 'advances') return <CashAdvancesTab tabs={shown} waiting={waiting} />
    if (tab === 'expenses') return <ExpensesTab tabs={shown} waiting={waiting} adds={addsExpenses} reports={seesExpenses} />
    if (tab === 'client-expenses') return <ClientExpensesTab tabs={shown} waiting={waiting} expenseId={searchParams.expense} linkedCompanyId={session.user.role === 'SUPER_ADMIN' ? searchParams.companyId : undefined} />
    if (tab === 'mine') return <MyCosts tabs={shown} />
    const tabs = shown.length > 1 ? <CostsTabs current="employee" tabs={shown} waiting={waiting} /> : null

    const { asked, page } = askedPage(searchParams.page)
    const wantedLimit = Number(searchParams.limit || 10)
    const limit = Number.isInteger(wantedLimit) && wantedLimit > 0 && wantedLimit <= 100 ? wantedLimit : 10
    const [listing, paidRows, named] = await Promise.all([
        taskCostPaymentQuote(session.user, searchParams, { list: true }),
        paidCostsList(session.user, searchParams),
        costNameOf(session.user, searchParams),
    ])
    // What's paid stays on the list, marked paid, after what's still due: a
    // cost the list shows as due again (a payslip whose person has left
    // payroll) only once, as due.
    const due = [...listing.rows, ...listing.legacy]
    const dueCosts = new Set(listing.rows.map(row => row.costId))
    const paid = paidRows.filter(row => !row.costId || !dueCosts.has(row.costId))
    const dueTaskIds = new Set(due.map(entry => entry.taskId))
    const newest = (a: { updatedAt: string; taskId: string }, b: { updatedAt: string; taskId: string }) => b.updatedAt.localeCompare(a.updatedAt) || a.taskId.localeCompare(b.taskId)
    const entries = [...due, ...paid].sort((a, b) => Number(dueTaskIds.has(b.taskId)) - Number(dueTaskIds.has(a.taskId)) || newest(a, b))
    const taskIds = [...new Set(entries.map(entry => entry.taskId))]
    const total = taskIds.length
    const totalPages = Math.ceil(total / limit)
    const elsewhere = pageRedirect('/dashboard/costs', searchParams, asked, totalPages)
    if (elsewhere) redirect(elsewhere)

    const taskIdsOnPage = new Set(taskIds.slice((page - 1) * limit, page * limit))
    const rows = entries.filter(entry => taskIdsOnPage.has(entry.taskId))
    const totalDue = listing.total + listing.legacy.reduce((sum, entry) => sum + Math.round(entry.amount * 100), 0) / 100

    return (
        <CostsClient tabs={tabs} rows={rows} total={total} dueTasks={dueTaskIds.size} page={page} totalPages={totalPages}
            totalDue={totalDue} canPayBatch={listing.rows.length > 0} costName={named?.name ?? null} />
    )
}

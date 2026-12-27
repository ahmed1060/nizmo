'use client'

import { useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import CompanyGeneralCard from '@/components/CompanyGeneralCard'
import CompanyDeviceNoticesCard from '@/components/CompanyDeviceNoticesCard'
import CompanyLogoCard from '@/components/CompanyLogoCard'
import BrandColourCard from '@/components/BrandColourCard'
import CompanyPayrollCard from '@/components/CompanyPayrollCard'
import CompanyDeductionsCard from '@/components/CompanyDeductionsCard'
import CompanySalaryAdvancesCard from '@/components/CompanySalaryAdvancesCard'
import CompanyAttendanceCard from '@/components/CompanyAttendanceCard'
import CompanyRolesCard from '@/components/CompanyRolesCard'
import CompanyModulesCard from '@/components/CompanyModulesCard'
import CompanySettingsAccessCard from '@/components/CompanySettingsAccessCard'
import CashAdvancesCard from '@/components/cash-advances/CashAdvancesCard'
import CostNamesCard from '@/components/lists/CostNamesCard'
import HighRiskCard from '@/components/HighRiskCard'
import TerminalsSetupCard from '@/components/TerminalsSetupCard'
import TerminalsDirectCard from '@/components/TerminalsDirectCard'
import PermissionLeftCard from '@/components/PermissionLeftCard'
import TaskCheckInsCard from '@/components/TaskCheckInsCard'
import AppraisalSettingsCard from '@/components/appraisal/AppraisalSettingsCard'
import CompanyReportsSettingsCard from '@/components/reports/CompanyReportsSettingsCard'
import OptionalRatingCard from '@/components/rating/OptionalRatingCard'
import RatingsShownCard from '@/components/RatingsShownCard'
import ClientExpenseCorrectionsCard from '@/components/expenses/ClientExpenseCorrectionsCard'
import ReceiptsAskedCard from '@/components/expenses/ReceiptsAskedCard'
import ReimbursementMethodsCard from '@/components/expenses/ReimbursementMethodsCard'
import type { PayBackWay } from '@/lib/expenses'
import CompanyMessagesCard from '@/components/client-messages/CompanyMessagesCard'
import TaxEmailsCard from '@/components/client-messages/TaxEmailsCard'
import TaxSourceCard from '@/components/tax-server/TaxSourceCard'
import TaxServerCard from '@/components/tax-server/TaxServerCard'
import TaxNoticeSettingsCard from '@/components/tax-server/TaxNoticeSettingsCard'
import TaxServerSetupCard from '@/components/tax-server/TaxServerSetupCard'
import { Button, Dialog, Tabs } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { companyNameIn } from '@/lib/company-name'
import { useCan } from '@/lib/useCan'
import { COMPANY_SETTINGS_TABS, type CompanySettingsTabKey } from '@/lib/company-settings-tabs'
import { UnsavedChangesProvider, useGuardLinks, useUnsavedState } from '@/lib/useUnsavedChanges'
import type { ModuleOverrides } from '@/lib/modules'
import type { TranslationKey } from '@/lib/translations'

/**
 * A company's settings, one tab per category (ATTENDANCE_PLAN.md §5.1). The
 * tabs come from lib/company-settings-tabs.ts; the open one is in the URL
 * (?tab=payroll), so a link or a reload lands on it. Leaving a tab, or the
 * page by a link or a reload, with unsaved edits asks first.
 *
 * One set of tabs, two entry points (§5.2): the Super Admin's, from the
 * company list, with every tab; and a company's own, at /dashboard/settings,
 * with the tabs the Super Admin shows it. The server decides both.
 *
 * On the building blocks (UI_PLAN.md §5 step 5, company settings part 1):
 * the building blocks' tabs, the cards in one column at a width that reads,
 * and leaving with unsaved edits asked in a dialog.
 */

export type CompanySettings = {
    id: string
    name: string
    /** Its name in Arabic, for the page's language (PR 409). */
    nameAr?: string | null
    autoVerifyLocation: boolean
    /** Notifications on its people's own devices (LATER_CHANGES_PLAN.md §7.76). */
    deviceNoticesOn?: boolean
    deviceNoticesOffered?: boolean
    /** Cash advances' switches, and what's held (CLIENTS_PLAN.md §7.6). */
    cashAdvancesAllowed?: boolean
    cashAdvancesOn?: boolean
    cashAdvancesForPurposes?: boolean
    cashAdvancesHeld?: number
    cashAdvancesForHeld?: number
    /**
     * Cost names only from the saved list (CLIENTS_PLAN.md §6.9): offered to
     * a company with the Costs module, with how many names its list holds.
     */
    costNamesFromListOnly?: boolean
    costNamesOffered?: boolean
    costNamesSaved?: number
    /**
     * The high-risk confirmation (ROLES_PLAN.md §6.15): the company's own
     * switch, and whether the system's is on, which it counts under.
     */
    confirmHighRisk?: boolean
    confirmHighRiskForAll?: boolean
    /**
     * Whether the company sets its own fingerprint terminals up, and, for the
     * Super Admin, whether it holds the Terminals add-on, so has any to set
     * up (ATTENDANCE_PLAN.md §17.10).
     */
    terminalsSetupByCompany?: boolean
    terminalsOffered?: boolean
    /** Whether its terminals may send their scans straight to Nizmo (ATTENDANCE_PLAN.md §17.8, PR 295). */
    terminalsDirectAllowed?: boolean
    /** Whether the company sets its own tax server up (TAX_SERVER_PLAN.md). */
    taxServerSetupByCompany?: boolean
    /** Whether each person sees what's left of their own permission hours (LATER_CHANGES_PLAN.md §7.18). */
    permissionLeftShown?: boolean
    taskCheckInsCount?: boolean
    ratingDetailsShown?: boolean
    taskRatingOptional?: boolean
    obligationRatingOptional?: boolean
    employeeAppraisal?: boolean
    appraisalTopForEveryone?: boolean
    mayShareAppraisal?: boolean
    companyReportsOn?: boolean
    /** Ask for receipts, and from what amount in EGP (LATER_CHANGES_PLAN.md §7.25). */
    clientExpenseCorrections?: boolean
    receiptsAsked?: boolean
    receiptFrom?: number
    reimbursementMethods?: PayBackWay[]
    reimbursementPayrollAvailable?: boolean
    moduleLabels: unknown
    moduleIcons: unknown
    logoUrl: string | null
    /** The company's own brand colour, null for the default (UI_PLAN.md §4.6). */
    brandColour?: string | null
    /** The system's default, which "Use the default" goes back to. */
    defaultBrandColour?: string
    payrollDay: number
    /** Payday's choices and when payroll closes (LATER_CHANGES_PLAN.md §7.10, PR 430). */
    paydayLastDay?: boolean
    paydayNextMonth?: boolean
    paydayMove?: 'BEFORE' | 'AFTER'
    payrollCloseDay?: number | null
    payslipsVisible: boolean
    timezone: string
    debtRecoveryPercent: number
    adminSettingsEnabled?: boolean
    adminSettingsTabs?: string[]
}

export default function CompanySettingsTabs({ company, onSaved, tabs: shown, readOnly = false, superAdmin }: {
    company: CompanySettings
    /** What a tab saved, merged into the page's copy without asking the server again. */
    onSaved: (next: Partial<CompanySettings>) => void
    /** The tabs this viewer sees, as the server says. */
    tabs: readonly CompanySettingsTabKey[]
    /** Holds settings.view without settings.edit. */
    readOnly?: boolean
    superAdmin: boolean
}) {
    const { t, locale } = useLanguage()
    const router = useRouter()
    const pathname = usePathname()
    const searchParams = useSearchParams()
    const { dirty, setDirty } = useUnsavedState()
    // Where unsaved edits were about to be left for: another tab, a page, or
    // a card's own way out (the Roles tab's Preview).
    const [leavingFor, setLeavingFor] = useState<{ tab: CompanySettingsTabKey } | { href: string } | { go: () => void } | null>(null)
    useGuardLinks(dirty, href => setLeavingFor({ href }))

    const tabs = COMPANY_SETTINGS_TABS.filter(x => shown.includes(x.key))
    // A row of tabs holding one says nothing a heading doesn't: a company
    // that shows its people General alone just has its cards (company
    // settings part 1).
    const tabbed = tabs.length > 1
    const asked = searchParams.get('tab')
    const tab: CompanySettingsTabKey | undefined = tabs.find(x => x.key === asked)?.key ?? tabs[0]?.key

    const open = (next: CompanySettingsTabKey) => {
        const query = new URLSearchParams(searchParams.toString())
        query.set('tab', next)
        router.replace(`${pathname}?${query.toString()}`, { scroll: false })
    }
    const choose = (next: CompanySettingsTabKey) => {
        if (next === tab) return
        if (dirty) setLeavingFor({ tab: next })
        else open(next)
    }

    const companyId = company.id
    // The Client portal tab's two parts, each its own permission's: one may hold either alone.
    const { can } = useCan()
    const showMessages = superAdmin || can('client_messages.manage')
    const showServer = superAdmin || (company.taxServerSetupByCompany === true && can('tax.manage_server'))
    const leave = () => {
        const next = leavingFor
        setLeavingFor(null)
        if (!next) return
        // A card's own way out keeps the edits guarded until it
        // has gone: it may wait on the server, or fail and stay,
        // with the edits still on screen (review on #49).
        if ('go' in next) return next.go()
        setDirty(false)
        if ('tab' in next) open(next.tab)
        else router.push(next.href)
    }
    return (
        <>
            {tab && tabbed && <Tabs
                label={t('company_settings_title')}
                idPrefix="settings-tab"
                value={tab}
                onChange={choose}
                items={tabs.map(x => ({ value: x.key, label: t(x.labelKey as TranslationKey), controls: 'settings-panel' }))}
            />}

            <div role={tabbed ? 'tabpanel' : undefined} id="settings-panel" className="ui-tab-panel ui-settings" aria-labelledby={tab && tabbed ? `settings-tab-${tab}` : undefined}>
            <UnsavedChangesProvider onChange={setDirty} onLeave={go => setLeavingFor({ go })}>
                {(tab === 'tasks' || tab === 'obligations') && <OptionalRatingCard
                    key={`${companyId}-${tab}`} companyId={companyId} tab={tab}
                    on={!!(tab === 'tasks' ? company.taskRatingOptional : company.obligationRatingOptional)}
                    readOnly={readOnly} onSaved={onSaved} />}
                {tab === 'general' && (
                    <>
                        <CompanyGeneralCard companyId={companyId} autoVerifyLocation={company.autoVerifyLocation} onSaved={onSaved} readOnly={readOnly} />
                        {company.deviceNoticesOffered && <CompanyDeviceNoticesCard companyId={companyId} on={!!company.deviceNoticesOn} onSaved={onSaved} readOnly={readOnly} />}
                        {/* The company's Admin sees them once the Super Admin allows them. */}
                        {(superAdmin || company.cashAdvancesAllowed) && (
                            <CashAdvancesCard
                                companyId={companyId}
                                allowed={!!company.cashAdvancesAllowed}
                                on={company.cashAdvancesOn ?? true}
                                forPurposes={!!company.cashAdvancesForPurposes}
                                held={company.cashAdvancesHeld ?? 0}
                                heldForPurposes={company.cashAdvancesForHeld ?? 0}
                                superAdmin={superAdmin}
                                readOnly={readOnly}
                                onSaved={onSaved}
                            />
                        )}
                        {company.costNamesOffered && (
                            <CostNamesCard
                                companyId={companyId}
                                on={!!company.costNamesFromListOnly}
                                saved={company.costNamesSaved ?? 0}
                                superAdmin={superAdmin}
                                readOnly={readOnly}
                                onSaved={onSaved}
                            />
                        )}
                        <HighRiskCard
                            companyId={companyId}
                            on={company.confirmHighRisk ?? true}
                            offForAll={company.confirmHighRiskForAll === false}
                            readOnly={readOnly}
                            superAdmin={superAdmin}
                            onSaved={onSaved}
                        />
                        {/* What people see of their own ratings (LATER_CHANGES_PLAN.md §7.6). */}
                        <RatingsShownCard companyId={companyId} detailsShown={company.ratingDetailsShown !== false} readOnly={readOnly} onSaved={onSaved} />
                        <AppraisalSettingsCard key={companyId} companyId={companyId} enabled={!!company.employeeAppraisal}
                            shared={!!company.appraisalTopForEveryone} mayShare={!!company.mayShareAppraisal} readOnly={readOnly} onSaved={onSaved} />
                        {/* Its owners' reports (LATER_CHANGES_PLAN.md §7.73). */}
                        <CompanyReportsSettingsCard companyId={companyId} on={!!company.companyReportsOn} readOnly={readOnly} onSaved={onSaved} />
                        {/* Ask for receipts, for a company with Costs (LATER_CHANGES_PLAN.md §7.25). */}
                        {company.costNamesOffered && <ClientExpenseCorrectionsCard companyId={companyId} enabled={!!company.clientExpenseCorrections} readOnly={readOnly} onSaved={onSaved} />}
                        {company.costNamesOffered && <ReceiptsAskedCard companyId={companyId} asked={!!company.receiptsAsked} from={company.receiptFrom ?? 0} readOnly={readOnly} onSaved={onSaved} />}
                        {company.costNamesOffered && <ReimbursementMethodsCard key={companyId}
                            companyId={companyId} configured={company.reimbursementMethods ?? []}
                            custody={!!company.cashAdvancesAllowed && company.cashAdvancesOn !== false}
                            payslip={!!company.reimbursementPayrollAvailable} readOnly={readOnly} onSaved={onSaved}
                        />}
                    </>
                )}

                {tab === 'branding' && (
                    <>
                        <CompanyLogoCard
                            companyId={companyId}
                            companyName={companyNameIn(locale, company)}
                            logoUrl={company.logoUrl}
                            onChanged={(logoUrl: string | null) => onSaved({ logoUrl })}
                            readOnly={readOnly}
                        />
                        <BrandColourCard
                            saved={company.brandColour ?? null}
                            defaultColour={company.defaultBrandColour}
                            hint={t('brand_colour_company_hint')}
                            readOnly={readOnly}
                            onSave={async brandColour => {
                                const res = await fetch('/api/company-settings', {
                                    method: 'PUT',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ companyId, tab: 'branding', brandColour }),
                                }).catch(() => null)
                                if (!res?.ok) return false
                                onSaved({ brandColour })
                                return true
                            }}
                        />
                    </>
                )}

                {tab === 'payroll' && (
                    <>
                    <CompanyPayrollCard
                        companyId={companyId}
                        payrollDay={company.payrollDay}
                        paydayLastDay={company.paydayLastDay}
                        paydayNextMonth={company.paydayNextMonth}
                        paydayMove={company.paydayMove}
                        payrollCloseDay={company.payrollCloseDay}
                        payslipsVisible={company.payslipsVisible}
                        timezone={company.timezone}
                        debtRecoveryPercent={company.debtRecoveryPercent}
                        onSaved={onSaved}
                        readOnly={readOnly}
                        debtRecoveryEditable={superAdmin}
                    />
                    {/* Income tax, social insurance and its own (LATER_CHANGES_PLAN.md §7.12, PR 440). */}
                    <CompanyDeductionsCard companyId={companyId} readOnly={readOnly} />
                    {/* The rules a salary advance follows (LATER_CHANGES_PLAN.md §7.5, step 2). */}
                    <CompanySalaryAdvancesCard companyId={companyId} readOnly={readOnly} />
                    </>
                )}

                {/* Schedules, seasonal hours, who works which, and holidays
                    (ATTENDANCE_PLAN.md §7). Saves each change as it is made.
                    The Super Admin's switches go above them: who sets the
                    company's fingerprint terminals up (§17.10), and whether
                    they may send their scans straight to Nizmo (§17.8). */}
                {tab === 'attendance' && (
                    <CompanyAttendanceCard
                        companyId={companyId}
                        readOnly={readOnly}
                        terminalsSetup={superAdmin && company.terminalsOffered && (
                            <>
                                <TerminalsSetupCard companyId={companyId} on={!!company.terminalsSetupByCompany} onSaved={onSaved} />
                                <TerminalsDirectCard companyId={companyId} on={!!company.terminalsDirectAllowed} onSaved={onSaved} />
                            </>
                        )}
                        permissionLeft={<PermissionLeftCard companyId={companyId} on={company.permissionLeftShown !== false} readOnly={readOnly} onSaved={onSaved} />}
                        taskCheckIns={<TaskCheckInsCard companyId={companyId} on={company.taskCheckInsCount === true} readOnly={readOnly} onSaved={onSaved} />}
                    />
                )}

                {/* Who may do what here (ROLES_PLAN.md §6.2). */}
                {tab === 'roles' && <CompanyRolesCard companyId={companyId} />}

                {/* The company's copy of the client messages on WhatsApp
                    (CLIENT_PORTAL_PLAN.md §7.1, PR 349): for whoever holds
                    client_messages.manage, which lets them change it, so
                    settings.edit's read-only says nothing here. And the office's
                    tax server (TAX_SERVER_PLAN.md), for whoever sets it up,
                    under the Super Admin's switch that lets the company. */}
                {tab === 'client_portal' && <>
                    {showMessages && <TaxSourceCard companyId={companyId} superAdmin={superAdmin} />}
                    {superAdmin && <TaxServerSetupCard companyId={companyId} on={company.taxServerSetupByCompany === true} onSaved={onSaved} />}
                    {showServer && <TaxServerCard companyId={companyId} superAdmin={superAdmin} />}
                    {showMessages && <>
                        <CompanyMessagesCard companyId={companyId} superAdmin={superAdmin} />
                        <TaxEmailsCard companyId={companyId} superAdmin={superAdmin} />
                        <TaxEmailsCard companyId={companyId} superAdmin={superAdmin} security />
                    </>}
                </>}

                {/* What reaches clients from the Tax Authority by itself (TAX_SERVER_PLAN.md §5). */}
                {tab === 'notifications' && <TaxNoticeSettingsCard companyId={companyId} superAdmin={superAdmin} />}

                {/* Replaces the Clients-only rename this screen used to
                    carry: every module can be renamed now, and Clients is
                    just one of the nine. */}
                {tab === 'modules' && (
                    <CompanyModulesCard
                        companyId={companyId}
                        moduleLabels={company.moduleLabels}
                        moduleIcons={company.moduleIcons}
                        onSaved={(labels: ModuleOverrides | null, icons: ModuleOverrides | null) =>
                            onSaved({ moduleLabels: labels, moduleIcons: icons })
                        }
                    />
                )}

                {tab === 'access' && (
                    <CompanySettingsAccessCard
                        companyId={companyId}
                        enabled={!!company.adminSettingsEnabled}
                        tabs={company.adminSettingsTabs ?? []}
                        onSaved={onSaved}
                    />
                )}
            </UnsavedChangesProvider>
            </div>

            <Dialog
                open={!!leavingFor}
                onClose={() => setLeavingFor(null)}
                title={t('settings_unsaved_title')}
                actions={<>
                    <Button onClick={() => setLeavingFor(null)}>{t('cancel')}</Button>
                    <Button variant="danger" onClick={leave}>{t('settings_unsaved_discard')}</Button>
                </>}
            >
                <p>{t('settings_unsaved_message')}</p>
            </Dialog>
        </>
    )
}

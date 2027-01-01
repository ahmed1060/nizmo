import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { teamRefusalResponse } from "@/lib/team-handoff-response"
import { EmploymentService } from "@/lib/services/employment.service"
import { SettlementService } from "@/lib/services/settlement.service"
import { verifyResourceAccess, personTarget } from "@/lib/security"
import { can } from "@/lib/permissions/can"
import { toMajor, toMinor } from "@/lib/payroll"
import { calendarMonth } from "@/lib/time"
import { prisma } from "@/lib/prisma"
import { RoleAssignmentService } from "@/lib/services/role-assignment.service"
import { adminRefusal } from "@/lib/role-errors"
import { assertStepUp } from "@/lib/step-up"

/**
 * Ending a contract, and seeing what it would settle at first.
 *
 * GET previews, POST commits. They are the same calculation over the same
 * date, which is the point: an admin should never be told one figure on the
 * confirmation screen and have a different one recorded.
 *
 * Its refusals carry their codes, so the profile says them in the reader's
 * language, under the date where they're about it (a person's profile, part
 * 5, PR 195).
 */

/** Preview: what ending on `lastWorkingDay` would settle at, plus this month's timeline. */
export const GET = withStandardHandler(async (req, session, _json, { params }) => {
    const userId = params.id
    const { searchParams } = new URL(req.url)
    const lastWorkingDay = searchParams.get('lastWorkingDay')
    // What happens to what's left of their salary advances, as picked so far (§7.5, step 5b).
    const advances = searchParams.get('salaryAdvances')
    const salaryAdvances = advances === 'TAKE' || advances === 'KEEP' ? advances : null

    // The employment record is the HR record, seen by those who edit people —
    // not employees.view, which a Team Leader holds for their team. Asking for
    // a settlement preview is the first step of ending a contract.
    const needed = lastWorkingDay ? "employees.end_contract" : "employees.edit"
    if (!can(session.user, needed)) return ApiResponse.forbidden("Managers only")
    // employees.edit may be held for a team: it reaches that team.
    const person = await personTarget(userId)
    if (!person || !can(session.user, needed, person)) return ApiResponse.forbidden("Access denied")
    if (!(await verifyResourceAccess(session, userId, 'USER'))) return ApiResponse.forbidden("Access denied")

    const now = new Date()
    const { year, month } = calendarMonth(now)

    const [history, timeline] = await Promise.all([
        EmploymentService.history(userId),
        EmploymentService.timelineForMonth(userId, year, month),
    ])

    if (!lastWorkingDay) {
        return ApiResponse.success({ history, timeline, preview: null })
    }

    try {
        const preview = await SettlementService.preview(userId, lastWorkingDay, salaryAdvances)
        // Where the company's package has no Payroll there's no settlement:
        // what they still hold of a cash advance, which stays on it, is all
        // there is to say (DESIGN.md §5.5, Dialog).
        if (!preview.settles) {
            return ApiResponse.success({ history, timeline, preview: {
                settles: false, cashAdvanceHeld: toMajor(preview.cashAdvanceHeldMinor),
                ...(preview.waitingExpenses > 0 && { waitingExpenses: preview.waitingExpenses }),
            } })
        }
        return ApiResponse.success({
            history,
            timeline,
            preview: {
                ...preview,
                // Major units for display. The calculation stays in minor units
                // all the way to here so the rounding happens once, where it is
                // written down.
                earned: toMajor(preview.earnedMinor),
                paid: toMajor(preview.paidMinor),
                attendance: toMajor(preview.attendanceMinor),
                net: toMajor(preview.netMinor),
                expenseReimbursement: toMajor(preview.expenseReimbursementMinor ?? 0),
                // Custody the company owes them, paid with it (LATER_CHANGES_PLAN.md §7.42).
                custodyOwed: toMajor(preview.custodyOwedMinor ?? 0),
                // The month's bonuses and deductions, as its payslip would take them (§7.47).
                adjustments: preview.adjustments.map(a => ({ type: a.type, reason: a.reason, days: a.days, amount: toMajor(a.amountMinor), ...(a.leave ? { leave: a.leave } : {}) })),
                // What that month's payslip already carried as a debt, given back (§7.48).
                carried: toMajor(preview.carriedMinor),
                debtsOutstanding: toMajor(preview.debtsOutstandingMinor),
                debtRecovered: toMajor(preview.debtRecoveredMinor),
                cashAdvanceHeld: toMajor(preview.cashAdvanceHeldMinor),
                payable: toMajor(preview.payableMinor),
                // Each payroll deduction it takes, named as on a payslip (§7.12, step 9c).
                payrollDeductions: preview.payrollDeductions.map(l => ({ source: l.source, label: l.label, amount: toMajor(l.amountMinor) })),
                // What's left of their salary advances, what it takes as picked, and what stays owed (§7.5, step 5b).
                salaryAdvances: {
                    way: preview.salaryAdvances.way,
                    left: toMajor(preview.salaryAdvances.leftMinor),
                    taken: toMajor(preview.salaryAdvances.takenMinor),
                    owed: toMajor(preview.salaryAdvances.owedMinor),
                },
            },
        })
    } catch (error: any) {
        const message = error?.message ?? ""
        // Both are real answers rather than crashes: a date this system cannot
        // read, or a person with no salary history covering the month they
        // would leave in.
        if (/Not a date/.test(message)) {
            return ApiResponse.refused(400, "lastWorkingDay must be YYYY-MM-DD", "NOT_A_DATE")
        }
        if (/No salary in effect/.test(message)) {
            return ApiResponse.refused(400, message, "NO_SALARY")
        }
        // A last working day after payroll closed and not over yet: its attendance
        // isn't known until it is (LATER_CHANGES_PLAN.md §7.10, review on PR 430).
        if (message === "ATTENDANCE_NOT_OVER") {
            return ApiResponse.refused(400, "The last working day isn't over yet", "ATTENDANCE_NOT_OVER")
        }
        // Or one of those days still waits on a decision (Codex review on PR 430).
        if (message === "ATTENDANCE_PENDING") {
            return ApiResponse.refused(400, "Attendance after payroll closed still waits on a decision", "ATTENDANCE_PENDING")
        }
        throw error
    }
})

/** Commit: end the contract, or reinstate somebody whose contract was ended. */
export const POST = withStandardHandler(async (req, session, json, { params }) => {
    const userId = params.id
    if (!can(session.user, "employees.end_contract")) return ApiResponse.forbidden("Managers only")
    if (!(await verifyResourceAccess(session, userId, 'USER'))) return ApiResponse.forbidden("Access denied")
    if (userId === session.user.id) return ApiResponse.badRequest("You cannot end your own contract")
    // Only the Super Admin ends, or restores, an Admin's contract.
    const target = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
    if (!target) return ApiResponse.notFound("User not found")
    try {
        RoleAssignmentService.onlySuperAdminActsOnAdmins(session.user, target)
    } catch (error) {
        const refusal = adminRefusal(error)
        if (refusal) return refusal
        throw error
    }
    // A high-risk action: confirmed with a code within the hour (ROLES_PLAN.md §6.15).
    await assertStepUp(session, "employees.end_contract")

    const { action, lastWorkingDay, reason } = json ?? {}
    // Three states, as everywhere in team assignment: absent means nobody has
    // said where a leader's team goes yet, null means leave them unassigned,
    // an id means move them there.
    const reassignReportsTo = json && typeof json === 'object' && 'reassignReportsTo' in json ? json.reassignReportsTo : undefined
    if (reassignReportsTo !== undefined && reassignReportsTo !== null && (typeof reassignReportsTo !== 'string' || !reassignReportsTo)) {
        return ApiResponse.badRequest("reassignReportsTo must be a team leader's id or null")
    }

    if (action === 'REINSTATE') {
        const event = await EmploymentService.reinstate({ userId, reason: typeof reason === 'string' ? reason : undefined }, session.user)
        return ApiResponse.success({ event })
    }

    if (action !== 'END_CONTRACT') return ApiResponse.badRequest("Unknown action")
    if (typeof lastWorkingDay !== 'string') return ApiResponse.badRequest("lastWorkingDay is required")

    // P5 shipped the preview and said plainly that the refusal had to wait for
    // a table to persist a settlement into. This is that refusal: there is no
    // path here that ends a contract without producing the statement, because
    // both happen in one transaction or neither does. Where the company's
    // package has no Payroll, there's no statement to produce, and the ending
    // is recorded alone (SettlementService.settleAndEnd).
    try {
        const { event, settlement, debt, preview } = await SettlementService.settleAndEnd({
            userId,
            lastWorkingDay,
            reason: typeof reason === 'string' ? reason : undefined,
            createdById: session.user.id,
            actorRole: session.user.role,
            actorName: session.user.name,
            reassignReportsTo,
            // What happens to what's left of their salary advances (§7.5, step 5b), checked by the service.
            salaryAdvances: typeof json?.salaryAdvances === 'string' && json.salaryAdvances.length <= 10 ? json.salaryAdvances : null,
            // And what's left of them as End contract showed it, compared as it's recorded (Codex review on PR 455).
            salaryAdvancesLeft: typeof json?.salaryAdvancesLeft === 'number' && Number.isFinite(json.salaryAdvancesLeft) && json.salaryAdvancesLeft >= 0 ? toMinor(json.salaryAdvancesLeft) : null,
            // What its payroll deductions came to as End contract showed them, compared as they're read (§7.12, step 9c).
            payrollDeductionsShown: typeof json?.payrollDeductionsShown === 'number' && Number.isFinite(json.payrollDeductionsShown) && json.payrollDeductionsShown >= 0 ? toMinor(json.payrollDeductionsShown) : null,
            ...(typeof json?.expenseSnapshot === 'string' && { expenseSnapshot: json.expenseSnapshot }),
            // The custody the company owes them as End contract showed it, compared as it's paid (§7.42).
            custodyOwedShown: typeof json?.custodyOwedShown === 'number' && Number.isFinite(json.custodyOwedShown) && json.custodyOwedShown >= 0 ? toMinor(json.custodyOwedShown) : null,
            // What the month's bonuses and deductions came to as End contract showed them, compared as they're read (§7.47).
            adjustmentsShown: typeof json?.adjustmentsShown === 'number' && Number.isFinite(json.adjustmentsShown) ? toMinor(json.adjustmentsShown) : null,
            // The days worked as End contract showed them, suspended days taken out of pay left out (§7.71).
            daysWorkedShown: typeof json?.daysWorkedShown === 'number' && Number.isFinite(json.daysWorkedShown) ? json.daysWorkedShown : null,
        })

        return ApiResponse.success({
            event,
            settlement,
            debtId: debt?.id ?? null,
            // record() archives straight away when the date has already arrived,
            // and leaves the status alone when it has not — the nightly job
            // applies it at the local day boundary. Saying which happened keeps
            // the screen honest about whether this person can still sign in.
            archivedNow: preview.endsAt.getTime() <= Date.now(),
        })
    } catch (error: any) {
        const message = error?.message ?? ""
        // A leader with a team is asked where it goes first — the same
        // refusal, with the same names, as the edit form gets.
        const teamRefusal = teamRefusalResponse(error)
        if (teamRefusal) return teamRefusal
        // The company's last Admin at work, with its code, as a role's is.
        const refusal = adminRefusal(error)
        if (refusal) return refusal
        if (/Not a date/.test(message)) {
            return ApiResponse.refused(400, "lastWorkingDay must be YYYY-MM-DD", "NOT_A_DATE")
        }
        if (/No salary in effect/.test(message)) {
            return ApiResponse.refused(400, message, "NO_SALARY")
        }
        // A last working day after payroll closed and not over yet: its attendance
        // isn't known until it is (LATER_CHANGES_PLAN.md §7.10, review on PR 430).
        if (message === "ATTENDANCE_NOT_OVER") {
            return ApiResponse.refused(400, "The last working day isn't over yet", "ATTENDANCE_NOT_OVER")
        }
        // Or one of those days still waits on a decision (Codex review on PR 430).
        if (message === "ATTENDANCE_PENDING") {
            return ApiResponse.refused(400, "Attendance after payroll closed still waits on a decision", "ATTENDANCE_PENDING")
        }
        // When payroll closes changed while the settlement was worked out: what it counted is out of date.
        if (message === "PAYROLL_PERIOD_CHANGED") {
            return ApiResponse.refused(409, "When payroll closes changed while this was worked out. Try again.", "PAYROLL_PERIOD_CHANGED")
        }
        // Or their attendance after it, read again under the months' locks (Codex review on PR 430).
        if (message === "ATTENDANCE_CHANGED") {
            return ApiResponse.refused(409, "Their attendance after payroll closed changed while this was worked out. Try again.", "ATTENDANCE_CHANGED")
        }
        // What's left of their salary advances, never assumed (§7.5, step 5b).
        if (message === "SALARY_ADVANCES_UNANSWERED") {
            return ApiResponse.refused(400, "Say what happens to what's left of their salary advances.", "SALARY_ADVANCES_UNANSWERED")
        }
        // Or they changed while it was worked out: an installment taken, or one settled.
        if (message === "SALARY_ADVANCES_CHANGED") {
            return ApiResponse.refused(409, "Their salary advances changed while this was worked out. Try again.", "SALARY_ADVANCES_CHANGED")
        }
        // Their payroll deductions changed while it was worked out (§7.12, step 9c).
        if (message === "PAYROLL_DEDUCTIONS_CHANGED") {
            return ApiResponse.refused(409, "The payroll deductions changed while this was worked out. Try again.", "PAYROLL_DEDUCTIONS_CHANGED")
        }
        if (message === "SETTLEMENT_EXPENSES_WAITING") {
            return ApiResponse.refused(409, "Their pending expenses must be decided before ending the contract.", message)
        }
        // Or the month's bonuses and deductions (§7.47).
        if (message === "SETTLEMENT_ADJUSTMENTS_CHANGED") {
            return ApiResponse.refused(409, "Their bonuses or deductions for the month changed while this was worked out. Try again.", message)
        }
        // Or whether their suspended days come out of pay (§7.71).
        if (message === "SETTLEMENT_DAYS_CHANGED") {
            return ApiResponse.refused(409, "The days they're paid for changed while this was worked out. Try again.", message)
        }
        // Or what the month paid them: its payment was rolled back, or recorded (§7.85).
        if (message === "SETTLEMENT_PAID_CHANGED") {
            return ApiResponse.refused(409, "Whether the month's payroll was paid changed while this was worked out. Try again.", message)
        }
        if (message === "SETTLEMENT_EXPENSES_CHANGED") {
            return ApiResponse.refused(409, "Their expense reimbursements changed while this was worked out. Try again.", message)
        }
        if (message === "USER_HAS_NO_COMPANY") {
            return ApiResponse.refused(400, "This account belongs to no company, so there is nobody to settle with.", "USER_HAS_NO_COMPANY")
        }
        throw error
    }
})

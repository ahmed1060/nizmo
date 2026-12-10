import { prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { isDateString, spanOf, toDateString } from "@/lib/attendance/calendar"
import { policyBodySchema, policyProblem, type PolicyBody, type PolicyVersion } from "@/lib/attendance/policy"
import { AttendanceCalendarService, serialize } from "./attendance-calendar.service"
import { AuditLogService } from "./audit-log.service"
import { recomputeAfter } from "./attendance-recompute"

/**
 * A company's attendance policy, version by version (ATTENDANCE_PLAN.md §6.1),
 * and the templates it can start from (§6.8). Access is the caller's: the
 * company's Attendance settings tab for the policy, the Super Admin for
 * templates.
 *
 * The rule the calendar keeps applies here too: nothing changes inside a
 * month whose payroll is approved or paid, counting every month a version
 * governs up to the next one, not just the month it starts in.
 */

/** The dates of a company's other versions, read under the company's policy lock. */
async function otherDates(tx: Prisma.TransactionClient, companyId: string, except: string) {
    await serialize(tx, `policy:${companyId}`)
    const rows = await tx.attendancePolicy.findMany({ where: { companyId }, select: { effectiveFrom: true } })
    return rows.map(r => toDateString(r.effectiveFrom)).filter(d => d !== except)
}

const DATE_ONLY = (date: string) => new Date(`${date}T00:00:00Z`)

function fail(code: string): never {
    throw new Error(code)
}

/** A stored body read back through the schema, so a hand-edited row cannot reach the engine malformed. */
function parseBody(body: unknown): PolicyBody {
    const parsed = policyBodySchema.safeParse(body)
    if (!parsed.success) fail("POLICY_INVALID")
    return parsed.data
}

/** A policy body as the editor sent it, checked in full; a refusal code otherwise. */
export function checkBody(body: unknown): PolicyBody {
    const parsed = policyBodySchema.safeParse(body)
    if (!parsed.success) fail("POLICY_INVALID")
    const problem = policyProblem(parsed.data)
    if (problem) fail(problem)
    return { ...parsed.data, workWeek: [...new Set(parsed.data.workWeek)].sort() }
}

async function actorOf(tx: Prisma.TransactionClient, actorId: string) {
    const superAdmin = await tx.superAdmin.findUnique({ where: { id: actorId }, select: { id: true } })
    return superAdmin ? { superAdminId: actorId } : { userId: actorId }
}

export class AttendancePolicyService {
    /** Every version, oldest first, each parsed. */
    static async versions(companyId: string, db: Prisma.TransactionClient = prisma): Promise<(PolicyVersion & { appliedTemplateId: string | null; createdAt: Date })[]> {
        const rows = await db.attendancePolicy.findMany({ where: { companyId }, orderBy: { effectiveFrom: "asc" } })
        return rows.map(r => ({
            id: r.id,
            effectiveFrom: toDateString(r.effectiveFrom),
            body: parseBody(r.body),
            appliedTemplateId: r.appliedTemplateId,
            createdAt: r.createdAt,
        }))
    }

    /**
     * Saves a change from a date. The change saved last wins from its date on
     * (LATER_CHANGES_PLAN.md §7.41): it replaces the version on that date and
     * every later one, while no day from that date is in an approved or paid
     * payroll month.
     */
    static async saveVersion(
        companyId: string,
        input: { effectiveFrom: string; body: unknown; appliedTemplateId?: string | null },
        actorId: string,
    ) {
        if (!isDateString(input.effectiveFrom)) fail("INVALID_DATE")
        const body = checkBody(input.body)
        // Face verification may be offered only once the system is on (or paused,
        // which keeps enrolments) and the company has confirmed its legal readiness (§10.4).
        if (body.faceVerificationAvailable) {
            const [settings, company] = await Promise.all([
                prisma.systemSettings.findUnique({ where: { id: "default" }, select: { faceVerification: true } }),
                prisma.company.findUnique({ where: { id: companyId }, select: { faceLegalConfirmedAt: true } }),
            ])
            if ((settings?.faceVerification ?? "OFF") === "OFF" || !company?.faceLegalConfirmedAt) fail("FACE_NOT_ALLOWED")
            // Imported here: the face service reads policies through this one.
            const { FaceVerificationService } = await import("./face-verification.service")
            if (!(await FaceVerificationService.hasMobileApp(companyId))) fail("FACE_NOT_ALLOWED")
        }
        const out = await prisma.$transaction(async tx => {
            // Payroll approval holds this row FOR SHARE while it rebuilds and
            // freezes attendance. Wait for that approval before checking the span.
            await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR NO KEY UPDATE`
            await serialize(tx, `policy:${companyId}`)
            // The change saved last wins from its date on (LATER_CHANGES_PLAN.md
            // §7.41): it replaces the version on that date and every later one,
            // so it governs from its date with no end, and all of that must be open.
            await AttendanceCalendarService.assertSpanUnlocked(companyId, { from: input.effectiveFrom, until: null }, tx)
            const key = { companyId_effectiveFrom: { companyId, effectiveFrom: DATE_ONLY(input.effectiveFrom) } }
            const existing = await tx.attendancePolicy.findUnique({ where: key })
            const template = input.appliedTemplateId
                ? await tx.policyTemplate.findUnique({ where: { id: input.appliedTemplateId }, select: { id: true, name: true } })
                : null
            if (input.appliedTemplateId && !template) fail("TEMPLATE_NOT_FOUND")
            const later = await tx.attendancePolicy.findMany({
                where: { companyId, effectiveFrom: { gt: DATE_ONLY(input.effectiveFrom) } }, orderBy: { effectiveFrom: "asc" },
            })
            const actor = await actorOf(tx, actorId)
            for (const gone of later) {
                await tx.attendancePolicy.delete({ where: { id: gone.id } })
                await AuditLogService.log("DELETE_ATTENDANCE_POLICY", "ATTENDANCE_POLICY", gone.id, {
                    tx, ...actor,
                    details: { companyId, effectiveFrom: toDateString(gone.effectiveFrom), replacedFrom: input.effectiveFrom, rules: gone.body as Prisma.InputJsonValue },
                })
            }
            const data = { body: body as Prisma.InputJsonValue, appliedTemplateId: template?.id ?? null, createdById: actorId }
            const saved = existing
                ? await tx.attendancePolicy.update({ where: key, data })
                : await tx.attendancePolicy.create({ data: { companyId, effectiveFrom: DATE_ONLY(input.effectiveFrom), ...data } })
            await AuditLogService.log(existing ? "UPDATE_ATTENDANCE_POLICY" : "CREATE_ATTENDANCE_POLICY", "ATTENDANCE_POLICY", saved.id, {
                tx, ...actor,
                details: {
                    companyId, effectiveFrom: input.effectiveFrom, ...(template ? { template: template.name } : {}),
                    ...(existing ? { before: existing.body as Prisma.InputJsonValue } : {}),
                    after: body as Prisma.InputJsonValue,
                    ...(later.length > 0 ? { replaced: later.map(v => toDateString(v.effectiveFrom)) } : {}),
                },
            })
            return { id: saved.id, effectiveFrom: input.effectiveFrom, body }
        }, { timeout: 150_000 }) // Payroll approval can hold the lock for up to 120 seconds.
        await recomputeAfter(companyId, input.effectiveFrom)
        return out
    }

    static async versionOf(versionId: string) {
        return prisma.attendancePolicy.findUnique({ where: { id: versionId }, select: { id: true, companyId: true, effectiveFrom: true } })
    }

    /** Withdraws a version payroll has not locked. Without any, days are measured but not priced. */
    static async deleteVersion(versionId: string, actorId: string) {
        const version = await this.versionOf(versionId) ?? fail("VERSION_NOT_FOUND")
        const effectiveFrom = toDateString(version.effectiveFrom)
        await prisma.$transaction(async tx => {
            // Withdrawing hands this version's span to the one before it.
            const dates = await otherDates(tx, version.companyId, effectiveFrom)
            await AttendanceCalendarService.assertSpanUnlocked(version.companyId, spanOf(dates, effectiveFrom), tx)
            await tx.attendancePolicy.delete({ where: { id: versionId } })
            await AuditLogService.log("DELETE_ATTENDANCE_POLICY", "ATTENDANCE_POLICY", versionId, {
                tx, ...(await actorOf(tx, actorId)), details: { companyId: version.companyId, effectiveFrom },
            })
        })
        await recomputeAfter(version.companyId, effectiveFrom)
    }

    // --- reaching payroll (§12, §20 Phase 1) -------------------------------------

    /**
     * The first month whose attendance reaches payroll, and the earliest it
     * may be set to: the month after the latest approved or paid payroll, so
     * no month already paid changes which side of the line it is on.
     */
    static async payrollFrom(companyId: string) {
        const [company, latest] = await Promise.all([
            prisma.company.findUnique({ where: { id: companyId }, select: { attendancePayrollFrom: true } }),
            prisma.payrollRun.findFirst({ where: { companyId, status: { in: ["APPROVED", "PAID"] } }, orderBy: [{ year: "desc" }, { month: "desc" }], select: { year: true, month: true } }),
        ])
        const earliest = latest ? (latest.month === 12 ? `${latest.year + 1}-01` : `${latest.year}-${String(latest.month + 1).padStart(2, "0")}`) : null
        return { from: company?.attendancePayrollFrom ? toDateString(company.attendancePayrollFrom).slice(0, 7) : null, earliest }
    }

    /** Sets or clears it. Null: attendance is measured and shown, and deducts nothing — the dry run. */
    static async setPayrollFrom(companyId: string, from: string | null, actorId: string) {
        if (from !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(from)) fail("INVALID_MONTH")
        await prisma.$transaction(async tx => {
            // The company row, locked first: an approval in progress holds it
            // (FOR SHARE) until it commits, so the check below sees that month
            // approved, and an approval starting now reads the new value.
            await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR UPDATE`
            const company = await tx.company.findUnique({ where: { id: companyId }, select: { attendancePayrollFrom: true } }) ?? fail("COMPANY_NOT_FOUND")
            const latest = await tx.payrollRun.findFirst({
                where: { companyId, status: { in: ["APPROVED", "PAID"] } }, orderBy: [{ year: "desc" }, { month: "desc" }], select: { year: true, month: true },
            })
            const paidThrough = latest ? `${latest.year}-${String(latest.month).padStart(2, "0")}` : null
            if (from !== null && paidThrough && from <= paidThrough) fail("ATTENDANCE_PAYROLL_MONTH_PAID")
            const before = company.attendancePayrollFrom ? toDateString(company.attendancePayrollFrom).slice(0, 7) : null
            if (before === from) return
            await tx.company.update({ where: { id: companyId }, data: { attendancePayrollFrom: from ? new Date(`${from}-01T00:00:00Z`) : null } })
            await AuditLogService.log("SET_ATTENDANCE_PAYROLL_FROM", "COMPANY", companyId, {
                tx, ...(await actorOf(tx, actorId)),
                details: { companyId, from: before === null ? { from: "none", to: from ?? "none" } : { from: before, to: from ?? "none" } },
            })
        })
        return this.payrollFrom(companyId)
    }

    // --- templates (§6.8) -----------------------------------------------------

    static async templates() {
        const rows = await prisma.policyTemplate.findMany({ orderBy: { name: "asc" } })
        return rows.map(t => ({ id: t.id, name: t.name, nameAr: t.nameAr, description: t.description, body: parseBody(t.body) }))
    }

    static async createTemplate(input: { name: string; nameAr?: string | null; description?: string | null; body: unknown }, superAdminId: string) {
        const name = input.name.trim()
        if (!name) fail("TEMPLATE_NAME_REQUIRED")
        const body = checkBody(input.body)
        if (await prisma.policyTemplate.findUnique({ where: { name } })) fail("TEMPLATE_NAME_TAKEN")
        const created = await prisma.policyTemplate.create({
            data: { name, nameAr: input.nameAr?.trim() || null, description: input.description?.trim() || null, body: body as Prisma.InputJsonValue },
        })
        await AuditLogService.log("CREATE_POLICY_TEMPLATE", "POLICY_TEMPLATE", created.id, { superAdminId, details: { name } })
        return { id: created.id, name, nameAr: created.nameAr, description: created.description, body }
    }

    /** A template edit changes no company: applying copied it (§6.8). */
    static async updateTemplate(id: string, input: { name: string; nameAr?: string | null; description?: string | null; body: unknown }, superAdminId: string) {
        const existing = await prisma.policyTemplate.findUnique({ where: { id } }) ?? fail("TEMPLATE_NOT_FOUND")
        const name = input.name.trim()
        if (!name) fail("TEMPLATE_NAME_REQUIRED")
        const body = checkBody(input.body)
        const clash = await prisma.policyTemplate.findUnique({ where: { name } })
        if (clash && clash.id !== id) fail("TEMPLATE_NAME_TAKEN")
        await prisma.policyTemplate.update({
            where: { id },
            data: { name, nameAr: input.nameAr?.trim() || null, description: input.description?.trim() || null, body: body as Prisma.InputJsonValue },
        })
        await AuditLogService.log("UPDATE_POLICY_TEMPLATE", "POLICY_TEMPLATE", id, {
            superAdminId, details: { name: existing.name === name ? name : { from: existing.name, to: name } },
        })
        return { id, name, body }
    }

    static async deleteTemplate(id: string, superAdminId: string) {
        const existing = await prisma.policyTemplate.findUnique({ where: { id } }) ?? fail("TEMPLATE_NOT_FOUND")
        await prisma.policyTemplate.delete({ where: { id } })
        await AuditLogService.log("DELETE_POLICY_TEMPLATE", "POLICY_TEMPLATE", id, { superAdminId, details: { name: existing.name } })
    }
}

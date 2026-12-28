import { prisma } from "@/lib/prisma"
import { companyReportEmail, monthReportEmail, monthSaysSomething, saysSomething, type ReportEmailFacts } from "@/lib/company-report-email"
import { personName } from "@/lib/names"
import { REPORT_NOTICE, reportNotice, type PutOut } from "@/lib/company-report-notice"
import { weekNeeds } from "@/lib/company-report-week"
import type { DueReport, ReportKind } from "@/lib/company-reports"
import type { WrittenEmail } from "@/lib/office-email"
import { sendOfficeEmail } from "@/lib/email"
import { resolveBundles, serializeAccess, type SerializedAccess } from "@/lib/features/bundles"
import { summarizeSubscription } from "@/lib/billing/summary"
import { defaultBrandColour } from "@/lib/page-brand-colour"
import { loadTranslations, type Locale } from "@/lib/translations"
import { CompanyReportService } from "./company-report.service"
import { monthReport } from "./company-report-month.service"
import { weekReport } from "./company-report-week.service"
import { NotificationService } from "./notification.service"
import { RoleService } from "./role.service"
import { SystemSettingsService } from "./system-settings.service"

/**
 * The daily job that puts the company reports out (LATER_CHANGES_PLAN.md
 * §7.73, PR 4): for each company with them on, on the day one is due, each
 * reader's copy, which is the red dot on Home's button, and its email. A week's
 * and a month's due the same day are a copy and an email each, and one
 * notice in the bell for both, which reaches their devices (PR 6).
 *
 * Nothing goes out while Nizmo is under maintenance, or for a company that's
 * banned or out of its subscription; the next work day is the second chance.
 */

type Sent = { reports: number; emails: number }

/** A person's, with what they may see as their session would have it. */
async function readersOf(companyId: string) {
    const ids = await CompanyReportService.readers(companyId)
    return prisma.user.findMany({
        where: { id: { in: ids } },
        select: {
            id: true, role: true, email: true, emailVerifiedAt: true, language: true, companyReportEmails: true,
            firstName: true, lastName: true, firstNameAr: true, lastNameAr: true,
        },
        orderBy: { id: "asc" },
    })
}
type Person = Awaited<ReturnType<typeof readersOf>>[number]
type Company = { id: string; name: string; nameAr: string | null; featureAccess: SerializedAccess }

/**
 * Whether the mail server is known not to have taken it, so it can be sent
 * again: it answered with an error, the sign-in failed, or it was never
 * reached. Anything else, such as a connection lost half way, may have
 * delivered it.
 */
function refusedOutright(error: unknown): boolean {
    const { message, code, responseCode, syscall } = (error ?? {}) as { message?: string; code?: string; responseCode?: number; syscall?: string }
    return message === "EMAIL_NOT_CONFIGURED" || typeof responseCode === "number"
        || ["EAUTH", "EDNS", "EENVELOPE"].includes(code ?? "") || ["connect", "getaddrinfo"].includes(syscall ?? "")
}

type Letter = Omit<ReportEmailFacts, "report">
/** A report worked out for its reader: how to write its email, and what the notice about it counts. */
type Written = { write: (letter: Letter) => WrittenEmail; counted: Omit<PutOut, "kind"> }

/** Null where it has nothing they may see. */
async function workOut(kind: ReportKind, reader: Parameters<typeof weekReport>[0], now: Date): Promise<Written | null> {
    if (kind === "MONTHLY") {
        const report = await monthReport(reader, now)
        return monthSaysSomething(report) ? { write: letter => monthReportEmail({ ...letter, report }), counted: { waiting: report.waiting ?? 0, late: null, needsThem: true } } : null
    }
    const report = await weekReport(reader, now)
    if (!saysSomething(report)) return null
    const { waiting, late, expiring } = weekNeeds(report)
    return { write: letter => companyReportEmail({ ...letter, report }), counted: { waiting, late, needsThem: waiting + late + expiring > 0 } }
}

type Email = { copyId: string; write: Written["write"] }
/** One worked out to go to a reader: new to them, or put out before with its email still to go. */
type Ready = { due: DueReport; isNew: boolean; report: Written }

const takesEmail = (person: Person) => person.companyReportEmails && person.emailVerifiedAt !== null

/** Works one out for its reader, or null where there's nothing left to do with it, or nothing in it for them. */
async function readyFor(company: Company, person: Person, due: DueReport, now: Date): Promise<Ready | null> {
    const before = await CompanyReportService.copyOf(company.id, person.id, due.kind, due.period.from)
    // The second chance is only for an email that hasn't gone.
    if (before && (before.emailClaimedAt || !takesEmail(person))) return null

    const { role, grants } = await RoleService.forToken(person.id)
    const report = await workOut(due.kind, { id: person.id, role: role ?? person.role, companyId: company.id, grants, featureAccess: company.featureAccess }, now)
    return report && { due, isNew: !before, report }
}

/**
 * Puts the new ones out to their reader with the one notice about them, all
 * or none of it: where the notice can't be written neither are the copies,
 * so the next run does both. Says how many were put out.
 */
async function putOut(company: Company, person: Person, ready: readonly Ready[]): Promise<number> {
    const isNew = ready.filter(r => r.isNew)
    if (!isNew.length) return 0
    return prisma.$transaction(async tx => {
        const kinds = await CompanyReportService.putOut(company.id, person.id, isNew.map(({ due }) => ({ kind: due.kind, periodStart: due.period.from })), tx)
        const notice = reportNotice(isNew.filter(({ due }) => kinds.includes(due.kind)).map(({ due, report }) => ({ kind: due.kind, ...report.counted })))
        if (notice) await NotificationService.notify(person.id, REPORT_NOTICE, notice.text, notice.relatedId, tx)
        return kinds.length
    })
}

/** Sends a copy's email, once. Says whether it went, and throws where it didn't. */
async function sendOne(company: Company, person: Person, { copyId, write }: Email, to: { origin: string; brand: string | null; sendBy: number }): Promise<boolean> {
    const language: Locale = person.language === "ar" ? "ar" : "en"
    const words = await loadTranslations(language)
    const email = write({ language, t: key => words[key], person, company, origin: to.origin, brand: to.brand })
    // Taken just before it's sent, so another run at the same time doesn't send it too.
    if (Date.now() >= to.sendBy) throw new Error("Out of time")
    if (!await CompanyReportService.claimEmail(copyId)) return false

    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("The mail server didn't answer in time")), to.sendBy - Date.now()) })
    try {
        const outcome = await Promise.race([sendOfficeEmail({
            to: { name: personName(person, language), address: person.email },
            fromName: email.fromName, replyTo: email.replyTo, subject: email.subject, text: email.text, html: email.html,
        }), late])
        // A demo address takes none: its copy stays taken, and isn't marked as sent.
        if (outcome !== "SENT") return false
    } catch (error) {
        if (refusedOutright(error)) await CompanyReportService.emailSettled(copyId, false)
        throw error
    } finally {
        clearTimeout(timer)
    }
    await CompanyReportService.emailSettled(copyId, true)
    return true
}

/**
 * Puts out what's due today. One that fails doesn't stop the others; once
 * they're done it throws, so System health says the job failed.
 */
export async function sendCompanyReports(origin: string, budgetMs = 45_000, now = new Date()): Promise<Sent> {
    const sent: Sent = { reports: 0, emails: 0 }
    // A preview reads the live data: it never writes to a real person.
    if (process.env.VERCEL_ENV === "preview") return sent
    if ((await SystemSettingsService.get()).maintenanceMode) return sent
    const sendBy = Date.now() + budgetMs

    const companies = await prisma.company.findMany({
        where: { companyReportsOn: true, isBanned: false },
        select: {
            id: true, name: true, nameAr: true, createdAt: true, trialPreset: true, trialExtensionDays: true,
            package: { select: { hasCompanyManagement: true, hasHR: true, hasAttendanceTerminals: true, hasAttendanceMobile: true, hasClientPortal: true } },
            payments: { where: { status: "PAID" }, orderBy: { endDate: "desc" }, take: 1, select: { endDate: true, graceExtensionHours: true } },
        },
        orderBy: { id: "asc" },
    })
    const brand = companies.length ? await defaultBrandColour() : null
    let failed = 0
    const couldNot = (what: string, error: unknown) => { failed++; console.error(`[company reports] ${what}`, error) }

    for (const { package: pack, createdAt, trialPreset, trialExtensionDays, payments, ...names } of companies) {
        try {
            if (summarizeSubscription({ createdAt, trialPreset, trialExtensionDays, payments }, now)?.state === "LOCKED") continue
            const due = await CompanyReportService.due(names.id, now)
            if (!due.length) continue
            const company: Company = { ...names, featureAccess: serializeAccess(resolveBundles(pack)) }
            const people = await readersOf(company.id)
            for (const person of people) {
                const ready: Ready[] = []
                for (const report of due) {
                    try {
                        if (Date.now() >= sendBy) throw new Error("Out of time")
                        const one = await readyFor(company, person, report, now)
                        if (one) ready.push(one)
                    } catch (error) {
                        couldNot(`user ${person.id}'s ${report.kind} couldn't be worked out`, error)
                    }
                }
                // Before the emails, so a mail server that's slow or down doesn't hold it.
                try {
                    sent.reports += await putOut(company, person, ready)
                } catch (error) {
                    couldNot(`user ${person.id}'s couldn't be put out`, error)
                }
                if (!takesEmail(person)) continue
                for (const { due: { kind, period }, report } of ready) {
                    try {
                        // None where it couldn't be put out: its email waits with it.
                        const copy = await CompanyReportService.copyOf(company.id, person.id, kind, period.from)
                        if (copy && await sendOne(company, person, { copyId: copy.id, write: report.write }, { origin, brand, sendBy })) sent.emails++
                    } catch (error) {
                        couldNot(`user ${person.id}'s ${kind} email didn't go`, error)
                    }
                }
            }
        } catch (error) {
            couldNot(`company ${names.id}'s couldn't be worked out`, error)
        }
    }
    if (failed) throw new Error(`Company reports: ${failed} didn't go, ${sent.emails} emailed`)
    return sent
}

import { rangeText } from "./calendar-text"
import type { WeekReport } from "./company-report-week"
import { companyNameIn, type CompanyNames } from "./company-name"
import { DECISION_LABELS } from "./decisions"
import { personName, type PersonNames } from "./names"
import { button, coloursOf, escape, fill, framed, MUTED, oneLine, paragraph as p, type Kinds, type WrittenEmail } from "./office-email"
import { countOf } from "./plural"
import type { Locale, TranslationKey } from "./translations"

/**
 * The week's report as an email (LATER_CHANGES_PLAN.md §7.73, PR 4; DESIGN.md
 * §5.5, The company report's email): lighter than the dialog, only how many
 * of each there are, each a link to its list, and last week's top three. No
 * amounts, no client's or record's name, and nobody late is named. In the
 * language its reader's account keeps. No database and no sending here:
 * lib/services/company-report-send.service.ts gathers it and sends it.
 */

export type ReportEmailFacts = {
    language: Locale
    /** The words in that language. */
    t: (key: TranslationKey) => string
    person: PersonNames
    company: CompanyNames
    report: WeekReport
    /** Nizmo's own address, with no slash at its end. */
    origin: string
    /** The default brand colour the Super Admin set, or none for Nizmo's own. */
    brand: string | null
}

type Line = { label: string; value: string; href: string | null; name?: boolean }
type Part = { title: string; beside?: string; lines: Line[] }

/** The light theme's hairline, as the frame's own (lib/office-email.ts). */
const LINE = "#e3e8ee"
const NAMES: Kinds = { names: new Set(["name"]) }

/** Whether the report has any part for its reader; with none there's nothing to send, and no button on Home. */
export const saysSomething = ({ decisions, overdue, records, top }: WeekReport) => !!(decisions || overdue || records || top)

export function companyReportEmail({ language, t, person, company, report, origin, brand }: ReportEmailFacts): WrittenEmail {
    const digits = language === "ar" ? "ar-EG" : "en-GB"
    const num = (n: number) => n.toLocaleString(digits)
    const percent = (part: number, whole: number) => new Intl.NumberFormat(digits, { style: "percent" }).format(whole > 0 ? part / whole : 0)
    const { decisions, overdue, records, top, period } = report

    const waiting = (decisions ?? []).reduce((sum, queue) => sum + queue.count, 0)
    const late = (overdue?.tasks?.count ?? 0) + (overdue?.obligations?.count ?? 0)
    const expiring = (records?.soon.count ?? 0) + (records?.expired.count ?? 0)

    const counted = (key: TranslationKey) => t(key)
        .replace("{waiting}", countOf(t, language, waiting, "items"))
        .replace("{late}", countOf(t, language, late, "overdue"))
    const subject = counted(waiting && late ? "company_reports_email_subject_both"
        : waiting ? "company_reports_email_subject_waiting"
        : late ? "company_reports_email_subject_late"
        : expiring ? "company_reports_email_subject_records"
        : "company_reports_email_subject_none")

    const line = (label: string, of: { count: number; href: string }): Line => ({ label, value: num(of.count), href: of.href })
    const parts: Part[] = [
        { title: t("home_needs_decision"), lines: (decisions ?? []).map(queue => line(t(DECISION_LABELS[queue.key]), queue)) },
        {
            title: t("home_overdue_work"),
            beside: late ? t("company_reports_people").replace("{count}", num(overdue!.people)) : undefined,
            lines: [
                ...(overdue?.tasks ? [line(t("overdue_tasks"), overdue.tasks)] : []),
                ...(overdue?.obligations ? [line(t("home_overdue_obligations"), overdue.obligations)] : []),
            ],
        },
        {
            title: t("home_client_records"),
            lines: [
                ...(records?.soon.count ? [line(t("company_reports_records_soon"), records.soon)] : []),
                ...(records?.expired.count ? [line(t("company_reports_records_expired"), records.expired)] : []),
            ],
        },
        {
            title: t("company_reports_top"),
            lines: (top?.people ?? []).map(one => ({ label: oneLine(personName(one.name, language)), value: percent(one.points, one.count * 10), href: one.href, name: true })),
        },
    ].filter(part => part.lines.length > 0)

    const values = { name: oneLine(personName(person, language)) }
    const hello = t("company_reports_email_hello")
    const about = t("company_reports_email_about").replace("{period}", rangeText(period.from, period.to, language, { from: "{date}", until: "{date}" }) ?? "")
    const nothing = waiting || late || expiring ? null : t("company_reports_email_nothing")
    const link = `${origin}/dashboard?report=week`
    const privacy = `${origin}/privacy`
    const foot = t("company_reports_email_foot")

    const text = [
        fill(hello, values, "text", NAMES),
        about,
        ...(nothing ? ["", nothing] : []),
        ...parts.flatMap(part => ["", part.beside ? `${part.title} (${part.beside})` : part.title, ...part.lines.map(l => `- ${l.label}: ${l.value}`)]),
        "",
        `${t("company_reports_email_open")}: ${link}`,
        "",
        foot,
        `${t("privacy_policy")}: ${privacy}`,
    ].join("\n")

    const colours = coloursOf(brand)
    // Its number on the far side, with room between where a label is long.
    const [far, near] = language === "ar" ? ["left", "right"] : ["right", "left"]
    const cell = `padding:7px 0;border-bottom:1px solid ${LINE};`
    const row = ({ label, value, href, name }: Line) => {
        const said = name ? `<bdi>${escape(label)}</bdi>` : escape(label)
        return `<tr><td style="${cell}text-align:${near};">${href ? `<a href="${escape(origin + href)}" style="color:${colours.brandText};text-decoration:none;">${said}</a>` : said}</td><td align="${far}" style="${cell}padding-${near}:12px;text-align:${far};font-weight:600;white-space:nowrap;">${escape(value)}</td></tr>`
    }
    const html = framed({
        language,
        subject,
        office: oneLine(companyNameIn(language, company)),
        colours,
        body: [
            p(`${fill(hello, values, "html", NAMES)}<br>${escape(about)}`),
            ...(nothing ? [p(escape(nothing))] : []),
            ...parts.map(part => `<p style="margin:0 0 4px;font-weight:600;">${escape(part.title)}${part.beside ? ` <span style="font-weight:400;font-size:13px;color:${MUTED};">${escape(part.beside)}</span>` : ""}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0 0 20px;border-collapse:collapse;font-size:15px;line-height:1.5;">${part.lines.map(row).join("")}</table>`),
            button(escape(link), t("company_reports_email_open"), colours),
        ],
        sentBy: escape(foot),
        privacy: { href: privacy, label: t("privacy_policy") },
    })

    // Nizmo's own, about the company, so it isn't sent under the company's name.
    return { subject, text, html, fromName: "Nizmo", replyTo: null }
}

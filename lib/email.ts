import { configureEmail } from './email-transport'
import { isUnroutableAddress } from './unroutable-address'
import { escapeHtml } from "./html-text"

// Gmail remains the default. Development can explicitly select the local
// Mailpit catcher; custom SMTP is also supported. Failures reach the caller.
const { transporter, fromAddress, captureOnly } = configureEmail()
if (!transporter) {
    console.warn("⚠️ Email transport is not configured. Outbound email will fail.")
}

// Mirrors the Prisma VerificationPurpose enum. Kept as a separate type
// here rather than importing the Prisma one, so this module doesn't pull
// in the Prisma client just to know its own subject lines.
export type VerificationEmailPurpose = 'EMAIL_VERIFY' | 'EMAIL_CHANGE' | 'MFA_RECOVERY' | 'PASSWORD_RESET'

/**
 * What happened to a send.
 *
 * SKIPPED_UNROUTABLE is not a failure and must not be retried: the address is
 * one of the IETF's reserved names, so there is no server to deliver it to and
 * there never will be. Reporting it rather than returning silently matters,
 * because "sent" and "deliberately not sent" are different facts and a caller
 * that stamps an emailedAt should be able to tell them apart.
 */
export type SendOutcome = 'SENT' | 'SKIPPED_UNROUTABLE'

/**
 * The one place a demo address is stopped.
 *
 * Seeded payroll data carries names, salaries and payslips. Every one of those
 * is a message somebody would be upset to receive by mistake, and the only
 * reliable defence is that the address cannot be delivered to at all — checked
 * here, at the door, rather than at each of the growing number of places that
 * send something.
 */
function refuseUnroutable(to: string, what: string): boolean {
    // Only the fixed loopback catcher can receive reserved development addresses.
    if (captureOnly) return false
    if (!isUnroutableAddress(to)) return false
    console.warn(`✉️  Not sending ${what}: ${to} is a reserved address that cannot reach anybody.`)
    return true
}

const SUBJECTS: Record<VerificationEmailPurpose, string> = {
    EMAIL_VERIFY: 'Verify your email — Nizmo',
    EMAIL_CHANGE: 'Confirm your new email — Nizmo',
    MFA_RECOVERY: 'Your Nizmo sign-in code',
    PASSWORD_RESET: 'Reset your Nizmo password',
}

const INTROS: Record<VerificationEmailPurpose, string> = {
    EMAIL_VERIFY: 'Use this code to verify your email address.',
    EMAIL_CHANGE: 'Use this code to confirm your new email address.',
    MFA_RECOVERY: "Use this code to sign in — you're seeing this because you asked for a code instead of your authenticator app.",
    PASSWORD_RESET: 'Use this code to reset your password.',
}

/**
 * Sends a 6-digit verification code by email. English-only for now — the
 * app's translation infrastructure (lib/translations) isn't wired into
 * this yet; worth revisiting if bilingual email content matters later.
 */
export async function sendVerificationCodeEmail(to: string, code: string, purpose: VerificationEmailPurpose, expiryMinutes: number = 10): Promise<SendOutcome> {
    if (refuseUnroutable(to, `a ${purpose} code`)) return 'SKIPPED_UNROUTABLE'

    if (!transporter) {
        throw new Error('EMAIL_NOT_CONFIGURED')
    }

    const intro = INTROS[purpose]
    const text = `${intro}\n\nYour code: ${code}\n\nThis code expires in ${expiryMinutes} minutes. If you didn't request this, you can ignore this email.`
    const html = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
            <p style="color: #1c2420; font-size: 15px;">${intro}</p>
            <p style="font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 32px; font-weight: 700; letter-spacing: 0.1em; color: #24483f; margin: 24px 0; text-align: center;">${code}</p>
            <p style="color: #7c877e; font-size: 13px;">This code expires in ${expiryMinutes} minutes. If you didn't request this, you can ignore this email.</p>
        </div>
    `

    await transporter.sendMail({
        from: `Nizmo <${fromAddress}>`,
        to,
        subject: SUBJECTS[purpose],
        text,
        html,
    })

    return 'SENT'
}

/**
 * A plain transactional email, for content that is not a verification code.
 *
 * Kept separate from sendVerificationCodeEmail rather than generalising it: that
 * one's whole shape — a big monospaced code, an expiry line — exists for one
 * job, and bending it into a general sender would make both worse.
 *
 * Each line goes into the HTML as text: the lines carry names people type, an
 * employee's or a company's, and one with a < or & in it was read as HTML
 * (PR 325). The plain-text part keeps them as written.
 *
 * Throws on failure, deliberately. The caller decides what a failed send means;
 * for subscription notices it means "do not mark this as sent", so it is
 * retried tomorrow rather than silently lost.
 */
export async function sendPlainEmail(to: string, subject: string, text: string): Promise<SendOutcome> {
    // Before the transporter check, on purpose. A reserved address is a settled
    // answer — there is nothing to configure that would make it deliverable —
    // so it should give the same result whether or not Gmail is set up.
    if (refuseUnroutable(to, `"${subject}"`)) return 'SKIPPED_UNROUTABLE'

    if (!transporter) {
        throw new Error('EMAIL_NOT_CONFIGURED')
    }

    const html = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px;">
            ${text.split('\n').map(line =>
                line.trim() === ''
                    ? '<div style="height: 12px;"></div>'
                    : `<p style="color: #1c2420; font-size: 15px; line-height: 1.6; margin: 0;">${escapeHtml(line)}</p>`
            ).join('')}
        </div>
    `

    await transporter.sendMail({
        from: `Nizmo <${fromAddress}>`,
        to,
        subject,
        text,
        html,
    })

    return 'SENT'
}

/** An email from an office, sent from Nizmo's address (CLIENT_PORTAL_PLAN.md §5.2; PR 325). */
export type OfficeEmail = {
    to: { name: string; address: string }
    /** The name it's sent under: the office's. */
    fromName: string
    /** Whoever in the office sent it, or none: a Super Admin isn't one of the office's people. */
    replyTo: { name: string; address: string } | null
    subject: string
    text: string
    html: string
}

/**
 * Sends an office's email, as the invitation to the client portal is: under
 * the office's name, from the address Nizmo sends every email from, so it's
 * Gmail's to vouch for; a reply goes to whoever in the office sent it. The
 * names go as names, which the mail library writes into the headers safely.
 *
 * Throws on failure, as the plain email does: the caller decides what a
 * failed send means.
 */
export async function sendOfficeEmail(message: OfficeEmail): Promise<SendOutcome> {
    if (refuseUnroutable(message.to.address, `"${message.subject}"`)) return 'SKIPPED_UNROUTABLE'

    if (!transporter) {
        throw new Error('EMAIL_NOT_CONFIGURED')
    }

    await transporter.sendMail({
        from: { name: message.fromName, address: fromAddress! },
        to: message.to,
        ...(message.replyTo ? { replyTo: message.replyTo } : {}),
        subject: message.subject,
        text: message.text,
        html: message.html,
    })

    return 'SENT'
}

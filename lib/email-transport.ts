import nodemailer from 'nodemailer'

/** Mailpit is deliberately restricted to loopback and never uses real credentials. */
export function configureEmail(env: Readonly<Record<string, string | undefined>> = process.env) {
    const mode = env.EMAIL_TRANSPORT || (env.SMTP_HOST ? 'smtp' : 'gmail')
    if (mode === 'mailpit') {
        return {
            transporter: nodemailer.createTransport({ host: '127.0.0.1', port: 1025, secure: false }),
            fromAddress: 'dev@nizmo.test',
            captureOnly: true,
        }
    }
    if (mode === 'smtp') {
        const port = Number(env.SMTP_PORT || '587')
        if (!env.SMTP_HOST || !env.SMTP_FROM || /[\r\n]/.test(env.SMTP_FROM) ||
            !Number.isInteger(port) || port < 1 || port > 65535 ||
            (env.SMTP_SECURE !== undefined && !['true', 'false'].includes(env.SMTP_SECURE)) ||
            (!!env.SMTP_USER !== !!env.SMTP_PASSWORD)) {
            throw new Error('Invalid SMTP configuration: set SMTP_HOST, SMTP_FROM and a valid port/TLS/auth combination')
        }
        const secure = env.SMTP_SECURE === undefined ? port === 465 : env.SMTP_SECURE === 'true'
        return {
            transporter: nodemailer.createTransport({
                host: env.SMTP_HOST, port, secure,
                requireTLS: !secure,
                ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } } : {}),
            }),
            fromAddress: env.SMTP_FROM,
            captureOnly: false,
        }
    }
    if (mode !== 'gmail') throw new Error('Unknown EMAIL_TRANSPORT')
    return {
        transporter: env.GMAIL_USER && env.GMAIL_APP_PASSWORD
            ? nodemailer.createTransport({ service: 'gmail', auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD } })
            : null,
        fromAddress: env.GMAIL_USER,
        captureOnly: false,
    }
}

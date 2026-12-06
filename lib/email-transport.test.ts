import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureEmail } from './email-transport'

const { sendMail, createTransport } = vi.hoisted(() => {
    const sendMail = vi.fn<(message: Record<string, unknown>) => Promise<object>>(async () => ({}))
    return { sendMail, createTransport: vi.fn(() => ({ sendMail })) }
})
vi.mock('nodemailer', () => ({ default: { createTransport } }))

beforeEach(() => { vi.clearAllMocks(); vi.resetModules() })
afterEach(() => vi.unstubAllEnvs())

describe('email delivery configuration', () => {
    it('keeps Gmail as the default with its existing sender', () => {
        const configured = configureEmail({ GMAIL_USER: 'sender@gmail.com', GMAIL_APP_PASSWORD: 'test-only' })
        expect(configured.fromAddress).toBe('sender@gmail.com')
        expect(configured.captureOnly).toBe(false)
        expect(createTransport).toHaveBeenCalledWith({ service: 'gmail', auth: { user: 'sender@gmail.com', pass: 'test-only' } })
    })

    it('does not pretend to send when Gmail is unconfigured', () => {
        expect(configureEmail({}).transporter).toBeNull()
        expect(createTransport).not.toHaveBeenCalled()
    })

    it('restricts Mailpit to loopback and ignores all real credentials and remote hosts', () => {
        const configured = configureEmail({ EMAIL_TRANSPORT: 'mailpit', SMTP_HOST: 'external.example', SMTP_USER: 'real', SMTP_PASSWORD: 'secret', GMAIL_USER: 'real@gmail.com', GMAIL_APP_PASSWORD: 'secret' })
        expect(configured.captureOnly).toBe(true)
        expect(configured.fromAddress).toBe('dev@nizmo.test')
        expect(createTransport).toHaveBeenCalledWith({ host: '127.0.0.1', port: 1025, secure: false })
    })

    it('requires STARTTLS for custom SMTP on the submission port', () => {
        configureEmail({ SMTP_HOST: 'smtp.example.com', SMTP_FROM: 'nizmo@example.com', SMTP_USER: 'sender', SMTP_PASSWORD: 'test-only' })
        expect(createTransport).toHaveBeenCalledWith({ host: 'smtp.example.com', port: 587, secure: false, requireTLS: true, auth: { user: 'sender', pass: 'test-only' } })
    })

    it('uses implicit TLS on port 465 and supports a server without SMTP auth', () => {
        configureEmail({ EMAIL_TRANSPORT: 'smtp', SMTP_HOST: 'smtp.example.com', SMTP_FROM: 'nizmo@example.com', SMTP_PORT: '465' })
        expect(createTransport).toHaveBeenCalledWith({ host: 'smtp.example.com', port: 465, secure: true, requireTLS: false })
    })

    it.each([
        { EMAIL_TRANSPORT: 'unknown' },
        { EMAIL_TRANSPORT: 'smtp' },
        { SMTP_HOST: 'smtp.example.com', SMTP_FROM: 'sender@example.com', SMTP_PORT: 'NaN' },
        { SMTP_HOST: 'smtp.example.com', SMTP_FROM: 'sender@example.com', SMTP_PORT: '0' },
        { SMTP_HOST: 'smtp.example.com', SMTP_FROM: 'sender@example.com', SMTP_SECURE: 'typo' },
        { SMTP_HOST: 'smtp.example.com', SMTP_FROM: 'sender@example.com', SMTP_USER: 'missing-password' },
        { SMTP_HOST: 'smtp.example.com', SMTP_FROM: 'sender@example.com\r\nBcc: other@example.com' },
    ])('rejects invalid configuration without falling back to another sender: %j', env => {
        expect(() => configureEmail(env)).toThrow()
        expect(createTransport).not.toHaveBeenCalled()
    })

    it('captures reserved test recipients for all three email senders in Mailpit', async () => {
        vi.stubEnv('EMAIL_TRANSPORT', 'mailpit')
        const { sendVerificationCodeEmail, sendPlainEmail, sendOfficeEmail } = await import('./email')
        expect(await sendVerificationCodeEmail('admin@nizmo.test', '123456', 'EMAIL_VERIFY')).toBe('SENT')
        expect(await sendPlainEmail('admin@nizmo.test', 'Test', 'Test message')).toBe('SENT')
        expect(await sendOfficeEmail({ fromName: 'Office', to: { name: 'Admin', address: 'admin@nizmo.test' }, replyTo: null, subject: 'Invitation', text: 'Test', html: '<p>Test</p>' })).toBe('SENT')
        expect(sendMail).toHaveBeenCalledTimes(3)
        expect(sendMail.mock.calls[2][0]).toMatchObject({ from: { name: 'Office', address: 'dev@nizmo.test' } })
    })

    it('still skips reserved recipients with external SMTP', async () => {
        vi.stubEnv('EMAIL_TRANSPORT', 'smtp')
        vi.stubEnv('SMTP_HOST', 'smtp.example.com')
        vi.stubEnv('SMTP_FROM', 'sender@example.com')
        const { sendVerificationCodeEmail } = await import('./email')
        expect(await sendVerificationCodeEmail('admin@nizmo.test', '123456', 'EMAIL_VERIFY')).toBe('SKIPPED_UNROUTABLE')
        expect(sendMail).not.toHaveBeenCalled()
    })
})

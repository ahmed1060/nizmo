import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { ApiResponse } from "./api-response"
import { knownRefusal, sentenceIn } from "./api-errors"
import { PasswordRulesError } from "@/lib/password-rules"
import { BUNDLE_NAMES, moduleForApiPath, requireFeature } from "@/lib/features"
import { employeeMobileSetupPending } from "@/lib/employee-mobile"
import { accountRefusal } from "@/lib/account-refusal"
import { AuditLogService } from "./services/audit-log.service"
import { companyOfEntry } from "./services/audit-company"
import { isNextInternalError } from "./next-internal-error"
import * as Sentry from "@sentry/nextjs"
import { can } from "@/lib/permissions/can"
import type { Permission } from "@/lib/permissions/catalogue"
import { isClientAccount, loggedAs } from "@/lib/client-session"
import { StepUpError } from "@/lib/step-up"
import { redactSecrets } from "./redact"
import { requestLocale } from "@/lib/locale"

/** The step-up check's two sentences on an Arabic page (LATER_CHANGES_PLAN.md §7.29). */
export const STEP_UP_AR = {
    MFA_ENROL_REQUIRED: "يحتاج هذا الإجراء المصادقة الثنائية. يُرجى تفعيلها من إعدادات الأمان أولًا.",
    STEP_UP_REQUIRED: "يُرجى تأكيد هويتك برمز تطبيق المصادقة.",
} as const

type HandlerOptions = {
    allowedRoles?: string[]
    /**
     * The permission the caller must hold to reach this route at all
     * (ROLES_PLAN.md §3.4). Replaces `allowedRoles` route by route as each
     * module migrates. It answers "may they do this kind of thing anywhere";
     * whether they may do it to *this* record — the right company, the right
     * team — is still the route's to check against the record, with can() and
     * a target.
     */
    permission?: Permission
    audit?: {
        action: string
        entityType: string
        getEntityId?: (response: any, body: any) => string
    }
    rateLimit?: {
        maxRequests: number
        windowMs: number
        /** The counter's name, for a route with no audit action: otherwise it shares the 'generic' one. */
        key?: string
    }
    /**
     * One of the client's area's own routes, under /api/portal
     * (CLIENT_PORTAL_PLAN.md §5.3, §12 step 7a): it takes a client account's
     * session, and only that. Every other route refuses one.
     */
    clientArea?: true
    allowEmployeeMobileSetup?: true
    allowClientMfaSetup?: true
    /** This client route also takes a verified staff preview for GET and HEAD. */
    portalPreviewRead?: true
}

/**
 * F-10: extracts the real client IP rather than trusting the raw
 * x-forwarded-for header, which is a comma-separated list a client can
 * prepend fake entries to.
 *
 * x-vercel-forwarded-for is Vercel's own header carrying just the
 * connecting client's address — preferred when present. Otherwise, take
 * only the first hop of x-forwarded-for (the entry Vercel's edge itself
 * adds for the true client, before any upstream proxy) rather than the
 * whole header.
 */
export function getClientIp(headers: { get(name: string): string | null }): string {
    const vercelIp = headers.get('x-vercel-forwarded-for')
    if (vercelIp) return vercelIp.split(',')[0].trim()

    const forwardedFor = headers.get('x-forwarded-for')
    if (forwardedFor) return forwardedFor.split(',')[0].trim()

    return 'unknown'
}

/**
 * F-10: database-only rate limiter — no per-lambda memory cache.
 *
 * The old version checked an in-memory Map first and only touched the
 * database when that cache missed or expired. On Vercel that cache is
 * per-lambda-instance, not shared, so N warm lambdas each independently
 * allowed up to `limit` requests before any of them ever consulted the
 * database that's the only thing they actually share — a 5-attempt login
 * limit became effectively unbounded under concurrency. Every call here
 * hits the database now.
 *
 * The increment-then-check order also matters for the same reason: within
 * an active window, this does one atomic UPDATE ... SET count = count + 1
 * and only then checks whether the returned count exceeds the limit,
 * rather than reading the count, deciding, and writing separately (which
 * would let two simultaneous requests both read the same "count: 4" and
 * both decide they're under a limit of 5, letting 6 through). Postgres
 * serializes concurrent UPDATEs to the same row, so the increment itself
 * can't lose a count the way a read-decide-write sequence can.
 */
export class RateLimiter {
    static async getLimitData(key: string, limit: number, windowMs: number): Promise<{ limited: boolean; resetAt: number }> {
        const now = Date.now()

        try {
            const existing = await prisma.rateLimit.findUnique({ where: { key } })

            if (!existing || now > existing.resetAt.getTime()) {
                // New window. This create-or-reset step isn't perfectly atomic
                // against a simultaneous first request for a brand-new key —
                // the worst case there is two windows starting back to back,
                // not the count race the increment path below closes.
                const resetAt = new Date(now + windowMs)
                const record = await prisma.rateLimit.upsert({
                    where: { key },
                    update: { count: 1, resetAt },
                    create: { key, count: 1, resetAt }
                })
                return { limited: record.count > limit, resetAt: resetAt.getTime() }
            }

            const updated = await prisma.rateLimit.update({
                where: { key },
                data: { count: { increment: 1 } }
            })

            return { limited: updated.count > limit, resetAt: updated.resetAt.getTime() }
        } catch (e) {
            // F-10: fail CLOSED, not open. The old catch block reset the
            // counter to 1 and returned limited:false — meaning making the
            // database unhappy was itself a way to defeat the limiter.
            console.error("[RateLimiter] Database error — failing closed", e)
            return { limited: true, resetAt: now + windowMs }
        }
    }

    /**
     * Gives back one attempt that getLimitData counted and that turned out
     * not to be a failure (sign-in counts first, so parallel guesses can't
     * slip past the check, then returns the attempt when it succeeds).
     * Never below zero. Only in the window it was counted in, `resetAt` as
     * getLimitData gave it: a refund that comes after a new window began is a
     * no-op, not a guess made in that window forgotten (review on #29).
     */
    static async refund(key: string, resetAt: number) {
        try {
            await prisma.rateLimit.updateMany({
                where: { key, count: { gt: 0 }, resetAt: new Date(resetAt) },
                data: { count: { decrement: 1 } },
            })
        } catch { }
    }

    static async clear(key: string) {
        try {
            await prisma.rateLimit.delete({ where: { key } })
        } catch { }
    }

    static async clearByPrefix(prefix: string) {
        try {
            await prisma.rateLimit.deleteMany({
                where: { key: { startsWith: prefix } }
            })
        } catch { }
    }
}

/**
 * The request's form, for the routes that take a file upload; null when the
 * body isn't one (sent as JSON, say, or already read), so the route can answer
 * 400 rather than throw a 500.
 */
export async function readForm(req: Request): Promise<FormData | null> {
    try {
        return await req.formData()
    } catch {
        return null
    }
}

export function withStandardHandler(
    handler: (req: Request, session: any, body?: any, context?: any) => Promise<NextResponse>,
    options: HandlerOptions = {}
) {
    // Whatever it answers, a refusal in the page's language (LATER_CHANGES_PLAN.md §7.29, step 2).
    return withPageLanguage(async (req: Request, context?: any) => {
        // Hoisted out of the try block so the catch below can still
        // attribute a system-error log entry to whoever was signed in,
        // even if the failure happened after these were set.
        let userId: string | null = null
        let userRole: string | undefined
        // Who a logged error or audit entry names, by the table each kind of
        // account is kept in: a client account is in neither (loggedAs).
        let named: ReturnType<typeof loggedAs> = { userId: null, superAdminId: null }
        try {
            const session = await getServerSession(authOptions)
            // Nobody in it is no session: one the server ended had no account
            // in it, and reached the route as though it were somebody's.
            if (!session?.user?.id) {
                return ApiResponse.unauthorized()
            }

            userRole = (session.user as any).role
            named = loggedAs(session.user as any)
            userId = (session.user as any).id

            // A client account's session reaches the client's area's own
            // routes alone, and they take nothing else (CLIENT_PORTAL_PLAN.md
            // §5.3, §12 step 7a): checked before anything else runs, the
            // heartbeat included.
            let portalPreview: import("./services/client-portal-preview.service").PortalPreviewScope | null = null
            if (isClientAccount(session.user) !== !!options.clientArea) {
                if (!options.clientArea || !options.portalPreviewRead || (req.method !== "GET" && req.method !== "HEAD")) {
                    return ApiResponse.forbidden()
                }
                const { readClientPortalPreview } = await import("./services/client-portal-preview.service")
                portalPreview = await readClientPortalPreview(session.user)
                if (!portalPreview) return ApiResponse.forbidden()
            }

            if (options.clientArea && !options.allowClientMfaSetup && session.user.clientMfaRequired && !session.user.mfaEnabled) {
                throw new Error("CLIENT_MFA_REQUIRED")
            }

            // Rate Limiting
            if (options.rateLimit) {
                const ip = getClientIp(req.headers)
                const key = `${userId || ip}:${options.rateLimit.key || options.audit?.action || 'generic'}`
                const { limited, resetAt } = await RateLimiter.getLimitData(key, options.rateLimit.maxRequests, options.rateLimit.windowMs)
                if (limited) {
                    const timeStr = new Date(resetAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    return ApiResponse.error(`Too many requests. Please try again at ${timeStr}.`, 429)
                }
            }

            // Role Check
            if (options.allowedRoles && !options.allowedRoles.includes(userRole as string)) {
                return ApiResponse.forbidden()
            }
            if (options.permission && !can(session.user as any, options.permission)) {
                return ApiResponse.forbidden()
            }

            // --- PROACTIVE SUSPENSION CHECK ---
            // F-11: this used to run its own user.findUnique on every single
            // request — a second DB round trip on top of the jwt() callback's
            // session-revocation check, before the actual handler even
            // started. That callback now fetches status/company.isBanned in
            // the same throttled query it already runs for revocation and
            // stamps them on the session (see lib/auth.ts), so this reads
            // from the session instead of querying again. Undefined/false
            // for a SuperAdmin session, same as the old query returned for
            // an id with no matching User row.
            //
            // /api/user/activity itself is exempt from BOTH checks below —
            // not just maintenance. It's the one endpoint whose entire job is
            // telling a suspended/banned/maintenance-blocked browser what its
            // own status is (UserService.updateActivity does its own live
            // read and returns {status: 'SUSPENDED'|'COMPANY_BANNED'|...}).
            // Blocking it here with a 403 instead was a real bug: the
            // heartbeat's fetch got an error body it couldn't parse as
            // {data: {status}}, threw inside its own try/catch, and silently
            // gave up — so a suspended/banned user's browser could never
            // learn it was suspended, never triggered the emergency-save
            // event, and never signed itself out. It just sat on whatever
            // page was already loaded, indefinitely.
            const isHeartbeat = new URL(req.url).pathname === '/api/user/activity'

            // Previewing a role is read-only (ROLES_PLAN.md §6.6): it shows the
            // Super Admin what a holder sees, and must not become a way to act
            // as one. Every write is refused while it lasts.
            if ((session.user as any).preview && req.method !== 'GET' && req.method !== 'HEAD' && !isHeartbeat) {
                return ApiResponse.forbidden("Previewing a role is read-only. Exit the preview to make changes.")
            }
            // Subscription lockout rides the same path as a company ban rather
            // than getting a second, untested blocking mechanism: it inherits
            // the heartbeat exemption and the emergency-save carve-out below,
            // both of which were written after real incidents where a blocked
            // request silently discarded somebody's in-progress work.
            //
            // The company's own Admin is never blocked by it — they are the
            // person who has to see what is wrong and renew it. Super Admin
            // likewise. The rule is lib/account-refusal.ts, which a page that
            // reads the database itself asks too.
            const refusal = isHeartbeat ? null : accountRefusal(session.user)
            const isRestricted = refusal !== null

            if (isRestricted) {
                const isEmergencySave = req.headers.get('x-emergency-save') === 'true'
                const pathname = new URL(req.url).pathname

                // Recognizes every request the emergency-save flow actually
                // makes: tasks/[id]/client.tsx and obligations/[id]/client.tsx
                // both upload any pending file first (POST /api/upload), then
                // PUT the save itself — tasks to .../submit, obligations to
                // their own /api/obligations/[id] (no /submit suffix, unlike
                // tasks — the original 'PUT + includes(/submit)' check only
                // ever matched the task shape, so an obligation's emergency
                // save 403'd here every time, silently dropping the user's
                // in-progress work. Confirmed live: a suspended employee's
                // obligation note was lost because this exact PUT got blocked.
                const isDraftUpload =
                    (req.method === 'POST' && pathname === '/api/upload') ||
                    (req.method === 'PUT' && /^\/api\/tasks\/[^/]+\/submit$/.test(pathname)) ||
                    (req.method === 'PUT' && /^\/api\/obligations\/[^/]+$/.test(pathname))

                // Allow ONLY a one-time draft save during suspension/maintenance
                if (!(isEmergencySave && isDraftUpload)) {
                    return ApiResponse.forbidden(
                        refusal === 'MAINTENANCE' ? "System is under maintenance"
                            : refusal === 'SUBSCRIPTION' ? "This company's subscription has expired. Please contact your administrator."
                                : "Account suspended or company banned"
                    )
                }
            }
            // -----------------------------------

            if (!isRestricted && !isHeartbeat && !options.allowEmployeeMobileSetup && employeeMobileSetupPending(session.user)) {
                throw new Error("EMPLOYEE_MOBILE_SETUP_REQUIRED")
            }

            // --- PACKAGE FEATURE GATE ---
            // The single server-side check. One table (lib/features/routes.ts)
            // maps each API path to the module it belongs to; anything unlisted
            // is Core and ungated. Putting this in each of sixty route files
            // instead is how gating rots — the sixty-first route ships without
            // a check and nothing fails to tell you.
            //
            // Placed after the suspension and maintenance checks on purpose:
            // those are about whether this account may act at all, which is a
            // more fundamental answer than what its company bought. It runs off
            // the session, so it costs no query.
            const gatedModule = moduleForApiPath(new URL(req.url).pathname)
            if (gatedModule) {
                const decision = requireFeature(session, gatedModule, { onDeny: 'lock' })
                if (!decision.allowed) {
                    return ApiResponse.forbidden(
                        `This feature is not included in your current package (${decision.bundles.map(b => BUNDLE_NAMES[b]).join(' or ')}).`
                    )
                }
            }
            // -----------------------------------

            // Parse body if it exists (for POST/PATCH/PUT/DELETE).
            //
            // DELETE was missing. Two routes take a JSON body on DELETE —
            // deleting a task's note, cost or attachment, and a task location —
            // and the screen sends one, so both handlers received null and
            // failed with a 500 for everyone. Other DELETE handlers read query
            // parameters and ignore the body, so parsing it costs them nothing.
            //
            // Only attempt this for JSON bodies — calling req.json() on a
            // multipart/form-data request consumes the body stream, which then
            // makes a later req.formData() call in the handler throw. Handlers
            // that need multipart data read it themselves via req.formData().
            //
            // An empty body is null, as before. A body that isn't JSON, or is
            // JSON but not an object or list (`null`, `"x"`, `5`), is refused
            // here with a 400: it used to reach the handler as null, where
            // reading a field from it was a 500 on every route that takes one.
            let body: any = null
            const contentType = req.headers.get('content-type') || ''
            if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && contentType.includes('application/json')) {
                const text = await req.text().catch(() => '')
                if (text.trim()) {
                    try {
                        body = JSON.parse(text)
                    } catch {
                        return ApiResponse.badRequest("The request body isn't valid JSON.")
                    }
                    if (body === null || typeof body !== 'object') {
                        return ApiResponse.badRequest("The request body must be a JSON object.")
                    }
                }
            }

            // Next 15 made the dynamic segments a promise: `context.params` is
            // no longer `{ id }` but a promise of it. Resolved here, once, so
            // that the fifty-one route handlers underneath keep destructuring
            // `{ params }` and reading `params.id` the way they always have.
            // Awaiting a plain object is harmless, so this is also correct if a
            // caller ever hands over an already-resolved context.
            const resolvedContext = context
                ? { ...context, params: await context.params }
                : context

            const response = await handler(req, portalPreview ? { ...session, portalPreview } : session, body, resolvedContext)

            // Audit Logging (only if successful and configured)
            if (options.audit && response.ok) {
                let entityId: string | null | undefined = options.audit.getEntityId ? undefined : null

                // If the handler returns a JSON with ID, we can try to extract it
                if (options.audit.getEntityId) {
                    try {
                        const resClone = response.clone()
                        const resData = await resClone.json()
                        const data = resData.success ? resData.data : resData
                        entityId = options.audit.getEntityId(data, body)
                    } catch { }
                }

                // --- Wave 16: Strict Sanitization ---
                // Any name that says it's a secret, as the Admin's own password
                // confirming a temporary one was kept as typed (lib/redact.ts).
                const sanitizedBody = redactSecrets(body)

                const on = { entityType: options.audit.entityType, entityId: (entityId as unknown as string) || 'N/A' }

                await prisma.auditLog.create({
                    data: {
                        action: options.audit.action,
                        ...on,
                        // Someone of a company acts only in theirs; a Super Admin's act is its item's company's.
                        companyId: named.userId ? session.user.companyId : await companyOfEntry(prisma, { ...on, details: sanitizedBody }),
                        ...named,
                        details: sanitizedBody ?? undefined
                    }
                })
            }

            return response
        } catch (error: any) {
            if (isNextInternalError(error)) throw error
            // A high-risk action waiting for the person to confirm it is them
            // (ROLES_PLAN.md §6.15): not a failure, an answer the screens know
            // — StepUpInterceptor asks for the code and tries again.
            // In the page's language, as the refusals below (LATER_CHANGES_PLAN.md §7.29).
            if (error instanceof StepUpError) {
                const arabic = requestLocale(req) === "ar"
                return NextResponse.json({ success: false, error: error.code === "MFA_ENROL_REQUIRED"
                    ? (arabic ? STEP_UP_AR.MFA_ENROL_REQUIRED : "This action needs two-factor authentication. Set it up in Security settings first.")
                    : (arabic ? STEP_UP_AR.STEP_UP_REQUIRED : "Confirm it's you with your authenticator code."), code: error.code, minutes: error.minutes }, { status: 403 })
            }
            // An ordinary refusal no route answered: say what it is, with the
            // status it deserves, rather than a 500 and an error reference. In
            // the page's language (LATER_CHANGES_PLAN.md §7.29); the log keeps the code.
            const refusal = knownRefusal(error, requestLocale(req))
            if (refusal) {
                // The code too, in the answer and the log: a refusal the logs couldn't tell apart (an expired
                // number, or a signature) cost a check-in its face check unexplained in production.
                const code = (error as Error).message
                console.info(`API refusal ${refusal.status} ${code} ${req.method} ${new URL(req.url).pathname}`)
                // A password's, with the rules it broke for the screen to mark (lib/password-rules.ts).
                const more = error instanceof PasswordRulesError ? { rules: error.rules } : {}
                return NextResponse.json({ ...more, success: false, error: refusal.message, code }, { status: refusal.status })
            }
            console.error("API Standard Handler Error:", error)
            // Never echo the raw exception to the client — it can be a
            // Prisma/Supabase/network error with internal detail in it.
            // Log the real thing under a short reference code instead,
            // visible only on the super-admin-only audit log page, and
            // hand the client just that code.
            const ref = await AuditLogService.logSystemError({
                error,
                route: new URL(req.url).pathname,
                method: req.method,
                ...named,
            })
            // Caught here, so Sentry would never see it on its own. Tagged
            // with the same reference the person was shown, so the code an
            // Admin reads out finds the Sentry issue. Inert without a DSN.
            Sentry.captureException(error, {
                tags: { ref, route: new URL(req.url).pathname, method: req.method },
            })
            return ApiResponse.error(AuditLogService.friendlyErrorMessage(ref))
        }
    })
}

/**
 * A refusal in the page's language (LATER_CHANGES_PLAN.md §7.29, step 2): on
 * an Arabic page, a route's own sentence ("Company not found") is answered in
 * Arabic (lib/api-sentences-ar.ts), with everything else it carries as it was:
 * its status, its code, the details a form reads, its headers. An answer that
 * isn't a refusal, isn't JSON, or says something with no Arabic goes as it is.
 */
export async function inPageLanguage(req: Request, res: Response): Promise<Response> {
    if (res.status < 400 || !(res.headers.get("content-type") ?? "").includes("application/json")) return res
    if (requestLocale(req) !== "ar") return res
    let body: unknown
    try { body = await res.clone().json() } catch { return res }
    if (!body || typeof body !== "object" || Array.isArray(body)) return res
    const said = (body as { error?: unknown }).error
    if (typeof said !== "string") return res
    const arabic = sentenceIn(said, "ar")
    if (arabic === said) return res
    // The English the route wrote stays beside it, for a screen that turns it
    // into its own words (lib/server-sentence.ts). Its own length no more.
    const headers = new Headers(res.headers)
    headers.delete("content-length")
    return new NextResponse(JSON.stringify({ ...body, error: arabic, english: said }), { status: res.status, statusText: res.statusText, headers })
}

/** A route answering in the page's language: the standard handler's, and the few routes it doesn't wrap that people reach. */
export function withPageLanguage<R extends Request, A extends unknown[]>(handler: (req: R, ...rest: A) => Promise<Response>) {
    return async (req: R, ...rest: A): Promise<Response> => inPageLanguage(req, await handler(req, ...rest))
}

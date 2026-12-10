'use client'

import { useEffect } from 'react'
import { signOut } from 'next-auth/react'
import { SESSION_ENDED_SIGN_IN } from '@/lib/session-ended'
import { guardConnection, OFFLINE_WRITE_EVENT } from '@/lib/offline-request'

/**
 * AuthInterceptor
 * 
 * Silently monkey-patches window.fetch to catch 401 Unauthorized responses.
 * If a 401 is detected (and it's not a NextAuth internal call), it forces 
 * a logout to prevent broken UI states when the session expires.
 */
export default function AuthInterceptor() {
    useEffect(() => {
        const { fetch: originalFetch } = window
        let active = true
        // This is the inner fetch for step-up confirmation too: a request
        // confirmed there still passes the same connection check (§7.31).
        const checkedFetch = guardConnection(originalFetch, {
            origin: window.location.origin,
            online: () => navigator.onLine !== false,
            report: failure => window.dispatchEvent(new CustomEvent(OFFLINE_WRITE_EVENT, { detail: failure })),
        })

        window.fetch = async (...args) => {
            // An outer interceptor can still hold this fetch during cleanup.
            if (!active) return originalFetch(...args)
            const res = await checkedFetch(...args)

            if (res.status === 401) {
                // Determine target URL for Loop Guard
                const targetUrl = typeof args[0] === 'string'
                    ? args[0]
                    : (args[0] as Request).url || ''

                // Loop Guard: Never intercept 401s from NextAuth internal endpoints
                // otherwise we create an infinite redirect loop.
                if (targetUrl && !targetUrl.includes('/api/auth/')) {
                    console.warn('[AuthInterceptor] 401 detected on:', targetUrl)
                    // On to sign in, told its session ended (DESIGN.md §5.5, Sign-in).
                    signOut({ callbackUrl: SESSION_ENDED_SIGN_IN })
                }
            }

            return res
        }

        return () => {
            active = false
            window.fetch = originalFetch
        }
    }, [])

    return null
}

/**
 * Changes the signed-in session through next-auth's own route, as its
 * update() does, whatever the page's copy of the session says
 * (LATER_CHANGES_PLAN.md §7.23): update() sends nothing and says nothing
 * once a failed background check has emptied that copy, which left Exit
 * preview working forever.
 *
 * The session the server sends back, or null when it couldn't be reached,
 * said no, or sent none. The caller loads the page again on what it needs:
 * the page's copy of the session isn't updated here.
 *
 * For the browser: it reaches nothing on the server.
 */

/** The session as the server sends it back: only what's read here. */
export type SessionAnswer = { user?: { preview?: unknown; clientPortalPreview?: { auditId: string; clientId: string } | null } }

export async function postSessionUpdate(data: Record<string, unknown>, send: typeof fetch = (input, init) => fetch(input, init)): Promise<SessionAnswer | null> {
    try {
        const { csrfToken } = await (await send('/api/auth/csrf')).json()
        if (typeof csrfToken !== 'string') return null
        const res = await send('/api/auth/session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ csrfToken, data }),
        })
        if (!res.ok) return null
        const session = await res.json()
        return session && typeof session === 'object' && session.user ? session as SessionAnswer : null
    } catch {
        return null
    }
}

/** Whether a role is being previewed in the session the server sent back. */
export const previewOn = (session: SessionAnswer | null) => !!session?.user?.preview

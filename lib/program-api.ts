import { NextResponse } from "next/server"
import { knownRefusal } from "@/lib/api-errors"
import { AuditLogService } from "@/lib/services/audit-log.service"
import { SystemSettingsService } from "@/lib/services/system-settings.service"
import { isNextInternalError } from "@/lib/next-internal-error"

/**
 * What every API called by a program, not a person, shares: the fingerprint
 * agent's (lib/attendance/agent-handler.ts) and the office's tax server's
 * (lib/tax-server/handler.ts).
 *
 * Answers are JSON with a stable `code` beside the message, since the
 * reader is a program deciding whether to retry, re-enrol or give up.
 */

/** The largest body a program may send: a batch of punches, or a client's claims, is a few hundred kilobytes. */
export const PROGRAM_BODY_LIMIT = 2 * 1024 * 1024

export const refuse = (status: number, code: string, error: string) => NextResponse.json({ success: false, code, error }, { status })

/** The body as JSON, refused if too large, in `tooLarge`'s words, or not an object. */
export async function readProgramBody(req: Request, tooLarge: string): Promise<{ body: Record<string, unknown> } | { refused: NextResponse }> {
    const declared = Number(req.headers.get("content-length") ?? 0)
    if (declared > PROGRAM_BODY_LIMIT) return { refused: refuse(413, "BODY_TOO_LARGE", tooLarge) }
    const text = await req.text().catch(() => "")
    if (text.length > PROGRAM_BODY_LIMIT) return { refused: refuse(413, "BODY_TOO_LARGE", tooLarge) }
    if (!text.trim()) return { body: {} }
    try {
        const body = JSON.parse(text)
        if (body === null || typeof body !== "object" || Array.isArray(body)) return { refused: refuse(400, "INVALID_BODY", "The request body must be a JSON object.") }
        return { body }
    } catch {
        return { refused: refuse(400, "INVALID_BODY", "The request body isn't valid JSON.") }
    }
}

/** A refusal the service named, or a fault: logged with `who` was calling, and answered with its reference. */
export async function programFailed(req: Request, error: unknown, name: string, who: Record<string, unknown>) {
    if (isNextInternalError(error)) throw error
    const refusal = knownRefusal(error)
    if (refusal) return refuse(refusal.status, (error as Error).message, refusal.message)
    console.error(`${name} API error:`, error)
    const ref = await AuditLogService.logSystemError({ error, route: new URL(req.url).pathname, method: req.method, extra: who })
    return refuse(500, "SERVER_ERROR", AuditLogService.friendlyErrorMessage(ref))
}

/**
 * Maintenance mode holds programs too (review on #17). It is on while a Super
 * Admin works on the data, a backup's restore among them, and what's stored
 * then could be lost to the restore or change what is being restored. Read
 * live, as a program has no session to carry it, and checked before its
 * token, whose use is itself a write.
 */
export async function underMaintenance() {
    return (await SystemSettingsService.get()).maintenanceMode
}

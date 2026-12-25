/**
 * How the office's tax server is doing (TAX_SERVER_PLAN.md). It runs once a
 * day, so a day without it says little: three do.
 */
export const SILENT_AFTER_DAYS = 3

export type TaxServerHealth = "WAITING" | "CONNECTED" | "PROBLEMS" | "SILENT"

export function taxServerHealth(server: { enrolledAt: Date | null; lastHeardAt: Date | null; lastRunFailed: number }, now: Date): TaxServerHealth {
    if (!server.enrolledAt) return "WAITING"
    // Pairing is hearing from it, so one paired and never heard since goes silent too.
    const heard = server.lastHeardAt ?? server.enrolledAt
    if (now.getTime() - heard.getTime() >= SILENT_AFTER_DAYS * 86_400_000) return "SILENT"
    return server.lastRunFailed > 0 ? "PROBLEMS" : "CONNECTED"
}

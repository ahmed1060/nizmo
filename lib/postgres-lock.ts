/** Postgres's "could not obtain lock" for a NOWAIT, however Prisma wraps it. */
export function lockNotAvailable(error: unknown): boolean {
    const e = error as { code?: string; meta?: { code?: string }; cause?: unknown; message?: string } | null
    return !!e && (e.code === "55P03" || e.meta?.code === "55P03" || /could not obtain lock/.test(e.message ?? "") || lockNotAvailable(e.cause))
}

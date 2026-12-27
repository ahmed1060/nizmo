/**
 * The largest body a program may send (lib/program-api.ts): a batch of
 * punches, or a client's claims, is a few hundred kilobytes. By itself, as
 * the tax agent measures what it sends by it (tax-agent/src/parts.ts).
 */
export const PROGRAM_BODY_LIMIT = 2 * 1024 * 1024

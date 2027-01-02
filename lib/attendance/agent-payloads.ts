import { z } from "zod"

/**
 * What a Local Sync Agent sends (ATTENDANCE_PLAN.md §17). Never a company,
 * never one of our ids for a person: the company is the agent's, and a
 * person is the terminal's own user number, mapped here (§2.3).
 */

/** A wall-clock time as the terminal shows it: "2026-10-01T08:05:00", no zone. */
const wallClock = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/, "a local time, YYYY-MM-DDTHH:mm:ss")

/**
 * Whether a wall-clock time in that shape is one a calendar has: a terminal
 * packs months of 31 days, so a damaged record reads as 30 February, which
 * Date quietly makes 2 March (review on #17). Years as a terminal counts
 * them, from 2000.
 */
export function isRealWallClock(local: string): boolean {
    const at = new Date(`${local}Z`)
    return !isNaN(at.getTime()) && at.toISOString().slice(0, 19) === local && local >= "2000" && local < "2100"
}
const serial = z.string().trim().min(1).max(64)
const count = z.number().int().min(0).max(10_000_000)

export const MAX_DEVICES_PER_HEARTBEAT = 100
export const MAX_PUNCHES_PER_BATCH = 1000

export const heartbeatSchema = z.object({
    agentVersion: z.string().trim().min(1).max(50),
    hostname: z.string().trim().max(200).optional(),
    /** Punches it holds and has not yet delivered. */
    queueDepth: count,
    /** Its own clock, as an instant (ISO 8601 with a zone). */
    clock: z.string().datetime({ offset: true }),
    devices: z.array(z.object({
        serialNumber: serial,
        /** A name for a terminal seen for the first time; an admin can change it here. */
        name: z.string().trim().max(80).optional(),
        model: z.string().trim().max(80).optional(),
        firmware: z.string().trim().max(80).optional(),
        /**
         * What the agent reads it with (PR 301). An agent before part 7's
         * third PR says none, and reads ZKTeco's protocol only.
         */
        protocol: z.enum(["ZKTECO", "HIKVISION"]).optional(),
        /** Whether the agent reached it this time. */
        reachable: z.boolean(),
        error: z.string().max(500).optional(),
        /**
         * The terminal's own clock, read just now. One no calendar has is
         * left out, as if unread: refusing the heartbeat would hold up every
         * punch behind it, round after round.
         */
        clock: wallClock.optional().transform(c => (c && isRealWallClock(c) ? c : undefined)),
        userCount: count.optional(),
        recordCount: count.optional(),
        recordCapacity: count.optional(),
    })).max(MAX_DEVICES_PER_HEARTBEAT),
})
export type Heartbeat = z.infer<typeof heartbeatSchema>

/**
 * Punches are read one at a time (§17.15, PR 686): a terminal can hold a
 * record with no employee number in it, and the whole batch refused for that
 * one would come back every round, with every scan behind it waiting.
 */
export const punchBatchSchema = z.object({ punches: z.array(z.unknown()).min(1).max(MAX_PUNCHES_PER_BATCH) })
export type PunchBatch = z.infer<typeof punchBatchSchema>

/** No control character, and nothing that stands for a byte that couldn't be read: neither is part of a number, and a null can't be stored. */
const legible = (text: string) => !/[\p{Cc}\p{Cs}\uFFFD]/u.test(text)
const punchSerial = serial.refine(legible)
const punchPlace = z.object({ serialNumber: punchSerial, at: wallClock })
/** The terminal's user number: the employee number mapped to a person here. */
const userNumber = z.string().trim().min(1).max(32).refine(legible)
const punchNumber = z.object({ userNumber })

export type SentPunch = { serialNumber: string; userNumber: string; at: string }
/**
 * Why a record can't be read as a punch: it has no employee number, or one
 * that can't be read, its time is one no calendar has, or the rest of it
 * isn't a punch.
 */
export type PunchFault = "NO_NUMBER" | "INVALID_NUMBER" | "INVALID_TIME" | "UNREADABLE"

/** What can be read of a damaged record, to say which one it was. */
function seenOf(sent: unknown): Partial<SentPunch> {
    const field = (name: string) => (typeof sent === "object" && sent !== null ? (sent as Record<string, unknown>)[name] : undefined)
    const place = punchSerial.safeParse(field("serialNumber"))
    const number = userNumber.safeParse(field("userNumber"))
    const at = wallClock.safeParse(field("at"))
    return { ...(place.success && { serialNumber: place.data }), ...(number.success && { userNumber: number.data }), ...(at.success && isRealWallClock(at.data) && { at: at.data }) }
}

/** One record of a batch, or what's wrong with it and what of it can be read. Nothing else in the record is kept. */
export function readPunch(sent: unknown): { punch: SentPunch } | { fault: PunchFault; seen: Partial<SentPunch> } {
    const faulty = (fault: PunchFault) => ({ fault, seen: seenOf(sent) })
    const place = punchPlace.safeParse(sent)
    if (!place.success) return faulty("UNREADABLE")
    // A damaged record: stored, it would land on another day, in a month its own lock doesn't cover.
    if (!isRealWallClock(place.data.at)) return faulty("INVALID_TIME")
    const number = punchNumber.safeParse(sent)
    if (!number.success) {
        const given = (sent as { userNumber?: unknown }).userNumber
        return faulty(given === undefined || given === null || (typeof given === "string" && given.trim() === "") ? "NO_NUMBER" : "INVALID_NUMBER")
    }
    return { punch: { serialNumber: place.data.serialNumber, userNumber: number.data.userNumber, at: place.data.at } }
}

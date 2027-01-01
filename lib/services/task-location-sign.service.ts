import { isIP } from "node:net"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { calculateDistance, extractCoords } from "@/lib/location"
import { networkOf } from "@/lib/network-lookup"
import type { LocationFindings } from "@/lib/task-location-flags"
import { startOfDayIn } from "@/lib/time"
import { verifyAttestation, type AttestationResult } from "@/lib/attendance/attestation"
import { taskLocationChallenge } from "@/lib/attendance/signed-text"
import type { SentAppSigns } from "@/lib/validations/task-location-signs.schema"
import { AttendanceChallengeService } from "./attendance-challenge.service"
import { SystemSettingsService } from "./system-settings.service"
import { checkTarget } from "./task-check-target"

/**
 * The signs of a fake location sent from a task (LATER_CHANGES_PLAN.md
 * §7.83): a row for each new one, from a browser or from the app, with the
 * reading as sent, the address it came from, what the app said of it, and
 * what was found; kept beside the task and never on it.
 *
 * It only watches: the location is saved before any of this, and no verdict,
 * attendance or notice reads it. task-location-watch.service.ts reads it out,
 * to the Super Admin, and to a task's reviewers once SystemSettings.showTaskLocationSigns
 * is on.
 */

type SentTask = { id: string; companyId: string | null; comments: unknown }

type Added = { date: string; location: string; locationName?: unknown; verificationStatus?: unknown }

/** The location this person has just added: the task as saved ends with it, among theirs. */
function justAdded(comments: unknown, userId: string): Added | null {
    const entry = (Array.isArray(comments) ? comments : []).findLast(c => c?.type === "LOCATION_ADDED" && c.authorId === userId)
    return typeof entry?.date === "string" && typeof entry.location === "string" ? entry : null
}

/** The reading the proof covers, as the page sent it; null for a location typed by hand or broken. */
function readingOf(location: string): { latitude: number; longitude: number; accuracy: number } | null {
    try {
        const { latitude, longitude, accuracy } = JSON.parse(location)
        return [latitude, longitude, accuracy].every(n => typeof n === "number") ? { latitude, longitude, accuracy } : null
    } catch {
        return null
    }
}

/** The reading as it was sent, digit for digit, to compare and to keep; what it doesn't say is null. */
function sentReading(location: string): { latitude: number | null; longitude: number | null; accuracyMeters: number | null } {
    const coords = extractCoords(location)
    let accuracy: unknown
    try {
        accuracy = JSON.parse(location).accuracy
    } catch { /* Written by hand: no accuracy. */ }
    const finite = (n: unknown) => typeof n === "number" && Number.isFinite(n) ? n : null
    return { latitude: finite(coords?.lat), longitude: finite(coords?.lng), accuracyMeters: finite(accuracy) }
}

/** Where it says it is, in words: the address the page found, or its coordinates. */
export function placeOf(entry: { location?: unknown; locationName?: unknown }): string | null {
    if (typeof entry.locationName === "string" && entry.locationName.trim()) return entry.locationName
    if (typeof entry.location !== "string") return null
    try {
        const sent = JSON.parse(entry.location)
        for (const name of [sent?.address, sent?.name]) if (typeof name === "string" && name.trim()) return name
    } catch { /* Not JSON: coordinates, or a link. */ }
    const coords = extractCoords(entry.location)
    return coords ? `${coords.lat}, ${coords.lng}` : null
}

export class TaskLocationSignService {
    /** Whether Google and Apple are asked about the app, the Super Admin's switch. */
    static async checksApp(): Promise<boolean> {
        return (await SystemSettingsService.get()).taskLocationAppCheck
    }

    /**
     * Keeps the location just saved, where it came from and what the app said
     * of it, and gives back the checks, to run once the person has their
     * answer: earlier locations are looked through, and Google or a lookup
     * service asked over the network, and nobody waits for it. Null when
     * there's nothing to check. `sent` is null from a browser.
     *
     * Where it came from is the request's own word: one made by hand can leave
     * the app out, or claim it, and a claim is what the proof is for.
     */
    static async keep(task: SentTask, userId: string, sent: SentAppSigns | null, address: string): Promise<(() => Promise<void>) | null> {
        const added = justAdded(task.comments, userId)
        if (!added || !task.companyId) return null
        const checks = !!sent && await TaskLocationSignService.checksApp()
        const reading = sentReading(added.location)
        const sentAt = new Date(added.date)
        const ip = isIP(address) ? address : null
        const { id } = await prisma.taskLocationSign.create({
            data: {
                companyId: task.companyId, taskId: task.id, userId, sentAt, ...reading, ip,
                platform: sent?.platform ?? null, mocked: sent?.mocked ?? null, proofReason: !sent ? null : checks ? "WAITING" : "OFF",
            },
            select: { id: true },
        })
        return async () => {
            // Each on its own: Google not answering leaves the rest found, and the other way round.
            const done = await Promise.allSettled([
                TaskLocationSignService.find(id, task.id, userId, added, { ...reading, ip, sentAt }, sent),
                ...(sent && checks ? [TaskLocationSignService.check(id, task.id, userId, sent, added.location)] : []),
            ])
            for (const one of done) if (one.status === "rejected") console.error("Task location check failed", one.reason)
        }
    }

    /** What the location itself gives away: numbers sent before, its network, and how far it was. */
    private static async find(id: string, taskId: string, userId: string, added: Added, row: { latitude: number | null; longitude: number | null; accuracyMeters: number | null; ip: string | null; sentAt: Date }, sent: SentAppSigns | null) {
        const task = await prisma.task.findUnique({
            where: { id: taskId },
            select: { location: true, place: { select: { latitude: true, longitude: true, radiusMeters: true } }, company: { select: { timezone: true } } },
        })
        // Gone meanwhile, and its row with it.
        if (!task) return
        const at = row.latitude === null || row.longitude === null ? null : { lat: row.latitude, lng: row.longitude }
        const [earlier, target, network, phone] = await Promise.all([
            // On another day where the company is: a double press isn't one sent again.
            at && prisma.taskLocationSign.findFirst({
                where: { userId, latitude: at.lat, longitude: at.lng, accuracyMeters: row.accuracyMeters, sentAt: { lt: startOfDayIn(row.sentAt, task.company?.timezone || undefined) } },
                orderBy: { sentAt: "desc" },
                select: { id: true, sentAt: true },
            }),
            checkTarget(task),
            networkOf(row.ip),
            sent?.keyFingerprint ? prisma.checkInPhone.findFirst({ where: { userId, keyFingerprint: sent.keyFingerprint }, select: { model: true } }) : null,
        ])
        const findings: LocationFindings = {
            repeated: !!earlier,
            repeatOf: earlier ? { id: earlier.id, at: earlier.sentAt.toISOString() } : null,
            vpn: !!network && "vpn" in network && network.vpn,
            network,
            place: placeOf(added),
            verdict: typeof added.verificationStatus === "string" ? added.verificationStatus : null,
            meters: at && target ? Math.round(calculateDistance(target.coords, at)) : null,
            phone: phone?.model ?? null,
        }
        await prisma.taskLocationSign.updateMany({ where: { id }, data: { browserSigns: findings as Prisma.InputJsonObject } })
    }

    private static async check(id: string, taskId: string, userId: string, sent: SentAppSigns, location: string) {
        const { verified, reason } = await TaskLocationSignService.proofOf(taskId, userId, sent, location)
        // Gone with its task meanwhile, there's nothing to write on.
        await prisma.taskLocationSign.updateMany({ where: { id }, data: { verified, proofReason: reason } })
    }

    private static async proofOf(taskId: string, userId: string, sent: SentAppSigns, location: string): Promise<AttestationResult> {
        const reading = readingOf(location)
        if (!sent.nonce || !sent.token || !reading) return { verified: false, reason: "MISSING" }
        // Used up before Google or Apple is asked anything, as for a check-in.
        if (!(await AttendanceChallengeService.claim(userId, "TASK_LOCATION", sent.nonce))) return { verified: false, reason: "CHALLENGE_INVALID" }
        // A phone not registered for attendance sends a location as any does. An iPhone's proof
        // is checked with the key kept as it registered, so without one it's NO_ATTESTED_KEY.
        const phone = sent.keyFingerprint ? await prisma.checkInPhone.findFirst({
            where: { userId, keyFingerprint: sent.keyFingerprint },
            select: { appAttestKey: true, appAttestCounter: true, appAttestEnvironment: true },
        }) : null
        // The key's new counter isn't kept: it's the check-ins' to move on, and one overtaken by a
        // task's location on its way would fail there. The number, used once, already stops a replay.
        return verifyAttestation({
            platform: sent.platform, token: sent.token, purpose: "TASK_LOCATION", phone,
            challenge: taskLocationChallenge({ nonce: sent.nonce, taskId, ...reading, mocked: sent.mocked }),
        })
    }
}

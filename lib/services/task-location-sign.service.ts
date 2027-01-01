import { prisma } from "@/lib/prisma"
import { verifyAttestation, type AttestationResult } from "@/lib/attendance/attestation"
import { taskLocationChallenge } from "@/lib/attendance/signed-text"
import type { SentAppSigns } from "@/lib/validations/task-location-signs.schema"
import { AttendanceChallengeService } from "./attendance-challenge.service"
import { SystemSettingsService } from "./system-settings.service"

/**
 * The signs of a fake location sent from a task (LATER_CHANGES_PLAN.md
 * §7.83): a row for each new one, from a browser or from the app, with what
 * the app said of it, kept beside the task and never on it.
 *
 * It only watches: the location is saved before any of this, and no verdict,
 * attendance or notice reads it. Nothing reads it out yet either: what does
 * asks SystemSettings.showTaskLocationSigns first, unless it's for the Super
 * Admin.
 */

type SentTask = { id: string; companyId: string | null; comments: unknown }

/** The location this person has just added: the task as saved ends with it, among theirs. */
function justAdded(comments: unknown, userId: string): { date: string; location: string } | null {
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

export class TaskLocationSignService {
    /** Whether Google and Apple are asked about the app, the Super Admin's switch. */
    static async checksApp(): Promise<boolean> {
        return (await SystemSettingsService.get()).taskLocationAppCheck
    }

    /**
     * Keeps the location just saved, where it came from and what the app said
     * of it, and gives back the check of its proof, to run once the person has
     * their answer: Google is asked over the network, and nobody waits for it.
     * Null when there's nothing to check. `sent` is null from a browser.
     *
     * Where it came from is the request's own word: one made by hand can leave
     * the app out, or claim it, and a claim is what the proof is for.
     */
    static async keep(task: SentTask, userId: string, sent: SentAppSigns | null): Promise<(() => Promise<void>) | null> {
        const added = justAdded(task.comments, userId)
        if (!added || !task.companyId) return null
        const checks = !!sent && await TaskLocationSignService.checksApp()
        const { id } = await prisma.taskLocationSign.create({
            data: {
                companyId: task.companyId, taskId: task.id, userId, sentAt: new Date(added.date),
                platform: sent?.platform ?? null, mocked: sent?.mocked ?? null, proofReason: !sent ? null : checks ? "WAITING" : "OFF",
            },
            select: { id: true },
        })
        if (!sent || !checks) return null
        return () => TaskLocationSignService.check(id, task.id, userId, sent, added.location)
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

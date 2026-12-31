import { createHash } from "node:crypto"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { AttendanceChallengeService } from "./attendance-challenge.service"
import { AttendanceLocationService } from "./attendance-location.service"
import { recomputeAfter } from "./attendance-recompute"
import { LOCK_WAIT, lockPunchMonths, lockedMonths } from "./attendance-lock"
import { RefusalAlerts } from "./attendance-refusal-alerts"
import { parsePhoneKey, signatureValid } from "@/lib/attendance/phone-keys"
import { checkInText, type FaceResult } from "@/lib/attendance/signed-text"
import { encryptFacePhoto, isJpeg } from "@/lib/face-photo-crypto"
import { FaceVerificationService } from "./face-verification.service"
import { isPrototypeModel, prototypeAllowed } from "@/lib/attendance/face-prototype-gate"
import { MAX_PHOTO_BYTES } from "./face-review.service"
import { attestationMode, verifyAttestation, type AttestationResult } from "@/lib/attendance/attestation"
import { judgeCheckIn, type FlagReason } from "@/lib/attendance/check-in-rules"
import { addDays, formatMinutes, toDateString } from "@/lib/attendance/calendar"
import { localToInstant } from "@/lib/attendance/punch-import"
import { employmentSpans, suspensionSpans } from "@/lib/employment"
import { assignPunches } from "@/lib/attendance/engine"
import { AttendanceEngineService } from "./attendance-engine.service"
import { DEFAULT_TIME_ZONE, offsetMsIn } from "@/lib/time"

/**
 * Checking in with the app (ATTENDANCE_PLAN.md §9.2, §9.4, §9.6).
 *
 * The app asks for a one-time number, takes a location fix, and signs the
 * number and the fix with the phone's key. Here the signature is checked
 * against the phone this person registered, the number is used up, and the
 * rules (lib/attendance/check-in-rules.ts) decide: refused, flagged, held
 * for the phone's approval, or accepted. The time is the server's, never the
 * phone's: a phone's clock is the phone owner's to set.
 *
 * A refusal is recorded for the integrity view and counts for nothing. Any
 * other outcome is a punch, the evidence stored with it; only an accepted
 * one counts until a person decides (P3.4).
 */

export type CheckInInput = {
    nonce: string
    /** The fingerprint of the key that signed: which of the person's phones this is. */
    keyFingerprint: string
    signature: string
    latitude: number
    longitude: number
    accuracyMeters: number
    mocked: boolean
    direction?: "IN" | "OUT" | null
    attestation?: string | null
    /** The phone's face check, when face verification is in use for the person (§9.5). */
    face?: FaceResult | null
    /** The last frame of a failed face check, JPEG base64, for the reviewer (§13.8). */
    faceFrame?: string | null
}

export type CheckInResult =
    | { outcome: "REFUSED"; reason: string }
    | {
        outcome: "ACCEPTED" | "FLAGGED" | "HELD"; reasons: FlagReason[]; place: { id: string; name: string }; distanceMeters: number; at: string
        /**
         * The day's first check-in, past its start and its grace: the app offers to ask for permission hours (§13.6).
         * The date is the shift's, which for a night shift's arrival after midnight is the day before (review on #61).
         * The minutes are those no permission asked for or granted covers, and ask is the first stretch of them.
         */
        late: Lateness | null
    }

export type Lateness = { minutes: number; startsAt: string; date: string; ask: { start: string; end: string } }

function fail(code: string): never {
    throw new Error(code)
}

/** Signed by the phone; shared with the check-in screen so the two always agree. */
export { checkInText }

const STATUS = { ACCEPTED: "ACCEPTED", FLAGGED: "FLAGGED", HELD: "PENDING_DEVICE" } as const

export class AttendanceCheckInService {
    static async checkIn(companyId: string, userId: string, input: CheckInInput, ip: string | null, now = new Date()): Promise<CheckInResult> {
        // The phone by its key; its status is read again under the lock below.
        const phone = await prisma.checkInPhone.findFirst({
            where: { userId, keyFingerprint: input.keyFingerprint },
            select: { id: true, status: true, publicKey: true, platform: true, appAttestKey: true, appAttestCounter: true, appAttestEnvironment: true },
        })
        // A key we don't know can't be checked: there is nothing to check it with.
        const key = phone ? parsePhoneKey(phone.publicKey) : null
        const badSignature = !!phone && !(key && signatureValid(key.key, checkInText(input), input.signature))
        // The number used up first, even for a bad signature: one recorded
        // failure per number given, never one per request replayed (review on
        // #22). Then Google and Apple only for a request that could count: our
        // phone, its signature, and the one copy of it that had the number.
        // Anything else is refused without a call that spends the app's quota
        // (reviews on #26, #65).
        if (!(await AttendanceChallengeService.claim(userId, "CHECK_IN", input.nonce, now))) fail("PHONE_CHALLENGE_INVALID")
        const worthAsking = !!phone && !badSignature
        let attestation: AttestationResult = worthAsking
            ? await verifyAttestation({ platform: phone.platform, token: input.attestation, challenge: input.nonce, purpose: "CHECK_IN", phone })
            : { verified: false, reason: "NOT_CHECKED" }
        // Face verification, when it is in use for the person (§9.5): the result
        // the phone signed, and the frame of a failed check if it matches its hash.
        // While a re-verification photo waits, the app still matches against the
        // approved templates and keeps the new ones aside until approval
        // (lib/mobile/face.ts), so check-ins keep working (§9.5, review on #27).
        const faceStatus = worthAsking ? await FaceVerificationService.statusFor(userId) : null
        // Matched against the face approved on the phone that signed: one still waiting for approval has none
        // of its own, whatever the phone it replaces had (review on #49).
        const faceRequired = !!faceStatus?.active && phone?.status === "ACTIVE"
        // Asked of the person, who consented, but with no approved face on this phone to match against: a
        // new phone (the face data never left the old one), or its photo waiting or rejected. Flagged until
        // it has one: otherwise changing phone turned the face check off (§9.3).
        const faceNotSetUp = !!faceStatus && faceStatus.required && !!faceStatus.consent && !faceRequired
        const frame = faceRequired ? frameOf(input) : null
        const company = await prisma.company.findUnique({ where: { id: companyId }, select: { timezone: true } })
        const timeZone = company?.timezone ?? DEFAULT_TIME_ZONE
        const local = new Date(now.getTime() + offsetMsIn(now, timeZone)).toISOString().slice(0, 19)

        const out = await prisma.$transaction(async tx => {
            if (badSignature) {
                await AttendanceCheckInService.refuse(tx, companyId, userId, phone!.id, "BAD_SIGNATURE", ip, now)
                return { result: null, counts: false }
            }
            // The same lock a phone's approval, rejection or revocation takes:
            // the phone's state can't change between reading it and storing
            // the check-in (review on #22).
            await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`
            const current = phone ? await tx.checkInPhone.findUnique({ where: { id: phone.id }, select: { status: true } }) : null
            // App Attest's counter, moved on only if it is still below this one: the
            // verifier read it before the lock, and a stale read must not count twice.
            if (phone && attestation.appAttest) {
                const { count } = await tx.checkInPhone.updateMany({
                    where: { id: phone.id, appAttestCounter: { lt: attestation.appAttest.counter } },
                    data: { appAttestCounter: attestation.appAttest.counter },
                })
                if (count === 0) attestation = { verified: false, reason: "BAD_COUNTER" }
            }
            const waiting = await tx.checkInPhone.count({ where: { userId, status: "PENDING" } })
            const places = await AttendanceLocationService.forPerson(companyId, userId)
            const verdict = judgeCheckIn({
                phone: current,
                newPhoneWaiting: waiting > 0,
                fix: { latitude: input.latitude, longitude: input.longitude, accuracyMeters: input.accuracyMeters },
                mocked: input.mocked,
                attestation: { verified: attestation.verified, required: attestationMode() === "required" },
                // A result from the free prototype counts only where a test deployment allows it.
                face: { required: faceRequired, verified: !!input.face?.verified && (!isPrototypeModel(input.face.modelVersion) || prototypeAllowed()), notSetUp: faceNotSetUp },
                places, ip,
            })
            if (verdict.outcome === "REFUSED") {
                await AttendanceCheckInService.refuse(tx, companyId, userId, phone?.id ?? null, verdict.reason, ip, now, { latitude: input.latitude, longitude: input.longitude, accuracyMeters: input.accuracyMeters })
                return { result: { outcome: "REFUSED" as const, reason: verdict.reason }, counts: false }
            }

            // A month whose payroll is approved takes no more attendance, as for every other punch.
            const months = await lockPunchMonths(tx, companyId, userId, local)
            if ((await lockedMonths(tx, companyId, months)).size > 0) {
                await AttendanceCheckInService.refuse(tx, companyId, userId, phone!.id, "MONTH_LOCKED", ip, now)
                return { result: { outcome: "REFUSED" as const, reason: "MONTH_LOCKED" }, counts: false }
            }

            const punch = await tx.attendancePunch.create({
                select: { id: true },
                data: {
                    companyId, userId, source: "MOBILE",
                    // One punch per number signed: the number is used once, so its hash is the punch's identity.
                    sourceKey: createHash("sha256").update(input.nonce).digest("hex"),
                    phoneId: phone!.id, workLocationId: verdict.place.id,
                    punchAtLocal: new Date(`${local}Z`), punchAt: now, resolvedWithTimeZone: timeZone,
                    direction: input.direction ?? null,
                    status: STATUS[verdict.outcome], flagReasons: verdict.reasons,
                    checkIn: {
                        latitude: input.latitude, longitude: input.longitude, accuracyMeters: input.accuracyMeters,
                        distanceMeters: verdict.distanceMeters, ip, attested: attestation.verified, attestationReason: attestation.reason,
                        // The result only, never the face (§9.5).
                        ...(faceRequired ? { face: input.face ? { verified: input.face.verified, score: input.face.score, liveness: input.face.liveness, modelVersion: input.face.modelVersion, attempts: input.face.attempts } : null } : {}),
                    },
                },
            })
            // The failed check's frame, kept encrypted only while the flag is open (§13.8).
            if (frame && verdict.reasons.includes("FACE_UNVERIFIED")) {
                await tx.faceFrame.create({ data: { punchId: punch.id, companyId, userId, photo: new Uint8Array(frame) } })
            }
            return {
                result: { outcome: verdict.outcome, reasons: verdict.reasons, place: { id: verdict.place.id, name: verdict.place.name }, distanceMeters: verdict.distanceMeters, at: local, late: null },
                counts: verdict.outcome === "ACCEPTED",
                punchId: punch.id,
            }
        // A dozen round trips to the database and maybe a failed face check's frame: not to be lost to Prisma's
        // default 5 s from Vercel's region to the database's, as the face check's photo was (production, 5 October).
        }, { ...LOCK_WAIT, maxWait: 10_000 })
        if (!out.result || out.result.outcome === "REFUSED") {
            // Whether the company's have suddenly risen (§13.4). What the person is told doesn't hang on it.
            await RefusalAlerts.check(companyId, now).catch(e => console.error("Refused check-ins check failed", e))
        }
        if (!out.result) fail("PHONE_SIGNATURE_INVALID")
        if (out.result.outcome === "REFUSED") return out.result
        // The day rebuilt and the lateness measured side by side: the lateness reads the punches and the plan,
        // nothing the rebuild writes, and one after the other they kept the person waiting.
        const [, late] = await Promise.all([
            // From the day before: a check-in after midnight can end the night shift that began then.
            out.counts ? recomputeAfter(companyId, addDays(local.slice(0, 10), -1), [userId]) : null,
            AttendanceCheckInService.lateness(companyId, userId, out.punchId!, local),
        ])
        return { ...out.result, late }
    }

    /**
     * How late this check-in is, when it is the first of its working day:
     * minutes past the start, if past the policy's grace. The day is the
     * shift it belongs to, as the engine groups punches (assignPunches), so a
     * night shift's arrival after midnight is measured against the night it
     * starts, and the morning's check-out from last night's shift doesn't
     * count as this evening's first (review on #24). Null otherwise — a
     * later check-in, a rest day, no schedule, or lateness not charged at all,
     * when asking for permission would be pointless.
     */
    static async lateness(companyId: string, userId: string, punchId: string, local: string): Promise<Lateness | null> {
        const date = local.slice(0, 10)
        // Two days back: an arrival after midnight is the day before's night, and that night's own
        // morning check-out, earlier the same day, is the night before's (review on #61).
        const days = [addDays(date, -2), addDays(date, -1), date, addDays(date, 1)]
        const [{ plans, latenessOn }, nearby] = await Promise.all([
            AttendanceEngineService.expectedFor(companyId, userId, days),
            prisma.attendancePunch.findMany({
                where: {
                    userId, voidedAt: null, status: { in: ["ACCEPTED", "FLAGGED", "PENDING_DEVICE"] },
                    punchAtLocal: { gte: new Date(`${days[0]}T00:00:00Z`), lt: new Date(`${addDays(days.at(-1)!, 1)}T00:00:00Z`) },
                },
                select: { id: true, punchAtLocal: true, direction: true },
            }),
        ])
        const grouped = assignPunches(nearby.map(p => ({ id: p.id, at: p.punchAtLocal.toISOString().slice(0, 19), direction: p.direction })), plans)
        const [day, punches] = [...grouped].find(([, list]) => list.some(p => p.id === punchId)) ?? []
        if (!day || !punches || punches[0].id !== punchId) return null
        const expected = plans.get(day)
        const rule = latenessOn(day)
        if (expected?.kind !== "WORK" || !rule?.enabled) return null
        if (await AttendanceCheckInService.latenessWaived(companyId, userId, day)) return null
        // Minutes from the start of the shift's own day, past midnight included.
        const daysAfter = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000
        const arrival = daysAfter * 1440 + Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16))
        // What permission hours asked for or granted leave of it, as the engine counts them (coveredMinutes):
        // only where their times overlap, so 09:00–09:15 leaves 09:15–10:00 of a 10:00 arrival (review on #61).
        const asked = await prisma.permissionRequest.findMany({
            where: { companyId, userId, date: new Date(`${day}T00:00:00Z`), type: "LATE_ARRIVAL", status: { in: ["PENDING", "APPROVED"] } },
            select: { startMinutes: true, endMinutes: true },
        })
        const gaps = uncovered(expected.hours.startMinutes, arrival, asked)
        const minutes = gaps.reduce((sum, [from, to]) => sum + to - from, 0)
        if (minutes <= rule.graceMinutes) return null
        const [from, to] = gaps[0]
        return { minutes, startsAt: formatMinutes(expected.hours.startMinutes), date: day, ask: { start: formatMinutes(from % 1440), end: formatMinutes(to % 1440) } }
    }

    /**
     * Whether lateness that day costs nothing anyway, as the engine measures
     * it (deriveMonth, measureDay): on approved leave, suspended for the whole
     * day or not employed on it, already excused on the exceptions screen, or
     * on an approved mission by days or from the start of the day (§6.10, PR 281).
     * Offering permission hours would spend allowance on nothing (review on
     * #24). Permission hours already asked for are the caller's to weigh: they
     * excuse only the times they cover (review on #61).
     */
    static async latenessWaived(companyId: string, userId: string, day: string): Promise<boolean> {
        return (await this.latenessWaivedFor(companyId, [{ userId, date: day }], { permissions: false })).has(`${userId}|${day}`)
    }

    /**
     * latenessWaived for many people and days at once: five queries however
     * many, for the reminder job (review on #25). The keys of the waived ones,
     * as "userId|date". Unless told otherwise, a late-arrival permission asked
     * for or granted that day waives it too: whoever asked expects to be late.
     * So does a mission by days or from the start of the day, approved, or
     * asked for unless told otherwise: no arrival is due (§6.10, decision 17).
     */
    static async latenessWaivedFor(companyId: string, pairs: readonly { userId: string; date: string }[], { permissions: countPermissions = true } = {}): Promise<Set<string>> {
        const waived = new Set<string>()
        if (pairs.length === 0) return waived
        const userIds = [...new Set(pairs.map(p => p.userId))]
        const days = [...new Set(pairs.map(p => p.date))].sort()
        const asDates = days.map(d => new Date(`${d}T00:00:00Z`))
        const [leave, permissions, excused, people, company, missions] = await Promise.all([
            prisma.dayOffRequest.findMany({
                where: {
                    userId: { in: userIds }, status: "APPROVED", date: { lte: new Date(`${days.at(-1)}T23:59:59Z`) },
                    OR: [{ endDate: { gte: asDates[0] } }, { endDate: null, date: { gte: asDates[0] } }],
                },
                select: { userId: true, date: true, endDate: true },
            }),
            countPermissions
                ? prisma.permissionRequest.findMany({ where: { companyId, userId: { in: userIds }, date: { in: asDates }, type: "LATE_ARRIVAL", status: { in: ["PENDING", "APPROVED"] } }, select: { userId: true, date: true } })
                : [],
            prisma.attendanceDayDecision.findMany({ where: { companyId, userId: { in: userIds }, date: { in: asDates }, outcome: "EXCUSED", subject: "LATENESS" }, select: { userId: true, date: true } }),
            prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, EmploymentEvent: { select: { type: true, effectiveFrom: true, deductSuspension: true, createdAt: true } } } }),
            prisma.company.findUnique({ where: { id: companyId }, select: { timezone: true } }),
            prisma.missionRequest.findMany({
                where: {
                    companyId, userId: { in: userIds }, status: { in: countPermissions ? ["PENDING", "APPROVED"] : ["APPROVED"] },
                    OR: [{ kind: "DAYS" }, { hoursPart: "FROM_START" }],
                    startDate: { lte: asDates.at(-1) }, endDate: { gte: asDates[0] },
                },
                select: { userId: true, startDate: true, endDate: true },
            }),
        ])
        const timeZone = company?.timezone ?? DEFAULT_TIME_ZONE
        const asked = new Set([...permissions, ...excused].map(r => `${r.userId}|${toDateString(r.date)}`))
        const spans = new Map(people.map(p => {
            const events = p.EmploymentEvent as Parameters<typeof employmentSpans>[0]
            return [p.id, events.length === 0 ? null : { employed: employmentSpans(events), suspended: suspensionSpans(events) }]
        }))
        for (const { userId, date: day } of pairs) {
            const key = `${userId}|${day}`
            if (asked.has(key)) { waived.add(key); continue }
            if (leave.some(l => l.userId === userId && toDateString(l.date) <= day && day <= toDateString(l.endDate ?? l.date))) { waived.add(key); continue }
            if (missions.some(m => m.userId === userId && toDateString(m.startDate) <= day && day <= toDateString(m.endDate))) { waived.add(key); continue }
            const mine = spans.get(userId)
            if (!mine) continue
            const dayStart = localToInstant(`${day}T00:00:00`, timeZone), nextStart = localToInstant(`${addDays(day, 1)}T00:00:00`, timeZone)
            const touches = (s: { from: Date; to: Date | null }) => s.from < nextStart && (s.to === null || s.to > dayStart)
            const covers = (s: { from: Date; to: Date | null }) => s.from <= dayStart && (s.to === null || s.to >= nextStart)
            if (!mine.employed.some(touches) || mine.suspended.some(covers)) waived.add(key)
        }
        return waived
    }

    private static async refuse(db: Prisma.TransactionClient, companyId: string, userId: string, phoneId: string | null, reason: string, ip: string | null, at: Date, details?: Prisma.InputJsonValue) {
        await db.checkInRefusal.create({ data: { companyId, userId, phoneId, reason, ip, at, ...(details && { details }) } })
    }
}

/** The stretches of from–to that none of the spans covers, in order; minutes from the same midnight. */
function uncovered(from: number, to: number, spans: readonly { startMinutes: number; endMinutes: number }[]): [number, number][] {
    const gaps: [number, number][] = []
    let reach = from
    for (const span of [...spans].sort((a, b) => a.startMinutes - b.startMinutes)) {
        if (span.startMinutes > reach) gaps.push([reach, Math.min(span.startMinutes, to)])
        reach = Math.max(reach, span.endMinutes)
        if (reach >= to) break
    }
    if (reach < to) gaps.push([reach, to])
    return gaps.filter(([a, b]) => b > a)
}

/**
 * The frame sent with a failed face check, encrypted, when it is a photo and
 * is the one the phone signed for; null otherwise. A frame that doesn't match
 * is dropped, not refused: the check-in is flagged either way.
 */
function frameOf(input: CheckInInput): Buffer | null {
    if (!input.faceFrame || !input.face || input.face.verified || !input.face.frameSha256) return null
    const photo = Buffer.from(input.faceFrame, "base64")
    if (photo.length === 0 || photo.length > MAX_PHOTO_BYTES || !isJpeg(photo)) return null
    if (createHash("sha256").update(photo).digest("hex") !== input.face.frameSha256) return null
    return encryptFacePhoto(photo)
}

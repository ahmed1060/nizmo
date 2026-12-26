import { prisma } from "@/lib/prisma"
import { grantFor, type Actor } from "@/lib/permissions/can"
import type { Scope } from "@/lib/permissions/catalogue"
import { seenAt } from "@/lib/permissions/home"
import { sessionHasModule } from "@/lib/features/require"
import { teamMemberWhere } from "@/lib/team-scope"
import { LATE_MARGIN_MINUTES } from "@/lib/attendance/engine"
import { addDays } from "@/lib/attendance/calendar"
import { policyOn } from "@/lib/attendance/policy"
import { offsetMsIn } from "@/lib/time"
import { AttendanceEngineService, type LiveDay } from "./attendance-engine.service"
import { AttendancePolicyService } from "./attendance-policy.service"

/** How someone's day reads so far, in one word. `NONE` is no punch yet; `IN_REVIEW`, one a person still has to accept. */
export type OwnState = "NONE" | "IN_REVIEW" | "ON_TIME" | "LATE" | "HERE" | "LEAVE" | "REST" | "HOLIDAY" | "MISSION"
export type OwnToday = { state: OwnState; arrived: string | null; left: string | null; lateMinutes: number }
/** How many of those due today have come, are away, and haven't punched yet. */
export type TeamToday = { came: number; onLeave: number; onMission: number; notYet: number }

type Viewer = Actor & { id: string; companyId?: string | null; featureAccess?: unknown }

/**
 * Today's attendance for Home (LATER_CHANGES_PLAN.md §7.74): one's own punch,
 * and, for whoever sees other people's attendance, how many have come, as far
 * as they see it. Read once for both.
 *
 * A finished day is kept by the engine the night after it, so today is worked
 * out here by the same rules, from the punches there are. A terminal's reach
 * Nizmo some minutes after they're made.
 *
 * `own` is null for whoever has no attendance: an owner, as they have no My
 * attendance, someone not employed, or a company with no punches yet. `team`
 * is null for whoever sees no one else's. `show` is what their Home has: their
 * own, and others' at the scope picked, or none. `companyId` is the company the
 * Super Admin looks at, who has none of their own.
 */
export async function attendanceToday(viewer: Viewer, companyId: string | null | undefined, timeZone: string, now = new Date(), show: { own: boolean; team: Scope | null } = { own: true, team: "COMPANY" }): Promise<{ own: OwnToday | null; team: TeamToday | null }> {
    const superAdmin = viewer.role === "SUPER_ADMIN"
    const company = superAdmin ? companyId : viewer.companyId
    if (!company || !sessionHasModule({ user: viewer }, "ATTENDANCE")) return { own: null, team: null }
    const scope = show.team === null ? null : grantFor(seenAt(viewer, show.team), "attendance.view_team")
    const showOwn = show.own && !superAdmin
    if (!showOwn && scope === null) return { own: null, team: null }

    const local = new Date(now.getTime() + offsetMsIn(now, timeZone)).toISOString().slice(0, 19)
    const today = local.slice(0, 10)
    // Whose days: theirs alone, or everyone's they see who still works there, theirs among them.
    const people = scope === null ? [viewer.id] : (await prisma.user.findMany({
        where: {
            companyId: company, status: { notIn: ["DELETED", "ARCHIVED", "SUSPENDED"] },
            ...(scope === "TEAM" ? teamMemberWhere(viewer.id) : {}),
        },
        select: { id: true },
    })).map(p => p.id)
    const days = await AttendanceEngineService.liveDays(company, today, timeZone, people)

    const team = scope === null ? null : teamOf(days.filter(d => d.date === today))
    const mine = !showOwn ? undefined : ownDay(days.filter(d => d.userId === viewer.id), today, local)
    if (!mine) return { own: null, team }
    const [versions, waiting] = await Promise.all([
        AttendancePolicyService.versions(company),
        // A check-in from the phone that's flagged, or waits for the phone's approval: made, but not counted yet.
        mine.punches > 0 ? 0 : prisma.attendancePunch.count({
            where: {
                userId: viewer.id, voidedAt: null, status: { in: ["FLAGGED", "PENDING_DEVICE"] },
                punchAtLocal: { gte: new Date(`${mine.date}T00:00:00Z`), lt: new Date(`${addDays(mine.date, 1)}T00:00:00Z`) },
            },
        }),
    ])
    return { own: ownOf(mine, policyOn(versions, mine.date)?.body.lateness ?? null, waiting > 0), team }
}

/**
 * The day of theirs that's going on: today, or last night's shift until its
 * end, and a while after it for a late departure, while today has no punch.
 */
export function ownDay(days: readonly LiveDay[], today: string, local: string): LiveDay | undefined {
    const now = days.find(d => d.date === today)
    const before = days.find(d => d.date !== today)
    const minutes = Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16))
    if (before?.endMinutes && before.endMinutes > 1440 && before.punches > 0 && !now?.punches
        && minutes <= before.endMinutes - 1440 + LATE_MARGIN_MINUTES) return before
    return now
}

/** One's own day in a word: late only past the policy's grace, and never where lateness isn't counted. */
export function ownOf(day: LiveDay, lateness: { enabled: boolean; graceMinutes: number } | null, waiting: boolean): OwnToday | null {
    // Nothing to say to someone suspended for the whole day.
    if (day.status === "SUSPENDED") return null
    const times = { arrived: day.firstIn, left: day.lastOut, lateMinutes: 0 }
    const is = (state: OwnState) => ({ state, ...times })
    if (day.status === "LEAVE" || day.status === "REST" || day.status === "HOLIDAY" || day.status === "MISSION") return is(day.status)
    if (day.punches === 0) return is(waiting ? "IN_REVIEW" : "NONE")
    // No shift to be on time for: a day off worked, or no schedule. A departure alone is a mission from the start of the day.
    if (day.endMinutes === null) return is("HERE")
    if (!day.firstIn) return is("MISSION")
    if (day.lateMinutes === 0) return is("ON_TIME")
    if (lateness && !lateness.enabled) return is("HERE")
    return day.lateMinutes <= (lateness?.graceMinutes ?? 0) ? is("ON_TIME") : { ...is("LATE"), lateMinutes: day.lateMinutes }
}

/** Those with work today, and whoever came anyway. Null with no days to read: a company with no punches yet. */
export function teamOf(days: readonly LiveDay[]): TeamToday | null {
    if (days.length === 0) return null
    const of = (test: (d: LiveDay) => boolean) => days.filter(test).length
    return {
        came: of(d => d.punches > 0 && d.status !== "LEAVE" && d.status !== "MISSION" && d.status !== "SUSPENDED"),
        onLeave: of(d => d.status === "LEAVE"),
        onMission: of(d => d.status === "MISSION"),
        // No schedule, a day off or a holiday: nobody's expected.
        notYet: of(d => d.punches === 0 && d.status === "ABSENT"),
    }
}

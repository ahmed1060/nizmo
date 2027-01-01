import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { dayRange } from "@/lib/day-range"
import { DEFAULT_TIME_ZONE } from "@/lib/time"
import type { Paging } from "@/lib/pagination"
import {
    LEAST_ACCURACY_METERS, LOCATION_CHECKS, LOCATION_SHOWS, PROOF_NOT_ASKED, locationMark,
    type LocationCheck, type LocationFindings, type LocationMark, type LocationShow, type LocationsListed,
} from "@/lib/task-location-flags"
import { SystemSettingsService } from "./system-settings.service"
import { placeOf } from "./task-location-sign.service"

/**
 * The signs of a fake location, read out (LATER_CHANGES_PLAN.md §7.83): to
 * the Super Admin, each new location with what every check says of it; and to
 * whoever reviews a task, one mark beside each of its locations, once
 * SystemSettings.showTaskLocationSigns is on. Nothing here writes.
 */

type Where = Prisma.TaskLocationSignWhereInput

/**
 * Each check's flagged, and the rest, as checkState says it
 * (lib/task-location-flags.ts). The rest is spelled out rather than NOT the
 * first: what isn't known is null, and the database leaves null out of both.
 */
const FLAGGED: Record<LocationCheck, { is: Where; isnt: Where }> = {
    repeated: found("repeated"),
    accuracy: {
        is: { accuracyMeters: { lt: LEAST_ACCURACY_METERS } },
        isnt: { OR: [{ accuracyMeters: null }, { accuracyMeters: { gte: LEAST_ACCURACY_METERS } }] },
    },
    vpn: found("vpn"),
    simulated: { is: { platform: { not: null }, mocked: true }, isnt: { OR: [{ platform: null }, { mocked: null }, { mocked: false }] } },
    app: {
        is: { platform: { not: null }, verified: false, OR: [{ proofReason: null }, { proofReason: { notIn: PROOF_NOT_ASKED } }] },
        isnt: { OR: [{ platform: null }, { verified: null }, { verified: true }, { proofReason: { in: PROOF_NOT_ASKED } }] },
    },
}

function found(key: "repeated" | "vpn"): { is: Where; isnt: Where } {
    return {
        is: { browserSigns: { path: [key], equals: true } },
        isnt: { OR: [{ browserSigns: { equals: Prisma.DbNull } }, { browserSigns: { path: [key], equals: false } }] },
    }
}

const showing = (show: LocationShow): Where => show === "none" ? { AND: LOCATION_CHECKS.map(check => FLAGGED[check].isnt) } : FLAGGED[show].is

export type LocationFilters = {
    companyId?: string
    show?: LocationShow
    from?: "app" | "browser"
    /** The employee's name in either language, or the task's title. */
    search?: string
    startDate?: string
    endDate?: string
}

const SIGNS = { platform: true, mocked: true, verified: true, proofReason: true, accuracyMeters: true, browserSigns: true } as const

/** As this app wrote it, or null before it had. */
const findingsOf = (browserSigns: Prisma.JsonValue): LocationFindings | null =>
    browserSigns && typeof browserSigns === "object" && !Array.isArray(browserSigns) ? browserSigns as unknown as LocationFindings : null

export class TaskLocationWatchService {
    /** Each new location, the latest first, for the Super Admin. */
    static async list(filters: LocationFilters, paging: Paging): Promise<LocationsListed> {
        const inScope: Where = filters.companyId ? { companyId: filters.companyId } : {}
        const AND: Where[] = [inScope]
        if (filters.from) AND.push({ platform: filters.from === "app" ? { not: null } : null })
        const days = dayRange(filters.startDate, filters.endDate, DEFAULT_TIME_ZONE)
        if (days) AND.push({ sentAt: days })
        const words = (filters.search ?? "").split(/\s+/).filter(Boolean).slice(0, 5)
        if (words.length) {
            const has = (word: string) => ({ contains: word, mode: "insensitive" as const })
            AND.push({ OR: [
                // Each word in one of their names, so a full name finds them.
                { AND: words.map(word => ({ OR: (["firstName", "lastName", "firstNameAr", "lastNameAr"] as const).map(name => ({ user: { [name]: has(word) } })) })) },
                { task: { title: has(words.join(" ")) } },
            ] })
        }
        if (filters.show) AND.push(showing(filters.show))
        const [rows, total, sent, ...flagged] = await Promise.all([
            prisma.taskLocationSign.findMany({
                where: { AND },
                // By id too, so that two of the same moment keep their places across pages.
                orderBy: [{ sentAt: "desc" }, { id: "desc" }], skip: paging.skip, take: paging.limit,
                select: {
                    ...SIGNS, id: true, userId: true, sentAt: true, latitude: true, longitude: true, ip: true,
                    user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
                    company: { select: { name: true, nameAr: true } },
                    task: { select: { id: true, title: true, comments: true } },
                },
            }),
            prisma.taskLocationSign.count({ where: { AND } }),
            prisma.taskLocationSign.findFirst({ where: inScope, select: { id: true } }),
            // Of every location in scope, as status counts are: a search doesn't change them (DESIGN.md §5.5).
            ...LOCATION_SHOWS.map(show => prisma.taskLocationSign.count({ where: { AND: [inScope, showing(show)] } })),
        ])
        const counts = Object.fromEntries(LOCATION_SHOWS.map((show, i) => [show, flagged[i]])) as Record<LocationShow, number>

        const repeated = rows.flatMap(row => findingsOf(row.browserSigns)?.repeatOf?.id ?? [])
        const earlier = repeated.length ? await prisma.taskLocationSign.findMany({ where: { id: { in: repeated } }, select: { id: true, task: { select: { id: true, title: true } } } }) : []
        const taskOf = new Map(earlier.map(row => [row.id, row.task]))

        return {
            data: rows.map(({ browserSigns, task, sentAt, userId, ...row }) => {
                const findings = findingsOf(browserSigns)
                // What a reviewer has since decided, while it's still on the task; as it was sent, once it isn't.
                const entry: any = (Array.isArray(task.comments) ? task.comments : [])
                    .find((c: any) => c?.type === "LOCATION_ADDED" && c.authorId === userId && c.date === sentAt.toISOString())
                const repeatOf = findings?.repeatOf
                return {
                    ...row, findings, sentAt: sentAt.toISOString(),
                    task: { id: task.id, title: task.title },
                    place: findings?.place ?? (entry ? placeOf(entry) : null),
                    verdict: (entry ? entry.verificationStatus : findings?.verdict) ?? null,
                    repeats: repeatOf ? { at: repeatOf.at, task: taskOf.get(repeatOf.id) ?? null } : null,
                }
            }),
            total, page: paging.page, totalPages: Math.ceil(total / paging.limit), counts, none: !sent,
        }
    }

    /**
     * One mark for each of a task's locations, by who sent it and when, or
     * null while they're hidden. Whoever asks has checked that the reader
     * reviews the task; their own locations are left out, as whether someone
     * sees their own isn't decided.
     */
    static async marksOn(taskId: string, readerId: string): Promise<Record<string, LocationMark> | null> {
        if (!(await SystemSettingsService.get()).showTaskLocationSigns) return null
        const rows = await prisma.taskLocationSign.findMany({ where: { taskId, userId: { not: readerId } }, select: { ...SIGNS, userId: true, sentAt: true } })
        return Object.fromEntries(rows.map(({ userId, sentAt, browserSigns, ...signs }) =>
            [`${userId} ${sentAt.toISOString()}`, locationMark({ ...signs, findings: findingsOf(browserSigns) })]))
    }
}

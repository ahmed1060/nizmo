import { createHash } from "node:crypto"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { DAMAGED_IN_FILE, DAMAGED_REASONS, REFUSED_KEPT_DAYS, REFUSED_SHOWN, asSent, type DamagedRecord, type RefusedList, type RefusedReason } from "@/lib/attendance/refused-scans"
import type { SentPunch } from "@/lib/attendance/agent-payloads"

/**
 * The scans refused from an office's agent, kept to be seen on its card with
 * why (ATTENDANCE_PLAN.md §17.15). They count nowhere: nothing here is read
 * by attendance or by pay.
 *
 * The same scan sent again is the same row. One that's taken in the end, as
 * when its terminal is added, loses its row. Each goes 60 days after it last
 * came.
 *
 * Damaged records nobody can be named for are one line of the list, however
 * many there are, and a file of their own: a misread of a terminal's memory
 * is thousands of them, and no one's scans.
 */

/** A scan sent over and over, as one waiting for its terminal is each round, has its last time written once an hour. */
const SEEN_AGAIN_MS = 3_600_000

const DAY_MS = 86_400_000
const keptSince = (now: Date) => new Date(now.getTime() - REFUSED_KEPT_DAYS * DAY_MS)

const hash = (what: unknown) => createHash("sha256").update(JSON.stringify(what) ?? "").digest("hex")
/** A scan's key: the terminal's own record identity, as a stored punch's is. */
const keyOf = (p: SentPunch) => hash([p.serialNumber, p.userNumber, p.at])

export type Refused = {
    /** The record as it was sent, for one that can't be read as a punch. */
    sent: unknown
    punch?: SentPunch
    /** What of it can be read. */
    seen: Partial<SentPunch>
    reason: RefusedReason
    deviceId: string | null
    month: string | null
}

export class RefusedScanService {
    /**
     * Keeps what was just refused, inside the transaction that refused it:
     * the agent drops what it's told was refused for good, so the two go
     * together. Called with the company's numbers locked (`store`), so two
     * deliveries never write one scan at once.
     */
    static async record(tx: Prisma.TransactionClient, agent: { id: string; companyId: string }, refused: readonly Refused[], now: Date): Promise<void> {
        if (refused.length === 0) return
        const { companyId, id: agentId } = agent
        const scans = new Map(refused.map(r => [r.punch ? keyOf(r.punch) : hash(r.sent), r]))
        const had = await tx.attendanceRefusedScan.findMany({
            where: { companyId, scanKey: { in: [...scans.keys()] } },
            select: { id: true, scanKey: true, agentId: true, deviceId: true, reason: true, lockedMonth: true, lastAt: true },
        })
        const known = new Set(had.map(h => h.scanKey))
        const fresh = [...scans].filter(([key]) => !known.has(key))
        if (fresh.length > 0) {
            await tx.attendanceRefusedScan.createMany({
                data: fresh.map(([scanKey, r]) => ({
                    companyId, agentId, scanKey, deviceId: r.deviceId, reason: r.reason, lockedMonth: r.month,
                    serialNumber: r.seen.serialNumber ?? null, userNumber: r.seen.userNumber ?? null,
                    punchAtLocal: r.seen.at ? new Date(`${r.seen.at}Z`) : null, firstAt: now, lastAt: now,
                    sent: r.punch ? null : asSent(r.sent),
                })),
                skipDuplicates: true,
            })
        }
        // Refused again: why it is now, and when it last came. Together where they're alike, not one by one.
        const again = new Map<string, { ids: string[]; to: { deviceId: string | null; reason: string; lockedMonth: string | null } }>()
        for (const h of had) {
            const r = scans.get(h.scanKey)!
            const to = { deviceId: r.deviceId, reason: r.reason as string, lockedMonth: r.month }
            const same = h.agentId === agentId && h.deviceId === to.deviceId && h.reason === to.reason && h.lockedMonth === to.lockedMonth
            if (same && now.getTime() - h.lastAt.getTime() < SEEN_AGAIN_MS) continue
            const group = JSON.stringify(to)
            if (!again.has(group)) again.set(group, { ids: [], to })
            again.get(group)!.ids.push(h.id)
        }
        for (const { ids, to } of again.values()) {
            await tx.attendanceRefusedScan.updateMany({ where: { id: { in: ids } }, data: { ...to, agentId, lastAt: now } })
        }
    }

    /** Scans stored now, or found stored already: any refused before is refused no more. */
    static async taken(tx: Prisma.TransactionClient, companyId: string, punches: readonly SentPunch[]): Promise<void> {
        if (punches.length === 0) return
        await tx.attendanceRefusedScan.deleteMany({ where: { companyId, scanKey: { in: punches.map(keyOf) } } })
    }

    /** How many refused scans each of a company's agents shows. */
    static async counts(companyId: string, now = new Date()): Promise<Map<string, number>> {
        const rows = await prisma.attendanceRefusedScan.groupBy({ by: ["agentId"], where: { companyId, lastAt: { gte: keptSince(now) } }, _count: { _all: true } })
        return new Map(rows.map(r => [r.agentId, r._count._all]))
    }

    /** An agent's refused scans, kept apart: those of a person or a number, and the damaged records nobody can be named for. */
    private static async split(agent: { id: string; companyId: string }, now: Date) {
        const owners = await prisma.attendanceCode.findMany({
            where: { companyId: agent.companyId },
            select: { code: true, user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
        })
        const person = new Map(owners.map(o => [o.code, o.user]))
        const numbers = [...person.keys()]
        const where = { agentId: agent.id, lastAt: { gte: keptSince(now) } }
        const damage = [...DAMAGED_REASONS]
        return {
            person,
            named: { ...where, OR: [{ reason: { notIn: damage } }, { userNumber: { in: numbers } }] },
            damaged: { ...where, reason: { in: damage }, OR: [{ userNumber: null }, { userNumber: { notIn: numbers } }] },
        } satisfies { person: unknown; named: Prisma.AttendanceRefusedScanWhereInput; damaged: Prisma.AttendanceRefusedScanWhereInput }
    }

    /** An agent's refused scans, the newest to come first, each with whose number it has now, and its damaged records counted. */
    static async list(agent: { id: string; companyId: string }, now = new Date()): Promise<RefusedList> {
        const { person, named, damaged } = await RefusedScanService.split(agent, now)
        const [total, rows, faults] = await Promise.all([
            prisma.attendanceRefusedScan.count({ where: named }),
            prisma.attendanceRefusedScan.findMany({
                where: named,
                orderBy: [{ firstAt: "desc" }, { punchAtLocal: { sort: "desc", nulls: "last" } }, { id: "asc" }],
                take: REFUSED_SHOWN,
                select: { id: true, reason: true, lockedMonth: true, punchAtLocal: true, userNumber: true, serialNumber: true, device: { select: { name: true } } },
            }),
            prisma.attendanceRefusedScan.groupBy({ by: ["reason"], where: damaged, _count: { _all: true }, _min: { firstAt: true }, _max: { lastAt: true } }),
        ])
        const of = (...reasons: RefusedReason[]) => faults.filter(f => (reasons as string[]).includes(f.reason)).reduce((n, f) => n + f._count._all, 0)
        const times = faults.flatMap(f => [f._min.firstAt, f._max.lastAt]).filter((d): d is Date => !!d).map(d => d.getTime())
        return {
            total,
            scans: rows.map(r => ({
                id: r.id, reason: r.reason, month: r.lockedMonth, at: r.punchAtLocal?.toISOString().slice(0, 19) ?? null,
                number: r.userNumber, person: (r.userNumber && person.get(r.userNumber)) || null,
                terminal: r.device?.name ?? null, serialNumber: r.serialNumber,
            })),
            damaged: times.length === 0 ? null : {
                number: of("NO_NUMBER", "INVALID_NUMBER"), time: of("INVALID_TIME"), other: of("UNREADABLE"),
                from: new Date(Math.min(...times)).toISOString(), to: new Date(Math.max(...times)).toISOString(),
            },
        }
    }

    /** The damaged records the list counts in one line, each as it came, for their file: the newest to come first. */
    static async damaged(agent: { id: string; companyId: string }, now = new Date()): Promise<{ timeZone: string; total: number; records: DamagedRecord[] }> {
        const { damaged: where } = await RefusedScanService.split(agent, now)
        const [company, total, rows] = await Promise.all([
            prisma.company.findUniqueOrThrow({ where: { id: agent.companyId }, select: { timezone: true } }),
            prisma.attendanceRefusedScan.count({ where }),
            prisma.attendanceRefusedScan.findMany({
                where, orderBy: [{ firstAt: "desc" }, { id: "asc" }], take: DAMAGED_IN_FILE,
                select: { reason: true, sent: true, firstAt: true, device: { select: { name: true } } },
            }),
        ])
        return { timeZone: company.timezone, total, records: rows.map(r => ({ reason: r.reason, sent: r.sent, terminal: r.device?.name ?? null, arrived: r.firstAt })) }
    }

    /** Deletes what last came 60 days ago: the nightly job's. */
    static async prune(now = new Date()): Promise<number> {
        const { count } = await prisma.attendanceRefusedScan.deleteMany({ where: { lastAt: { lt: keptSince(now) } } })
        return count
    }
}

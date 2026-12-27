import type { Prisma } from "@prisma/client"
import { nameInArabic, personName } from "@/lib/names"
import { AuditLogService } from "./audit-log.service"
import { lockPunchMonthsOf, lockedMonths, punchMonthsOf, settledPunches } from "./attendance-lock"
import { recomputeAfter } from "./attendance-recompute"
import { closed, itemsOf, type Db, type RollbackKind } from "./rollback-kind"

/**
 * Rolling back a punch added by hand, or a file of them (LATER_CHANGES_PLAN.md
 * §7.66): withdrawn, as the Attendance page withdraws them, kept on record and
 * left out of everything that counts, while their months aren't paid.
 */

const PUNCH = { id: true, companyId: true, userId: true, punchAtLocal: true, voidedAt: true, user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } } as const
type Punch = Prisma.AttendancePunchGetPayload<{ select: typeof PUNCH }>
type Import = { id: string; companyId: string; fileName: string; punches: { userId: string | null; punchAtLocal: Date }[] }

const localOf = (at: Date) => at.toISOString().slice(0, 19)
const timesOf = (punches: { userId: string | null; punchAtLocal: Date }[]) => punches.map(p => ({ userId: p.userId, local: localOf(p.punchAtLocal) }))

/** Which of a company's punches are in a month that's paid, or on a day a final settlement counted. Writes nothing: withdrawing asks again under the months' locks. */
async function paidOnes(db: Db, companyId: string, punches: { userId: string | null; punchAtLocal: Date }[]): Promise<boolean[]> {
    const tx = db as Prisma.TransactionClient, times = timesOf(punches)
    const months = await punchMonthsOf(tx, companyId, times)
    const [locked, settled] = [await lockedMonths(tx, companyId, months.flat()), await settledPunches(tx, companyId, times)]
    return punches.map((_, i) => settled[i] || months[i].some(m => locked.has(m)))
}

export const PUNCHES: RollbackKind<Punch> = {
    actions: ["ADD_ATTENDANCE_PUNCH"],
    async read(db, entries) {
        const rows = await db.attendancePunch.findMany({ where: { id: { in: itemsOf(entries) } }, select: PUNCH })
        const byId = new Map(rows.map(p => [p.id, p])), paid = new Set<string>()
        for (const companyId of new Set(rows.map(p => p.companyId))) {
            const theirs = rows.filter(p => p.companyId === companyId && !p.voidedAt)
            if (theirs.length > 0) (await paidOnes(db, companyId, theirs)).forEach((is, i) => { if (is) paid.add(theirs[i].id) })
        }
        return entry => {
            const row = byId.get(entry.entityId)
            if (!row) return closed("GONE")
            const local = localOf(row.punchAtLocal)
            return {
                row, why: row.voidedAt ? "CHANGED" : paid.has(row.id) ? "MONTH_PAID" : null,
                item: {
                    seenAt: `${row.userId}:${local}`, will: "ADD_ATTENDANCE_PUNCH", date: local.slice(0, 10), time: local.slice(11, 16),
                    name: row.user && personName(row.user, "en"), nameAr: row.user && nameInArabic(row.user),
                },
            }
        }
    },
    lock: async (tx, _entry, row) => { await lockPunchMonthsOf(tx, row.companyId, timesOf([row])) },
    async undo(entry, row, { by, reason }) {
        const { withdrawPunch } = await import("./attendance-punch.service")
        const punch = await withdrawPunch(by.tx, row.id, reason, by.superAdminId)
        await AuditLogService.log("ROLL_BACK", "ATTENDANCE_PUNCH", row.id, {
            ...by,
            details: { companyId: row.companyId, userId: row.userId, at: punch.at, rolledBack: entry.action, reason },
        })
        const { companyId, userId, on } = punch
        if (userId) return () => recomputeAfter(companyId, on, [userId])
    },
}

export const IMPORTS: RollbackKind<Import> = {
    actions: ["IMPORT_ATTENDANCE_PUNCHES"],
    async read(db, entries, whole) {
        const rows = await db.attendanceImport.findMany({ where: { id: { in: itemsOf(entries) } }, select: { id: true, companyId: true, fileName: true, voidedAt: true } })
        const byId = new Map(rows.map(i => [i.id, i])), punchesOf = new Map<string, Import["punches"]>(), paid = new Set<string>()
        // A file can hold thousands, so the list doesn't work out their months: the dialog does, as it opens.
        if (whole) for (const { id, companyId, voidedAt } of rows) {
            const punches = voidedAt ? [] : await db.attendancePunch.findMany({ where: { importId: id, voidedAt: null }, orderBy: { punchAtLocal: "asc" }, select: { userId: true, punchAtLocal: true } })
            punchesOf.set(id, punches)
            if (punches.length > 0 && (await paidOnes(db, companyId, punches)).some(Boolean)) paid.add(id)
        }
        return entry => {
            const file = byId.get(entry.entityId)
            if (!file) return closed("GONE")
            const punches = punchesOf.get(file.id) ?? []
            const row = { id: file.id, companyId: file.companyId, fileName: file.fileName, punches }
            return {
                row, why: file.voidedAt ? "CHANGED" : paid.has(file.id) ? "MONTH_PAID" : null,
                item: {
                    seenAt: `${file.id}:${punches.length}`, will: "IMPORT_ATTENDANCE_PUNCHES", purpose: file.fileName, punches: punches.length,
                    date: punches[0] ? localOf(punches[0].punchAtLocal).slice(0, 10) : null, dateTo: punches[0] ? localOf(punches[punches.length - 1].punchAtLocal).slice(0, 10) : null,
                },
            }
        }
    },
    lock: async (tx, _entry, row) => { await lockPunchMonthsOf(tx, row.companyId, timesOf(row.punches)) },
    async undo(entry, row, { by, reason }) {
        const { withdrawImport } = await import("./attendance-punch.service")
        const { companyId, fileName, punches, on } = await withdrawImport(by.tx, row.id, reason, by.superAdminId)
        await AuditLogService.log("ROLL_BACK", "ATTENDANCE_IMPORT", row.id, {
            ...by,
            details: { companyId, fileName, punches, rolledBack: entry.action, reason },
        })
        if (on) return () => recomputeAfter(companyId, on)
    },
}

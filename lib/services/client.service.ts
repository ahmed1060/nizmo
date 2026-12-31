import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { CreateClientInput, UpdateClientInput } from "../validations/client.schema"
import { can, type Actor } from "@/lib/permissions/can"
import { googleMapsLink } from "@/lib/attendance/geo"
import { LocationService } from "./location.service"
import { arabicBeside, arabicMissing } from "@/lib/names"
import { changesOf } from "@/lib/audit-changes"
import { learnSpellings } from "./name-spelling.service"
import { taxNumberKey } from "@/lib/tax-number"
import { seesAllClients, seesClient } from "./client-visibility"

/** What the audit log keeps of a client's details, before and after a change. */
export const clientShown = (c: { name: string; nameAr: string | null; ownerName: string | null; ownerNameAr: string | null; mobileNumber: string | null; taxNumber: string | null; locationName: string | null; locationLink: string | null }) =>
    ({ name: c.name, nameAr: c.nameAr, ownerName: c.ownerName, ownerNameAr: c.ownerNameAr, mobileNumber: c.mobileNumber, taxNumber: c.taxNumber, locationName: c.locationName, locationLink: c.locationLink })

/** A tax number's two columns: none where it's emptied, nothing where it isn't sent. */
export const taxNumberData = (typed: string | undefined) => typed === undefined ? {} : { taxNumber: typed || null, taxNumberKey: taxNumberKey(typed) }

/**
 * Refused, naming the client that has this tax number already: the tax
 * server's data for it would have two to go to. One they don't see is only
 * said to be another (client-visibility.ts).
 */
export async function refuseTakenTaxNumber(db: Prisma.TransactionClient, user: Actor, companyId: string, typed: string | undefined, id?: string) {
    const key = typed ? taxNumberKey(typed) : null
    if (!key) return
    const client = await db.client.findFirst({ where: { companyId, taxNumberKey: key, ...(id ? { NOT: { id } } : {}) }, select: { id: true, name: true, nameAr: true } })
    if (client) throw Object.assign(new Error("CLIENT_TAX_NUMBER_TAKEN"), { client: await seesClient(user, { clientId: client.id, companyId }, db) ? { name: client.name, nameAr: client.nameAr } : null })
}

/** Saves, and where another client was given the same tax number meanwhile, says so as the check before it does. */
export async function savingTaxNumber<T>(save: () => Promise<T>, user: Actor, companyId: string, typed: string | undefined, id?: string): Promise<T> {
    try {
        return await save()
    } catch (error) {
        if ((error as { code?: string }).code === "P2002") await refuseTakenTaxNumber(prisma, user, companyId, typed, id)
        throw error
    }
}

export class ClientService {
    static async create(input: CreateClientInput, session: any) {
        const userRole = session.user.role
        const userId = session.user.id
        const userCompanyId = (session.user as any).companyId

        const { name, ownerName, nameAr, ownerNameAr, mobileNumber, taxNumber, hq, companyId } = input

        let targetCompanyId = userCompanyId
        if (userRole === 'SUPER_ADMIN') {
            if (companyId) targetCompanyId = companyId
            else if (!targetCompanyId) throw new Error("COMPANY_SELECTION_REQUIRED")
        } else {
            if (!targetCompanyId) throw new Error("USER_NO_COMPANY")
        }

        // Client.createdById's FK targets User only — a Super Admin's id lives
        // in a separate table and would violate it. Same guard Task.create()
        // already uses for the identical reason.
        const byUser = userRole === 'SUPER_ADMIN' ? null : userId
        const { AuditLogService } = await import("./audit-log.service")
        const created = await savingTaxNumber(() => prisma.$transaction(async tx => {
            await refuseTakenTaxNumber(tx, session.user, targetCompanyId!, taxNumber)
            const client = await tx.client.create({
                data: {
                    name,
                    ownerName,
                    // Its names in Arabic (LATER_CHANGES_PLAN.md §3, PR 398), or
                    // the names themselves where they're written in Arabic.
                    nameAr: arabicBeside(name, nameAr) ?? null,
                    ownerNameAr: arabicBeside(ownerName, ownerNameAr) ?? null,
                    mobileNumber,
                    ...taxNumberData(taxNumber),
                    // Its HQ's, which the task form copies into a new task
                    // until step 2 (LocationService.saveHq keeps them so).
                    locationName: hq.name,
                    locationLink: googleMapsLink(hq.latitude, hq.longitude),
                    companyId: targetCompanyId!,
                    createdById: byUser,
                }
            })
            // Whoever adds one and doesn't see them all is on it from the
            // start, or it would be gone from their list as it's saved
            // (CLIENTS_PLAN.md §9.2). A Super Admin sees every one.
            if (byUser && !seesAllClients(session.user)) await tx.clientStaff.create({ data: { clientId: client.id, userId: byUser } })
            // Its HQ, with it: no client is ever without one it was given.
            await LocationService.saveHq(tx, client, hq, session)

            await AuditLogService.log('CREATE_VENDOR', 'VENDOR', client.id, {
                tx,
                userId: userRole !== 'SUPER_ADMIN' ? userId : null,
                superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                details: { name, companyId: targetCompanyId, hq, ...(taxNumber ? { taxNumber } : {}) }
            })
            return client
        }), session.user, targetCompanyId!, taxNumber)
        // What the company saves teaches it (LATER_CHANGES_PLAN.md §3.1, step 3a).
        await learnSpellings(created.companyId, ['client', 'owner'])
        return created
    }

    static async update(input: UpdateClientInput, session: any) {
        const userRole = session.user.role
        const userId = session.user.id

        const { id, ...rest } = input

        const client = await prisma.client.findUnique({ where: { id } })
        if (!client) throw new Error("CLIENT_NOT_FOUND")

        if (!can(session.user, "clients.edit", { companyId: client.companyId })) {
            throw new Error("FORBIDDEN")
        }
        // One they aren't on is as if it weren't there (client-visibility.ts).
        if (!await seesClient(session.user, { clientId: id, companyId: client.companyId })) throw new Error("CLIENT_NOT_FOUND")

        const { hq, ...fields } = rest
        // A name's English, sent, has its Arabic, sent with it or kept
        // (LATER_CHANGES_PLAN.md §3.1, step 6a, PR 406), as the client's form
        // sends both and an employee's is asked (PR 403); its Arabic alone may
        // be added. One written in Arabic is its own Arabic (arabicBeside).
        const names = [['name', fields.name, fields.nameAr, client.nameAr], ['ownerName', fields.ownerName, fields.ownerNameAr, client.ownerNameAr]] as const
        for (const [field, en, ar, keptAr] of names) {
            if (arabicMissing(en, ar, keptAr)) throw Object.assign(new Error('NAME_IN_BOTH_LANGUAGES'), { field: `${field}Ar`, why: 'Needed in Arabic' })
        }
        // Restoring is ClientService.restore's, never a side effect of an edit.
        const details = {
            name: fields.name, ownerName: fields.ownerName, mobileNumber: fields.mobileNumber,
            // Its names in Arabic, or a name itself changed in Arabic.
            nameAr: arabicBeside(fields.name, fields.nameAr, { en: client.name, ar: client.nameAr }),
            ownerNameAr: arabicBeside(fields.ownerName, fields.ownerNameAr, { en: client.ownerName, ar: client.ownerNameAr }),
            ...taxNumberData(fields.taxNumber),
        }
        const { TaxServerAlerts } = await import("./tax-server-alerts")
        const { forgetNotices } = await import("./tax-notice.service")
        const { AuditLogService } = await import("./audit-log.service")
        const updated = await savingTaxNumber(() => prisma.$transaction(async tx => {
            // Held and read again, so what it was before is this change's, not one's saved meanwhile.
            await tx.$queryRaw`SELECT id FROM "Client" WHERE id = ${id} FOR NO KEY UPDATE`
            const was = await tx.client.findUnique({ where: { id } })
            if (!was) throw new Error("CLIENT_NOT_FOUND")
            await refuseTakenTaxNumber(tx, session.user, client.companyId, fields.taxNumber, id)
            await tx.client.update({ where: { id }, data: details })
            // Another number is another account on the tax portal: a password it refused was the old one's.
            // Its letters and alerts were too.
            if (details.taxNumberKey !== undefined && details.taxNumberKey !== was.taxNumberKey) {
                await TaxServerAlerts.passwordOver(tx, [id])
                await forgetNotices(tx, id)
            }
            // Its HQ's details, and its own location fields with them: a
            // change to the HQ it has needs locations.edit (PR 377).
            if (hq) await LocationService.saveHq(tx, client, hq, session)
            const saved = await tx.client.findUniqueOrThrow({ where: { id } })

            await AuditLogService.log('UPDATE_VENDOR', 'VENDOR', id, {
                tx,
                userId: userRole !== 'SUPER_ADMIN' ? userId : null,
                superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                ...changesOf(clientShown(was), clientShown(saved)),
                details: hq ? { hq } : undefined
            })
            return saved
        }), session.user, client.companyId, fields.taxNumber, id)
        await learnSpellings(updated.companyId, ['client', 'owner'])
        return updated
    }

    /**
     * Deletes a client, or archives one with tasks, records or a tax position
     * (CLIENTS_PLAN.md §4.3; CLIENT_PORTAL_PLAN.md §3.6). With `archive`, it's
     * archived whatever it holds now: archiving is what was confirmed, and it
     * can be undone where deleting can't.
     *
     * With `forGood`, an archived client that no task, obligation or record holds is
     * deleted, its tax position going with it: the second step, and from the
     * archive only.
     */
    static async delete(id: string, session: any, options: { archive?: boolean; forGood?: boolean } = {}) {
        const userRole = session.user.role
        const userId = session.user.id

        const client = await prisma.client.findUnique({ where: { id } })
        if (!client) throw new Error("CLIENT_NOT_FOUND")

        if (!can(session.user, "clients.delete", { companyId: client.companyId })) {
            throw new Error("FORBIDDEN")
        }
        // One they aren't on is as if it weren't there (client-visibility.ts).
        if (!await seesClient(session.user, { clientId: id, companyId: client.companyId })) throw new Error("CLIENT_NOT_FOUND")

        const { AuditLogService } = await import("./audit-log.service")
        const { TaxServerAlerts } = await import("./tax-server-alerts")
        const result = await prisma.$transaction(async tx => {
            // One with tasks, obligations or records is archived instead (CLIENTS_PLAN.md
            // §4.3): its records would go with it, licences, contracts and
            // their files, and its tasks would lose it. Its row is held first,
            // so a record or task being added meanwhile is counted, or finds
            // the client gone.
            const locked = await tx.$queryRaw<{ id: string; archivedAt: Date | null }[]>`SELECT id, "archivedAt" FROM "Client" WHERE id = ${id} FOR UPDATE`
            if (!locked.length) throw new Error("CLIENT_NOT_FOUND")
            // Archived or deleted, no one is asked for its tax portal password any more.
            await TaxServerAlerts.passwordOver(tx, [id])
            // One after another: a transaction has one connection.
            const records = await tx.clientRecord.count({ where: { section: { clientId: id } } })
            const tasks = await tx.task.count({ where: { clientId: id } })
            // Its obligations too, which would lose it (LATER_CHANGES_PLAN.md §7.7, 7a).
            const obligations = await tx.obligation.count({ where: { clientId: id } })
            const expenses = await tx.clientExpense.count({ where: { clientId: id } })
            const issuedStatements = await tx.issuedClientStatement.count({ where: { clientId: id } })
            // Its recurring fees still adding, which stop with it and tell whoever made them (LATER_CHANGES_PLAN.md §7.61).
            const fees = await tx.clientFeeSchedule.count({ where: { clientId: id, stoppedAt: null } })
            const held = records > 0 || tasks > 0 || obligations > 0 || expenses > 0 || issuedStatements > 0 || fees > 0
            // Its tax position is as much its history as its records are: a
            // file uploaded for it, with claims open or none
            // (CLIENT_PORTAL_PLAN.md §3.6).
            const claims = await tx.taxClaim.count({ where: { clientId: id } })
            const hasTax = claims > 0 || (await tx.clientTaxPosition.count({ where: { clientId: id } })) > 0 || (await tx.taxNotice.count({ where: { clientId: id } })) > 0
            // Its people who can sign in, whose accounts would go with it in
            // one step: archived instead, as for a tax position (§3.6, the
            // owner 2026-11-19, PR 329). Counted with the client held, so one
            // added meanwhile is counted, or finds the client gone.
            const people = await tx.clientAccount.count({ where: { clientId: id } })
            // What anyone holds for it in cash advances joins their running
            // balance, archived or deleted (CLIENTS_PLAN.md §7.9).
            const { CashAdvanceService } = await import("./cash-advance.service")
            const mover = { id: userId, name: session.user.name, role: userRole }
            if (options.forGood) {
                // From the archive only, so deleting for good is always a
                // second step; and never one that tasks, obligations or records hold, whose
                // records would go with it and whose tasks would lose it.
                if (!locked[0].archivedAt) throw new Error("CLIENT_NOT_ARCHIVED")
                if (held) throw new Error("CLIENT_IN_USE")
                await CashAdvanceService.movePart(tx, client.companyId, { taskId: null, clientId: id }, "CLIENT_DELETED", mover)
                const result = await tx.client.delete({ where: { id } })
                await AuditLogService.log('DELETE_VENDOR', 'VENDOR', id, {
                    tx,
                    companyId: client.companyId,
                    userId: userRole !== 'SUPER_ADMIN' ? userId : null,
                    superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                    // How many claims went with it, and how many of its people.
                    details: { name: client.name, claims, ...(people ? { people } : {}) }
                })
                return { ...result, archived: false as const, forTax: false, forPeople: false }
            }

            if (held || hasTax || people > 0 || options.archive) {
                const archived = await tx.client.update({ where: { id }, data: { archivedAt: locked[0].archivedAt ?? new Date() } })
                await CashAdvanceService.movePart(tx, client.companyId, { taskId: null, clientId: id }, "CLIENT_ARCHIVED", mover)
                const { stopClientFees } = await import("./client-fee.service")
                await stopClientFees(tx, client)
                await AuditLogService.log('ARCHIVE_VENDOR', 'VENDOR', id, {
                    tx,
                    userId: userRole !== 'SUPER_ADMIN' ? userId : null,
                    superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                    details: { name: client.name, records, tasks, ...(obligations ? { obligations } : {}), ...(hasTax ? { claims } : {}), ...(people ? { people } : {}) }
                })
                // Kept for its tax position alone, where no task, obligation or record
                // holds it; or for its people alone, where nothing else does.
                return { ...archived, archived: true as const, forTax: !held && hasTax, forPeople: !held && !hasTax && people > 0 }
            }

            await CashAdvanceService.movePart(tx, client.companyId, { taskId: null, clientId: id }, "CLIENT_DELETED", mover)
            const result = await tx.client.delete({ where: { id } })

            await AuditLogService.log('DELETE_VENDOR', 'VENDOR', id, {
                tx,
                companyId: client.companyId,
                userId: userRole !== 'SUPER_ADMIN' ? userId : null,
                superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                details: { name: client.name }
            })

            return { ...result, archived: false as const, forTax: false, forPeople: false }
        })
        // A client deleted takes its names with it.
        await learnSpellings(client.companyId, ['client', 'owner'])
        return result
    }

    /** An archived client in use again (CLIENTS_PLAN.md §4.3): undoing archiving, so clients.delete's. */
    static async restore(id: string, session: any) {
        const client = await prisma.client.findUnique({ where: { id } })
        if (!client) throw new Error("CLIENT_NOT_FOUND")
        if (!can(session.user, "clients.delete", { companyId: client.companyId })) throw new Error("FORBIDDEN")
        if (!await seesClient(session.user, { clientId: id, companyId: client.companyId })) throw new Error("CLIENT_NOT_FOUND")
        const { AuditLogService } = await import("./audit-log.service")
        return prisma.$transaction(async tx => {
            const restored = await tx.client.update({ where: { id }, data: { archivedAt: null } })
            await AuditLogService.log('RESTORE_VENDOR', 'VENDOR', id, {
                tx,
                userId: session.user.role !== 'SUPER_ADMIN' ? session.user.id : null,
                superAdminId: session.user.role === 'SUPER_ADMIN' ? session.user.id : null,
                details: { name: client.name }
            })
            return restored
        })
    }
}

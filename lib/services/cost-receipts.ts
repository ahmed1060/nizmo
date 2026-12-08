import type { Prisma } from "@prisma/client"
import { supabase } from "@/lib/storage"
import { prisma } from "@/lib/prisma"
import { ownFilePath } from "@/lib/record-files"
import { RECEIPTS_FOLDER } from "@/lib/task-costs"

/**
 * Costs' receipt photos (CLIENTS_PLAN.md §6.2): each a file uploaded to its
 * company's receipts folder, or a Super Admin's, and on one cost only, which
 * TaskCost's unique receiptUrl holds to.
 */

/** Where a receipt is in the bucket, if it's one of this company's, or a Super Admin's. */
function receiptPath(url: string, companyId: string | null, folder: string = RECEIPTS_FOLDER): string | null {
    return ownFilePath(url, companyId ?? "platform", folder)
}

/**
 * The address the upload gave for this path: one spelling for each file, so
 * no file is on two costs under two spellings, and goes from storage with
 * either.
 */
function uploadedAddress(url: string, path: string): string {
    return `${new URL(url).origin}/storage/v1/object/public/app-assets/${encodeURI(path)}`
}

/**
 * Refuses receipts that aren't files uploaded here for this company's costs:
 * a link to anywhere else, another company's file, one of the company's
 * other files, a Super Admin's sent by anyone else, one spelt otherwise than
 * the upload gave it, one no longer stored, or one sent for two costs.
 */
export async function checkReceipts(urls: readonly string[], companyId: string | null, superAdmin: boolean): Promise<void> {
    if (!(await uploadedHere(urls, companyId, superAdmin, RECEIPTS_FOLDER))) throw new Error("COST_RECEIPT_INVALID")
}

/**
 * Whether these are files uploaded here, to this company's folder of this
 * name, as checkReceipts asks of receipts: each spelt as the upload gave it,
 * still stored, and none twice. Also a cash advance's hand-over photo
 * (CLIENTS_PLAN.md §7.3).
 */
export async function uploadedHere(urls: readonly string[], companyId: string | null, superAdmin: boolean, folder: string): Promise<boolean> {
    if (!urls.length) return true
    const paths = urls.map(url => receiptPath(url, companyId, folder))
    if (paths.some((path, i) => !path || (path.startsWith("platform/") && !superAdmin) || uploadedAddress(urls[i], path) !== urls[i])) return false
    if (new Set(paths).size !== paths.length) return false
    if (!supabase) return true
    const storage = supabase.storage.from("app-assets")
    const stored = await Promise.all(paths.map(async path => (await storage.exists(path!)).data))
    return stored.every(found => found)
}

/** The lock a receipt's cost or expense takes while it's saved, one for each receipt (PR 460). */
export const receiptLockKey = (url: string) => `cost-receipt:${url}`

/** Takes each receipt's lock till the transaction ends, in one order, so two never wait on each other. */
export async function lockReceipts(tx: Prisma.TransactionClient, urls: readonly string[]) {
    for (const url of [...new Set(urls)].sort()) {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${receiptLockKey(url)}))::text`
    }
}

/** Whether a task cost or an expense holds any of these receipts. */
async function heldBy(tx: Prisma.TransactionClient, urls: readonly string[]): Promise<boolean> {
    const onCost = await tx.taskCost.findFirst({ where: { receiptUrl: { in: [...urls] } }, select: { id: true } })
    if (onCost) return true
    const onExpense = await tx.expense.findFirst({ where: { receiptUrl: { in: [...urls] } }, select: { id: true } })
    if (onExpense) return true
    const onClientExpense = await tx.clientExpense.findFirst({ where: { receiptUrl: { in: [...urls] } }, select: { id: true } })
    if (onClientExpense) return true
    return !!(await tx.issuedClientStatement.findFirst({ where: { receiptUrls: { hasSome: [...urls] } }, select: { id: true } }))
}

/**
 * Whether any of these receipts can't be taken (LATER_CHANGES_PLAN.md
 * §7.25): on a task cost or an expense already, as a receipt is on one cost
 * or one expense, never both; or gone from storage. Each table's unique
 * receiptUrl holds to one of its own; this is what holds across the two.
 * Each receipt's lock is taken first, till the transaction ends, so a task
 * cost and an expense sent at once with it wait for each other and the
 * second is refused (Codex on PR 460). Under that lock it's asked again
 * whether the file is still stored, as a receipt an expense let go of is
 * removed under the same lock: whichever goes first, the other sees it
 * (Codex on PR 460). An expense changed keeping its receipt isn't asked
 * about it.
 */
export async function receiptTaken(tx: Prisma.TransactionClient, urls: readonly string[], companyId: string | null): Promise<boolean> {
    if (!urls.length) return false
    await lockReceipts(tx, urls)
    if (await heldBy(tx, urls)) return true
    if (!supabase) return false
    const storage = supabase.storage.from("app-assets")
    const stored = await Promise.all(urls.map(async url => {
        const path = receiptPath(url, companyId)
        return !!path && (await storage.exists(path)).data
    }))
    return !stored.every(found => found)
}

/**
 * Removes receipts from storage once their costs are gone. Each under its
 * lock, and only where no task cost or expense holds it by then: one being
 * claimed meanwhile is waited for, and kept (Codex on PR 460). Best effort,
 * as a task's photos are: one storage refuses is left for the orphan sweep.
 */
export async function removeReceipts(urls: readonly (string | null)[], companyId: string | null): Promise<void> {
    const kept = [...new Set(urls.filter((url): url is string => !!url && !!receiptPath(url, companyId)))].sort()
    if (!kept.length || !supabase) return
    const storage = supabase.storage.from("app-assets")
    for (const url of kept) {
        try {
            await prisma.$transaction(async tx => {
                await lockReceipts(tx, [url])
                if (await heldBy(tx, [url])) return
                // A refused removal comes back as an error, not thrown.
                const { error } = await storage.remove([receiptPath(url, companyId)!])
                if (error) throw error
            })
        } catch (error) {
            console.error("Cost receipt cleanup failed:", error)
        }
    }
}

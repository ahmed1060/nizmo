import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { can, canCompanyWide } from "@/lib/permissions/can"
import { sessionHasModule } from "@/lib/features"
import { verifyResourceAccess } from "@/lib/security"
import { mayViewNestedTask, reachesAsFormer } from "@/lib/nested-task-access"
import { employeeMobileSetupPending } from "@/lib/employee-mobile"
import { parseEarlierFiles, parseRecordFiles, RECORD_FILES_FOLDER } from "@/lib/record-files"
import { ATTACHMENTS_FOLDER, attachmentsIn } from "@/lib/attachment-files"
import { isStoredName } from "@/lib/file-kind"
import { HANDOVER_FOLDER } from "@/lib/cash-advances"
import { RECEIPTS_FOLDER } from "@/lib/task-costs"
import { storedPath, storedUrl } from "@/lib/stored-files"
import { chargesWhere } from "./charge.service"
import { seesClientExpenseReceipt } from "./client-expense.service"
import { ExpenseService } from "./expense.service"

/**
 * Who opens an uploaded file (LATER_CHANGES_PLAN.md §7.77): whoever sees
 * what carries it, by that thing's own rule, asked each time. The folder an
 * upload is in says what may carry it, since each kind is uploaded to its
 * own and saved only from there. A file nothing carries, such as one whose
 * form was never saved, is nobody's to open.
 */

type Session = { user: any }
type Found = { path: string; name?: string; keep?: boolean }

/** A Super Admin's own uploads, whichever company they were given to. */
const PLATFORM = "platform"

/** At most this many tasks or obligations of one file are looked at: one, in all but copies. */
const CARRIERS = 20

export async function fileFor(session: Session, parts: readonly string[] | undefined): Promise<Found | null> {
    const file = storedPath(parts)
    if (!file) return null
    const { user } = session
    const superAdmin = user.role === "SUPER_ADMIN"
    // Another company's file, whatever it's on.
    if (!superAdmin && (!user.companyId || (file.owner !== PLATFORM && file.owner !== user.companyId))) return null

    // The company's logo is on every page of its people's.
    if (file.folder === "logos") return { path: file.path, keep: true }
    // Nothing else, till the mobile number the system asks for is given.
    if (employeeMobileSetupPending(user)) return null

    const url = storedUrl(file.path)
    if (!url) return null
    // Whose rows are looked through: a Super Admin's, the file's own company's, or every one for a file under "platform".
    const companyId: string | undefined = superAdmin ? (file.owner === PLATFORM ? undefined : file.owner) : user.companyId

    switch (file.folder) {
        case "avatars": return await seesPhoto(user, url, file.owner, companyId) ? { path: file.path, keep: true } : null
        case ATTACHMENTS_FOLDER: return found(file.path, await onTask(session, url, companyId) ?? await onObligation(session, url, companyId))
        case RECORD_FILES_FOLDER: return found(file.path, await onRecord(session, url, companyId))
        case RECEIPTS_FOLDER: return await seesReceipt(session, url, companyId) ? { path: file.path } : null
        case HANDOVER_FOLDER: return await seesHandover(session, url, companyId) ? { path: file.path } : null
        default: return null
    }
}

const found = (path: string, carried: { name?: string } | null): Found | null => carried && { path, name: carried.name }

/** A person's photo: their company's people see it, and they do; one a Super Admin uploaded, where it's on one of those. */
async function seesPhoto(user: any, url: string, owner: string, companyId: string | undefined): Promise<boolean> {
    if (user.role === "SUPER_ADMIN" || owner !== PLATFORM) return true
    return !!(await prisma.user.findFirst({ where: { avatar: url, companyId }, select: { id: true } }))
}

/** On a task, as its page opens for this person (tasks/[id]/page.tsx): in a group, only the tasks of it they see. */
async function onTask(session: Session, url: string, companyId: string | undefined) {
    if (!sessionHasModule(session, "TASKS")) return null
    const tasks = await prisma.task.findMany({
        where: {
            ...(companyId && { companyId }),
            OR: [
                { attachments: { array_contains: [{ url }] } },
                { attachments: { array_contains: [url] } },
                { attachments: { path: ["url"], equals: url } },
            ],
        },
        select: { ...TASK_REACH, attachments: true },
        take: CARRIERS,
    })
    for (const task of tasks) {
        if (await seesTask(session, task)) {
            // One from before tasks kept a file's own name has none worth a download's.
            const name = attachmentsIn(task.attachments).find(a => a.url === url)?.name
            return { name: name && !isStoredName(name) ? name : undefined }
        }
    }
    return null
}

const PERSON = { select: { id: true, teamLeaderId: true } } as const
const TASK_REACH = {
    id: true, companyId: true, nestedUnderTaskId: true, assignees: PERSON, formerAssignees: PERSON,
    _count: { select: { nestedTasks: true } },
} satisfies Prisma.TaskSelect

async function seesTask(session: Session, task: Prisma.TaskGetPayload<{ select: typeof TASK_REACH }>): Promise<boolean> {
    const former = reachesAsFormer(session.user, task)
    if (!former && !(await verifyResourceAccess(session, task.id, "TASK"))) return false
    const grouped = !!task.nestedUnderTaskId || task._count.nestedTasks > 0
    return !grouped || former || mayViewNestedTask(session.user, task)
}

async function onObligation(session: Session, url: string, companyId: string | undefined) {
    if (!sessionHasModule(session, "OBLIGATIONS")) return null
    const obligations = await prisma.obligation.findMany({
        where: { ...(companyId && { companyId }), attachments: { contains: url } },
        select: { id: true, attachments: true },
        take: CARRIERS,
    })
    for (const obligation of obligations) {
        const file = attachmentsIn(obligation.attachments).find(a => a.url === url)
        if (file && await verifyResourceAccess(session, obligation.id, "OBLIGATION")) return { name: file.name }
    }
    return null
}

/** On a client's record, one a renewal replaced included, for whoever sees that company's records. */
async function onRecord(session: Session, url: string, companyId: string | undefined) {
    if (!sessionHasModule(session, "RECORDS")) return null
    const records = await prisma.clientRecord.findMany({
        where: {
            ...(companyId && { section: { client: { companyId } } }),
            OR: [{ attachment: { contains: url } }, { earlierFiles: { contains: url } }],
        },
        select: { attachment: true, earlierFiles: true, section: { select: { client: { select: { companyId: true } } } } },
        take: CARRIERS,
    })
    for (const record of records) {
        const file = [...parseRecordFiles(record.attachment), ...parseEarlierFiles(record.earlierFiles)].find(f => f.url === url)
        if (file && can(session.user, "records.view", { companyId: record.section.client.companyId })) return { name: file.name }
    }
    return null
}

/** A cost's receipt: on a task's cost, an expense, a client's expense, or a statement sent with its receipts. */
async function seesReceipt(session: Session, url: string, companyId: string | undefined): Promise<boolean> {
    const { user } = session
    const costs = sessionHasModule(session, "COSTS")

    const cost = await prisma.taskCost.findFirst({
        where: { receiptUrl: url, ...(companyId && { task: { companyId } }) },
        select: { id: true, authorId: true, task: { select: TASK_REACH } },
    })
    if (cost) {
        // On the task's page, on My costs for whoever added it, and in what its client owes.
        if (sessionHasModule(session, "TASKS") && await seesTask(session, cost.task)) return true
        if (!costs) return false
        if (cost.authorId === user.id) return true
        const charges = await chargesWhere(user, { status: "all" })
        return !!charges && !!(await prisma.taskCost.findFirst({ where: { AND: [{ id: cost.id }, charges] }, select: { id: true } }))
            || await onStatement(user, url, companyId)
    }
    if (!costs) return false
    return await ExpenseService.seesReceipt(session, url)
        || await seesClientExpenseReceipt(user, url)
        || await onStatement(user, url, companyId)
}

/** Kept with a statement a client was sent, whatever became of its cost since. */
async function onStatement(user: any, url: string, companyId: string | undefined): Promise<boolean> {
    if (!canCompanyWide(user, "charges.view")) return false
    return !!(await prisma.issuedClientStatement.findFirst({
        where: { receiptUrls: { has: url }, ...(companyId && { client: { companyId } }) }, select: { id: true },
    }))
}

/** The photo of a signed hand-over, on a cash advance: for whose advance it is, and whoever sees theirs. */
async function seesHandover(session: Session, url: string, companyId: string | undefined): Promise<boolean> {
    if (!sessionHasModule(session, "COSTS")) return false
    const entry = await prisma.cashAdvanceEntry.findFirst({
        where: { photoUrl: url, ...(companyId && { companyId }) },
        select: { companyId: true, user: PERSON },
    })
    if (!entry) return false
    return entry.user.id === session.user.id
        || can(session.user, "cash_advances.view", { companyId: entry.companyId, userId: entry.user.id, teamLeaderId: entry.user.teamLeaderId })
}

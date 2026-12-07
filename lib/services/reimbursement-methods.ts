import type { Prisma } from "@prisma/client"
import type { PayBackWay } from "@/lib/expenses"
import { REIMBURSEMENT_METHODS } from "@/lib/reimbursement-methods"

export async function assertConfiguredReimbursementMethods(
    tx: Prisma.TransactionClient, companyIds: string[], wanted: PayBackWay[],
) {
    if (!companyIds.length) return
    await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ANY(${companyIds}) ORDER BY id FOR SHARE`
    const settings = await tx.company.findMany({ where: { id: { in: companyIds } }, select: { reimbursementMethods: true } })
    if (settings.length !== companyIds.length || settings.some(({ reimbursementMethods }) =>
        wanted.some(method => !(reimbursementMethods.length ? reimbursementMethods : REIMBURSEMENT_METHODS).includes(method)))) {
        throw new Error("REIMBURSEMENT_METHOD_DISABLED")
    }
}

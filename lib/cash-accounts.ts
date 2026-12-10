import { z } from "zod"
import { CASH_ADVANCE_MAX, signedAmount } from "./cash-advances"

export type CashFunding = {
    personal: number | null
    accounts: { id: string; name: string; balance: number }[]
}

export const CASH_ACCOUNT_TITLE_MAX = 120

const title = z.string().trim().min(1).max(CASH_ACCOUNT_TITLE_MAX)
const roles = z.array(z.string().min(1).max(64)).max(200)
const money = z.number().min(-CASH_ADVANCE_MAX).max(CASH_ADVANCE_MAX).multipleOf(0.01)
export const cashAccountAction = z.discriminatedUnion("action", [
    z.object({ action: z.literal("create"), name: title, opening: money, roleIds: roles, requestId: z.uuid() }),
    z.object({ action: z.literal("access"), accountId: z.string().min(1), roleIds: roles }),
    z.object({ action: z.literal("topUp"), accountId: z.string().min(1), title, amount: money.refine(n => n > 0), requestId: z.uuid() }),
    z.object({ action: z.literal("adjust"), accountId: z.string().min(1), title, amount: money.refine(n => n !== 0), requestId: z.uuid() }),
    z.object({ action: z.literal("reverse"), accountId: z.string().min(1), movementId: z.string().min(1), title }),
])
export type CashAccountAction = z.infer<typeof cashAccountAction>

const givenFields = z.object({
    accountId: z.string().min(1).max(64).nullish(),
    transferTitle: z.string().trim().max(CASH_ACCOUNT_TITLE_MAX).nullish(),
    requestId: z.uuid().optional(),
    sourceBalance: z.number().finite().optional(),
}).refine(value => !value.accountId || !!value.transferTitle)

export function custodyFunding(input: unknown) {
    return givenFields.safeParse(input)
}

export function cashAccountAmount(value: string, zeroAllowed = false) {
    if (value.trim() !== "" && Number(value) === 0 && zeroAllowed) return 0
    return signedAmount("CORRECTION", value)
}

import { z } from "zod"
import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { CARRY_AT_ONCE_MAX } from "@/lib/day-off-carry"
import { parsePaging } from "@/lib/pagination"
import { can } from "@/lib/permissions/can"
import { DayOffCarryService } from "@/lib/services/day-off-carry.service"

export const dynamic = 'force-dynamic'

/**
 * Each closed year's day off credit for everyone, and carrying what's left of
 * the last one into the year after (LATER_CHANGES_PLAN.md §7.82): seen with
 * See leave requests, changed with Adjust leave balances, never one's own.
 */

const year = z.number().int().min(2000).max(2999)
const carrying = z.object({ year, people: z.array(z.object({ userId: z.string().min(1), days: z.number() })).min(1).max(CARRY_AT_ONCE_MAX) })
const undoing = z.object({ year, userId: z.string().min(1) })

export const GET = withStandardHandler(async (req, session) => {
    if (!can(session.user, "dayoff.view")) return ApiResponse.forbidden()
    const { searchParams } = new URL(req.url)
    const asked = Number(searchParams.get('year'))
    return ApiResponse.success(await DayOffCarryService.list(session, {
        companyId: searchParams.get('companyId'),
        year: Number.isInteger(asked) && asked > 0 ? asked : null,
        search: (searchParams.get('search') ?? '').trim().slice(0, 100),
        show: searchParams.get('show') ?? '',
        arabic: searchParams.get('lang') === 'ar',
        ...parsePaging(searchParams, 20),
    }))
})

/** What the services refuse with a code is answered by withStandardHandler (lib/api-errors.ts). */
const refusing = async (act: () => Promise<void>) => {
    try {
        await act()
        return ApiResponse.success({ done: true })
    } catch (error: any) {
        if (error.message === 'ACCESS_DENIED') return ApiResponse.forbidden()
        throw error
    }
}

export const POST = withStandardHandler(async (_req, session, json) => {
    if (!can(session.user, "dayoff.adjust_credit")) return ApiResponse.forbidden()
    const asked = carrying.safeParse(json)
    if (!asked.success) throw new Error("DAY_OFF_CARRY_INVALID")
    return refusing(() => DayOffCarryService.carry(session, asked.data.year, asked.data.people))
})

export const DELETE = withStandardHandler(async (_req, session, json) => {
    if (!can(session.user, "dayoff.adjust_credit")) return ApiResponse.forbidden()
    const asked = undoing.safeParse(json)
    if (!asked.success) throw new Error("DAY_OFF_CARRY_INVALID")
    return refusing(() => DayOffCarryService.undo(session, asked.data.year, asked.data.userId))
})

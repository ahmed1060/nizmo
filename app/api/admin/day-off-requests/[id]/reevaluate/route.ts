import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { DayOffService } from "@/lib/services/day-off.service"

export const POST = withStandardHandler(async (req, session, json, { params }) => {
    const { newDays } = json || {}

    if (newDays === undefined || isNaN(parseFloat(newDays.toString()))) {
        return ApiResponse.badRequest("Invalid number of days")
    }

    try {
        await DayOffService.reevaluate(params.id, parseFloat(newDays.toString()), session)
        return ApiResponse.success({ success: true })
    } catch (error: any) {
        if (error.message === 'REQUEST_NOT_FOUND') return ApiResponse.notFound("Request not found")
        if (error.message === 'ACCESS_DENIED') return ApiResponse.forbidden("Access denied")
        if (error.message === 'INVALID_STATE') {
            return ApiResponse.badRequest("Only approved credit-deducted requests can be re-evaluated")
        }
        if (error.message === 'INSUFFICIENT_CREDIT') return ApiResponse.badRequest("Insufficient credit")
        // Days taken out of salary: fewer than an approved month already deducted, or not a number of days.
        if (error.message === 'MONTH_CLOSED') return ApiResponse.badRequest("This payroll month has already been approved")
        if (error.message === 'LEAVE_SETTLED') return ApiResponse.badRequest("A final settlement has already taken this leave")
        if (error.message === 'INVALID_ADJUSTMENT_AMOUNT') return ApiResponse.badRequest("Invalid number of days")
        throw error
    }
})

import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { can } from "@/lib/permissions/can"
import { TaskService } from "@/lib/services/task.service"
import { verifyResourceAccess } from "@/lib/security"
import { shapeTask } from "@/lib/permissions/shape"

export const POST = withStandardHandler(async (req, session, json, { params }) => {
    const taskId = params.id

    // Reviewing decides a task's outcome, and so its payment and its rating,
    // which gives its points (LATER_CHANGES_PLAN.md §7.6). Only managers may: the screen offered
    // review to nobody else, but the route asked only for the company, so an
    // Employee could approve a task — their own included.
    if (!can(session.user, "tasks.review")) {
        return ApiResponse.forbidden("Only managers can review tasks")
    }

    // Company Isolation Check
    const hasAccess = await verifyResourceAccess(session, taskId, 'TASK', "tasks.review")
    if (!hasAccess) return ApiResponse.forbidden("Access denied")

    try {
        const task = await TaskService.review(taskId, session, json)
        return ApiResponse.success(shapeTask(session.user, task))
    } catch (error: any) {
        if (error.message === 'TASK_NOT_FOUND') return ApiResponse.notFound("Task not found")
        if (error.message === 'SELF_REVIEW_FORBIDDEN') return ApiResponse.forbidden("Admins cannot review their own tasks")
        if (error.message === 'INVALID_REVIEW_STATUS') return ApiResponse.badRequest("A review is APPROVED, REJECTED or COMPLETED")
        // Someone taken off it with costs still to settle: their part first (task transfer in place).
        if (error.message === 'FORMER_PARTS_PENDING') throw error
        if (error.message === 'TASK_ALREADY_DECIDED') return ApiResponse.refused(409, "This task is decided already: what's left is its rating.", "TASK_ALREADY_DECIDED")
        console.error("Task review error:", error)
        return ApiResponse.error("Failed to process task review")
    }
}, {
    audit: {
        action: 'REVIEW_TASK',
        entityType: 'TASK',
        getEntityId: (res: any) => res.id
    }
})

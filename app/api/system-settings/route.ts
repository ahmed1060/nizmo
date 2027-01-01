import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { SystemSettingsService } from "@/lib/services/system-settings.service"
import { updateSystemSettingsSchema } from "@/lib/validations/system-settings.schema"
import { RealtimeBroadcastService } from "@/lib/services/realtime-broadcast.service"
import { assertRecentStepUp } from "@/lib/step-up"



export const GET = withStandardHandler(async (req, session) => {
    if (session.user.role !== 'SUPER_ADMIN') return ApiResponse.forbidden()

    const settings = await SystemSettingsService.get()
    return ApiResponse.success(settings)
})

export const PUT = withStandardHandler(async (req, session, json) => {
    if (session.user.role !== 'SUPER_ADMIN') return ApiResponse.forbidden()

    const validation = updateSystemSettingsSchema.safeParse(json)
    if (!validation.success) {
        return ApiResponse.badRequest("Validation Error", validation.error.format())
    }

    const before = await SystemSettingsService.get()
    // The high-risk confirmation for every company (ROLES_PLAN.md §6.15):
    // turning it off or on asks for an authenticator code once.
    if (validation.data.confirmHighRisk !== undefined && validation.data.confirmHighRisk !== before.confirmHighRisk) await assertRecentStepUp(session)
    const updated = await SystemSettingsService.update(validation.data)

    const changes: Record<string, { old: any, new: any }> = {}
    if (before.locationVerifyRadiusMeters !== updated.locationVerifyRadiusMeters) {
        changes.locationVerifyRadiusMeters = { old: before.locationVerifyRadiusMeters, new: updated.locationVerifyRadiusMeters }
    }
    if (before.maintenanceMode !== updated.maintenanceMode) {
        changes.maintenanceMode = { old: before.maintenanceMode, new: updated.maintenanceMode }
    }
    if (before.maintenanceMessage !== updated.maintenanceMessage) {
        changes.maintenanceMessage = { old: before.maintenanceMessage, new: updated.maintenanceMessage }
    }
    if (before.showPoweredBy !== updated.showPoweredBy) {
        changes.showPoweredBy = { old: before.showPoweredBy, new: updated.showPoweredBy }
    }
    if (before.showWhatsNew !== updated.showWhatsNew) {
        changes.showWhatsNew = { old: before.showWhatsNew, new: updated.showWhatsNew }
    }
    if (before.poweredByName !== updated.poweredByName) {
        changes.poweredByName = { old: before.poweredByName, new: updated.poweredByName }
    }
    if (before.defaultTimezone !== updated.defaultTimezone) {
        changes.defaultTimezone = { old: before.defaultTimezone, new: updated.defaultTimezone }
    }
    if (before.stepUpMinutes !== updated.stepUpMinutes) {
        changes.stepUpMinutes = { old: before.stepUpMinutes, new: updated.stepUpMinutes }
    }
    if (before.brandColour !== updated.brandColour) {
        changes.brandColour = { old: before.brandColour, new: updated.brandColour }
    }
    if (before.confirmHighRisk !== updated.confirmHighRisk) {
        changes.confirmHighRisk = { old: before.confirmHighRisk, new: updated.confirmHighRisk }
    }
    if (before.taskLocationAppCheck !== updated.taskLocationAppCheck) {
        changes.taskLocationAppCheck = { old: before.taskLocationAppCheck, new: updated.taskLocationAppCheck }
    }
    if (before.showTaskLocationSigns !== updated.showTaskLocationSigns) {
        changes.showTaskLocationSigns = { old: before.showTaskLocationSigns, new: updated.showTaskLocationSigns }
    }

    if (Object.keys(changes).length > 0) {
        const { AuditLogService } = await import("@/lib/services/audit-log.service")
        await AuditLogService.log('UPDATE_SYSTEM_SETTINGS', 'SYSTEM', 'default', {
            superAdminId: session.user.id,
            details: changes
        })
    }

    // Instant notice to every connected browser, instead of everyone
    // polling to eventually find out — see UserHeartbeat.tsx for the
    // listener. Fire on any change that touches maintenanceMode/Message,
    // not just a flip of the boolean, so editing the message while already
    // on updates what's shown without needing to toggle off and back on.
    if ('maintenanceMode' in changes || 'maintenanceMessage' in changes) {
        await RealtimeBroadcastService.broadcastMaintenanceStatus(updated.maintenanceMode, updated.maintenanceMessage)
    }

    return ApiResponse.success(updated)
})

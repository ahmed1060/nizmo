import { extractCoords } from "@/lib/location"
import { SystemSettingsService } from "./system-settings.service"

/**
 * Where a task's check measures from (CLIENTS_PLAN.md §2.5): its location's
 * pin, and that location's own radius or the system's. A task from before
 * locations has its typed location's coordinates, if it had any, and the
 * system's radius.
 */
export async function checkTarget(task: { location: string | null; place: { latitude: number | null; longitude: number | null; radiusMeters: number | null } | null }) {
    const { locationVerifyRadiusMeters } = await SystemSettingsService.get()
    if (task.place && task.place.latitude !== null && task.place.longitude !== null) {
        return { coords: { lat: task.place.latitude, lng: task.place.longitude }, radius: task.place.radiusMeters ?? locationVerifyRadiusMeters }
    }
    const coords = extractCoords(task.location)
    return coords ? { coords, radius: locationVerifyRadiusMeters } : null
}

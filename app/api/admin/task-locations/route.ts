import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { parsePaging } from "@/lib/pagination"
import { TaskLocationWatchService } from "@/lib/services/task-location-watch.service"
import { LOCATION_SHOWS } from "@/lib/task-location-flags"

/** Each new location sent from a task, and what every check says of it (LATER_CHANGES_PLAN.md §7.83): the Super Admin's alone. */
export const GET = withStandardHandler(async (req, session) => {
    if (session.user.role !== "SUPER_ADMIN") return ApiResponse.forbidden()

    const { searchParams } = new URL(req.url)
    const asked = (key: string) => searchParams.get(key)?.trim().slice(0, 100) || undefined
    const from = asked("from")
    return ApiResponse.success(await TaskLocationWatchService.list({
        companyId: asked("companyId"),
        show: LOCATION_SHOWS.find(show => show === asked("show")),
        from: from === "app" || from === "browser" ? from : undefined,
        search: asked("search"),
        startDate: asked("startDate"),
        endDate: asked("endDate"),
    }, parsePaging(searchParams, 20)))
})

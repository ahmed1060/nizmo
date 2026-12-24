import { ApiResponse } from "@/lib/api-response"
import { readForm, withStandardHandler } from "@/lib/api-utils"
import { replaceWithSmaller, storedFilesToShrink } from "@/lib/services/stored-file-sizes.service"
import { assertRecentStepUp } from "@/lib/step-up"

/** The stored files that could be made smaller (LATER_CHANGES_PLAN.md §7.77, PR 5), for the Super Admin. Changes nothing. */
export const GET = withStandardHandler(async (_req, session) => {
    if (session.user.role !== "SUPER_ADMIN") return ApiResponse.forbidden()
    return ApiResponse.success(await storedFilesToShrink())
})

/** Puts a smaller one in its place, with an authenticator code: the one there was can't be brought back but from a backup. */
export const PUT = withStandardHandler(async (req, session) => {
    if (session.user.role !== "SUPER_ADMIN") return ApiResponse.forbidden()
    await assertRecentStepUp(session)
    const form = await readForm(req)
    const file = form?.get("file"), path = form?.get("path"), before = Number(form?.get("before"))
    if (!(file instanceof File) || typeof path !== "string" || !Number.isInteger(before)) return ApiResponse.badRequest("Send the file, its path and its size before.")
    try {
        await replaceWithSmaller(session.user.id, path, before, new Uint8Array(await file.arrayBuffer()))
    } catch (error) {
        const code = error instanceof Error ? error.message : ""
        if (code === "STORED_FILE_INVALID") return ApiResponse.badRequest("This can't take the stored file's place.")
        if (code === "STORED_FILE_CHANGED") return ApiResponse.error("The stored file has changed since.", 409)
        throw error
    }
    return ApiResponse.success({ replaced: true })
})

import { readForm, withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { uploadTemplateToCloud } from "@/lib/storage"
import { AuditLogService } from "@/lib/services/audit-log.service"

export const POST = withStandardHandler(async (req, session) => {
    if (session.user.role !== 'SUPER_ADMIN') {
        // 403, not 401 — see the matching comment in /api/templates/status.
        // Pre-existing bug, not introduced by the two routes above; fixed
        // here too since it's the same class of issue.
        return ApiResponse.forbidden("Only Super Admins can upload templates")
    }

    try {
        const formData = await readForm(req)
        if (!formData) return ApiResponse.badRequest("Send the file as a form upload.")
        const file = formData.get('file') as File
        const locale = formData.get('locale') as string // 'en' or 'ar'

        if (!file) {
            return ApiResponse.badRequest("No file provided")
        }

        const publicUrl = await uploadTemplateToCloud(file, locale)
        await AuditLogService.log("UPLOAD_IMPORT_TEMPLATE", "SYSTEM", "IMPORT_TEMPLATE", {
            companyId: null, superAdminId: session.user.id, details: { language: locale, fileName: file.name },
        })

        return ApiResponse.success({
            message: `Template for ${locale} uploaded successfully`,
            url: publicUrl
        })
    } catch (error: any) {
        throw error
    }
})

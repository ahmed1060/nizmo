import { ApiResponse } from "@/lib/api-response"
import { withStandardHandler } from "@/lib/api-utils"
import { UserService } from "@/lib/services/user.service"
import { requiredMobileNumber } from "@/lib/employee-mobile"

export const POST = withStandardHandler(async (_req, { user }, body) => {
    if (user.role === "SUPER_ADMIN" || !user.emailVerified || user.mustChangePassword) return ApiResponse.forbidden()
    const mobile = requiredMobileNumber(typeof body?.whatsappNumber === "string" ? body.whatsappNumber : undefined)
    if (!mobile.ok) throw new Error(mobile.code)
    await UserService.setInitialMobile(user.id, mobile.number)
    return ApiResponse.success({ saved: true })
}, { allowEmployeeMobileSetup: true })

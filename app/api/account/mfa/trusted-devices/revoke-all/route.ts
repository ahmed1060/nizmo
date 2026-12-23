import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { TrustedDeviceService } from "@/lib/services/trusted-device.service"

// F-27, Phase 6: includes the device making this very request — clicking
// "revoke all" while sitting on a trusted device means that browser gets
// asked for a code again next login too, which is the expected meaning
// of "sign these all out," not an oversight.
export const POST = withStandardHandler(async (req, session) => {
    await TrustedDeviceService.revokeOwn(session.user)
    return ApiResponse.success({ revoked: true })
})

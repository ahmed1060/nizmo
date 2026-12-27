export const dynamic = 'force-dynamic'

import { withStandardHandler } from '@/lib/api-utils'
import { ApiResponse } from '@/lib/api-response'
import { SystemService } from '@/lib/services/system.service'
import { NoticeDeviceService } from '@/lib/services/notice-device.service'

export const GET = withStandardHandler(async (req, session) => {
    try {
        // With whether the account menu offers their notification settings (LATER_CHANGES_PLAN.md §7.76).
        const [result, deviceNotices] = await Promise.all([SystemService.getBootstrapData(session.user as any), NoticeDeviceService.offered(session.user)])
        return ApiResponse.success({ ...result, deviceNotices })
    } catch (error: any) {
        if (error.message === 'USER_NOT_FOUND') return ApiResponse.notFound("User not found")
        throw error
    }
})

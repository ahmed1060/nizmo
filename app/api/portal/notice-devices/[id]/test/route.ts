import { withStandardHandler } from "@/lib/api-utils"
import { TEST_LIMIT, testDevice } from "@/lib/notice-device-routes"

export const POST = withStandardHandler(testDevice, { clientArea: true, rateLimit: TEST_LIMIT })
